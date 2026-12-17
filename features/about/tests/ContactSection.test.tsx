// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

import { renderToStaticMarkup } from "react-dom/server";

import ContactSection from "@features/about/ui/ContactSection";
import { track } from "@features/analytics/client";

vi.mock("@features/analytics/client", () => ({ track: vi.fn() }));

const fetchMock = vi.fn();
const scrollIntoView = vi.fn();
const trackedNames = () => vi.mocked(track).mock.calls.map(([name]) => name);

/** Renders the form, fills in every (required) field and presses Submit. */
function fillAndSubmit() {
  render(<ContactSection />);
  const fields: Array<[RegExp, string]> = [
    [/first name/i, "Ana"],
    [/last name/i, "Test"],
    [/phone/i, "+49 30 1234567"],
    [/email/i, "ana@example.com"],
    [/how can we help/i, "Hello"],
  ];
  for (const [label, value] of fields) {
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  }
  fireEvent.click(screen.getByRole("button", { name: /submit/i }));
}

/**
 * Fills in the form, passes the captcha and sends it; returns the check under "Message Sent!".
 * It returns once the message's effect has run. That effect scrolls the message into view, then
 * moves focus to it, after the render that shows it, and on a busy machine findByRole can find
 * the message in between: both scroll tests then saw no scroll (the full suite, 9 Dec 2026).
 */
async function sendMessage() {
  fillAndSubmit();
  const sent = await screen.findByRole("status");
  expect(sent).toHaveTextContent("Message Sent!");
  await waitFor(() => expect(document.activeElement, "focus never reached it").toBe(sent));
  const check = sent.querySelector("svg path");
  if (!(check instanceof SVGElement)) throw new Error("no check in the sent circle");
  return check;
}

/** The paint a shape gets: its own stroke, else the nearest ancestor's (SVG inherits it). */
function strokeOf(el: Element): string | null {
  for (let node: Element | null = el; node; node = node.parentElement) {
    const stroke = node.getAttribute("stroke");
    if (stroke) return stroke;
  }
  return null;
}

describe("Contact form: the check in the 'Message Sent!' circle", () => {
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_RECAPTCHA_SITE_KEY", "test-site-key");
    vi.stubGlobal("grecaptcha", {
      render: () => 0,
      reset: () => {},
      getResponse: () => "captcha-token",
    });
    fetchMock.mockReset();
    fetchMock.mockResolvedValue(new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    vi.mocked(track).mockClear();
    scrollIntoView.mockClear();
    // jsdom has no layout, so no scrollIntoView of its own.
    Element.prototype.scrollIntoView = scrollIntoView;
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  /**
   * The circle is a gradient ring around a white disc, and the check sat on that disc in white
   * (`text-white` + `currentColor`): from the July reskin until Eman's screenshot on 5 Dec 2026,
   * "Message Sent!" showed an empty ring. The check now paints with a gradient of its own.
   */
  it("paints with a gradient of its own, never white on the white disc", async () => {
    const check = await sendMessage();
    const paint = strokeOf(check);
    const id = /^url\(#([\w-]+)\)$/.exec(paint ?? "")?.[1];
    expect(id, `the check paints with ${paint}`).toBeDefined();

    const gradient = check.closest("svg")?.querySelector(`[id="${id}"]`);
    expect(gradient?.tagName).toBe("linearGradient");
    expect(document.querySelectorAll(`[id="${id}"]`)).toHaveLength(1);
    const colours = [...(gradient?.querySelectorAll("stop") ?? [])].map((stop) =>
      (stop.getAttribute("stop-color") ?? "").toLowerCase()
    );
    expect(colours.length).toBeGreaterThanOrEqual(2);
    expect(colours.filter((c) => c === "" || /^(#fff(fff)?|white)$/.test(c))).toEqual([]);
  });

  /**
   * It draws itself once the circle has landed (the circle scales in over 200 + 500 ms), with
   * the survey's `checkmark-draw`: a 24-unit dash, longer than the ~20-unit path, hidden and
   * then drawn. Its resting state is drawn: it sets no stroke-dashoffset of its own, so wherever
   * the animation never runs, the check still shows.
   */
  it("draws itself in after the circle lands, and rests drawn", async () => {
    const check = await sendMessage();
    expect(check.style.animation).toMatch(/^checkmark-draw 600ms .+ 700ms both$/);
    expect(check.style.strokeDasharray).toBe("24");
    expect(check.style.strokeDashoffset).toBe("");

    const css = readFileSync(join(process.cwd(), "app/globals.css"), "utf8");
    expect(css).toMatch(
      /@keyframes checkmark-draw\s*\{\s*from\s*\{\s*stroke-dashoffset:\s*24;\s*\}\s*to\s*\{\s*stroke-dashoffset:\s*0;\s*\}\s*\}/
    );
  });

  /**
   * Under reduced motion the circle, its rise and the check are simply there. The check's
   * animation is an inline style, so only an !important rule outranks it.
   */
  it("drops every animation of the sent message under reduced motion", async () => {
    const check = await sendMessage();
    const sent = screen.getByRole("status");
    for (const el of [sent, sent.firstElementChild, check]) {
      expect(el?.getAttribute("class") ?? "").toContain("motion-reduce:!animate-none");
    }
  });
});

describe("Contact form: what happens once it is sent", () => {
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_RECAPTCHA_SITE_KEY", "test-site-key");
    vi.stubGlobal("grecaptcha", {
      render: () => 0,
      reset: () => {},
      getResponse: () => "captcha-token",
    });
    fetchMock.mockReset();
    fetchMock.mockResolvedValue(new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    vi.mocked(track).mockClear();
    scrollIntoView.mockClear();
    Element.prototype.scrollIntoView = scrollIntoView;
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  /**
   * The message replaces a form several screens tall: on a phone, "Message Sent!" ended up above
   * the screen and focus fell back to the page's start (all three engines, 7 Dec 2026).
   */
  it("brings 'Message Sent!' into view and moves focus to it", async () => {
    // jsdom lays nothing out, so the message reads as being at the top: above the nav's line.
    await sendMessage();
    const sent = screen.getByRole("status");
    // The scroll runs in an effect after the message renders: wait for it (CI's slower runner lost
    // this race, 13 Dec 2026).
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalledTimes(1));
    expect(scrollIntoView.mock.contexts[0]).toBe(sent);
    expect(scrollIntoView).toHaveBeenCalledWith({ block: "start" });
    // Its scroll margin clears the 65 px sticky nav (scroll-mt-20 = 80 px).
    expect(sent.getAttribute("class")).toContain("scroll-mt-20");
    expect(document.activeElement).toBe(sent);
  });

  it("leaves the page alone when the message already shows below the nav", async () => {
    const rect = vi
      .spyOn(Element.prototype, "getBoundingClientRect")
      .mockReturnValue({ top: 300, bottom: 600 } as DOMRect);
    await sendMessage();
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalledWith({ block: "nearest" }));
    rect.mockRestore();
  });

  it("tracks the form's funnel: started once, submitted, then sent", async () => {
    await sendMessage();
    expect(trackedNames()).toEqual([
      "contact_form_started",
      "contact_form_submitted",
      "contact_form_sent",
    ]);
    expect(vi.mocked(track).mock.calls[0]?.[1]).toEqual({ field: "firstName" });
  });

  it("tracks a refused send with the server's status and reason", async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ error: "Captcha failed. Please try again." }), { status: 400 })
    );
    fillAndSubmit();
    await screen.findByText("Captcha failed. Please try again.");
    expect(trackedNames()).toEqual([
      "contact_form_started",
      "contact_form_submitted",
      "contact_form_failed",
    ]);
    expect(vi.mocked(track).mock.calls[2]?.[1]).toEqual({
      reason: "server",
      status: 400,
      error: "Captcha failed. Please try again.",
    });
    expect(screen.queryByRole("status")).toBeNull();
    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it("'Send another message' brings the form back with focus in its first field", async () => {
    await sendMessage();
    fireEvent.click(screen.getByRole("button", { name: /send another message/i }));
    expect(document.activeElement).toBe(screen.getByLabelText(/first name/i));
  });

  it("counts a second message, after 'Send another message', as a new start", async () => {
    await sendMessage();
    fireEvent.click(screen.getByRole("button", { name: /send another message/i }));
    fireEvent.change(screen.getByLabelText(/how can we help/i), { target: { value: "Again" } });
    expect(trackedNames().filter((name) => name === "contact_form_started")).toHaveLength(2);
  });

  it("tracks a send that never reached the server", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    fillAndSubmit();
    await screen.findByText("Something went wrong. Please try again.");
    expect(vi.mocked(track)).toHaveBeenLastCalledWith("contact_form_failed", { reason: "network" });
  });

  it("tracks a send stopped by an unanswered captcha, and sends nothing", async () => {
    vi.stubGlobal("grecaptcha", { render: () => 0, reset: () => {}, getResponse: () => "" });
    fillAndSubmit();
    await screen.findByText("Please confirm you are not a robot.");
    expect(trackedNames()).toEqual(["contact_form_started", "contact_form_failed"]);
    expect(vi.mocked(track).mock.calls[1]?.[1]).toEqual({ reason: "captcha_missing" });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

// What a crawler that runs no JavaScript reads: the HTML's text with its tags dropped, and nothing
// added for a <br>. Until December 2026 the heading read "Contact OurTeam".
describe("Contact section — what crawlers read", () => {
  it("the heading reads as words in the HTML", () => {
    const html = renderToStaticMarkup(<ContactSection />);
    const h2 = html.match(/<h2\b[^>]*>([\s\S]*?)<\/h2>/)?.[1] ?? "";
    expect(
      h2
        .replace(/<[^>]+>/g, "")
        .replace(/\s+/g, " ")
        .trim()
    ).toBe("Contact Our Team");
  });
});
