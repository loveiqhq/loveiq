// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import ContactSection from "@features/about/ui/ContactSection";

const fetchMock = vi.fn();

/** Fills in the form, passes the captcha and sends it; returns the check under "Message Sent!". */
async function sendMessage() {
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
  const sent = await screen.findByRole("status");
  expect(sent).toHaveTextContent("Message Sent!");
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
});
