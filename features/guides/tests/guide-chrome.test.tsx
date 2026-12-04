// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@features/guides/ui/track", () => ({ trackGuide: vi.fn() }));

import { HEADER, RATE, SHARE } from "@features/guides/content/body-confidence";
import { NAV_SECTIONS } from "@features/guides/content/body-confidence-lists";
import { GuideHeader } from "@features/guides/ui/GuideHeader";
import { FloatingActions, RatePhone, ShareSheet } from "@features/guides/ui/RateShare";
import { ShareRateProvider } from "@features/guides/ui/share-rate";
import { trackGuide } from "@features/guides/ui/track";

/** The guide's header and contents menu, its rating and its sharing (Mark's board "MVP v2"). */

const tracked = () => vi.mocked(trackGuide).mock.calls;
const page = (specialists = true) =>
  render(
    <ShareRateProvider>
      <GuideHeader copy={HEADER} sections={NAV_SECTIONS} specialists={specialists} />
      <main id="main-content">
        {NAV_SECTIONS.map(([id]) => (
          <section key={id} id={id} />
        ))}
        <RatePhone copy={RATE} share={SHARE} />
      </main>
      <FloatingActions rate={RATE} share={SHARE} />
      <ShareSheet copy={SHARE} />
    </ShareRateProvider>
  );
const toggle = () => screen.getByRole("button", { name: /Guide contents/ });
const url = () => `${window.location.origin}${window.location.pathname}`;

let writeText: ReturnType<typeof vi.fn>;
beforeEach(() => {
  writeText = vi.fn(async () => {});
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
});
afterEach(() => {
  cleanup();
  vi.mocked(trackGuide).mockClear();
});

describe("the header", () => {
  it("shows the wordmark, the contents menu's button and the way to the practices", () => {
    page();
    const header = screen.getByRole("banner");
    // Mark, 3 Dec: "Logo should always lead to the main homepage."
    expect(within(header).getByRole("link", { name: "LoveIQ" })).toHaveAttribute("href", "/");
    expect(toggle()).toHaveAttribute("aria-expanded", "false");
    expect(toggle()).toHaveAttribute("aria-controls", "guide-map");
    expect(within(header).getByRole("link", { name: HEADER.start })).toHaveAttribute(
      "href",
      "#practices"
    );
  });

  // Mark, 3 Dec: "The logo on the top will be our standard logo right?" The site's own mark and
  // wordmark (shared/ui/branding), as the landing page's bar draws them.
  it("leads with LoveIQ's standard logo, the mark and the wordmark", () => {
    page();
    const home = within(screen.getByRole("banner")).getByRole("link", { name: "LoveIQ" });
    const mark = home.querySelector("img");
    expect(mark).not.toBeNull();
    expect(mark!.getAttribute("src")).toContain("/images/loveiq-mark.svg");
    expect(mark).toHaveAttribute("alt", "");
    expect(within(home).getByRole("img", { name: "LoveIQ" })).toBeInTheDocument();
  });

  it("opens the contents in three groups, and closes as a section is picked", () => {
    page();
    fireEvent.click(toggle());
    expect(toggle()).toHaveAttribute("aria-expanded", "true");
    const map = document.getElementById("guide-map") as HTMLElement;
    for (const g of HEADER.groups) expect(map).toHaveTextContent(g.title);
    expect(
      within(map)
        .getAllByRole("link")
        .map((a) => a.getAttribute("href"))
    ).toEqual(NAV_SECTIONS.map(([id]) => `#${id}`));
    fireEvent.click(within(map).getByRole("link", { name: /Books & more/ }));
    expect(document.getElementById("guide-map")).toBeNull();
  });

  it("leaves out the support group while the specialists are hidden", () => {
    page(false);
    fireEvent.click(toggle());
    const map = document.getElementById("guide-map") as HTMLElement;
    expect(map).not.toHaveTextContent("Get support");
    expect(within(map).queryByRole("link", { name: /Find a specialist/ })).toBeNull();
  });

  it("closes the contents on Escape and gives the button its focus back", () => {
    page();
    fireEvent.click(toggle());
    fireEvent.keyDown(document, { key: "Escape" });
    expect(document.getElementById("guide-map")).toBeNull();
    expect(document.activeElement).toBe(toggle());
  });

  it("marks the section being read", () => {
    page();
    const top = (id: string, y: number) =>
      vi
        .spyOn(document.getElementById(id) as HTMLElement, "getBoundingClientRect")
        .mockReturnValue({ top: y } as DOMRect);
    top("for-you", -900);
    top("why", 100);
    top("practices", 900);
    top("library", 2000);
    top("experts", 3000);
    act(() => {
      window.dispatchEvent(new Event("scroll"));
    });
    fireEvent.click(toggle());
    const here = screen.getByRole("link", { name: /Why it happens/ });
    expect(here).toHaveAttribute("aria-current", "location");
    expect(here).toHaveTextContent(HEADER.here);
    expect(screen.getByRole("link", { name: /Is this you/ })).not.toHaveAttribute("aria-current");
  });
});

describe("rating the guide", () => {
  it("takes one to five stars and counts a new rating once", () => {
    page();
    const bar = screen.getAllByRole("group", { name: RATE.label }).at(-1)!;
    const stars = within(bar).getAllByRole("button");
    expect(stars.map((s) => s.getAttribute("aria-label"))).toEqual([
      "Rate 1 of 5",
      "Rate 2 of 5",
      "Rate 3 of 5",
      "Rate 4 of 5",
      "Rate 5 of 5",
    ]);
    expect(bar.parentElement).toHaveTextContent(RATE.label);
    fireEvent.click(stars[3]!);
    expect(stars[3]).toHaveAttribute("aria-pressed", "true");
    expect(stars[4]).toHaveAttribute("aria-pressed", "false");
    expect(bar.parentElement).toHaveTextContent(RATE.thanks);
    fireEvent.click(stars[3]!);
    expect(tracked()).toEqual([["rated", "4"]]);
  });

  it("shows the same rating in the phone's section", () => {
    page();
    fireEvent.click(screen.getAllByRole("button", { name: "Rate 2 of 5" })[0]!);
    const phone = screen.getByRole("region", { name: RATE.label });
    expect(within(phone).getByRole("heading", { name: RATE.phoneTitle })).toBeInTheDocument();
    expect(within(phone).getByRole("button", { name: "Rate 2 of 5" })).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    expect(phone).toHaveTextContent(RATE.phoneThanks);
  });
});

describe("sharing the guide", () => {
  it("offers WhatsApp, email and the link, all to this page", () => {
    page();
    const open = screen.getAllByRole("button", { name: SHARE.open }).at(-1)!;
    fireEvent.click(open);
    expect(open).toHaveAttribute("aria-expanded", "true");
    expect(tracked()).toEqual([["shared", "sheet"]]);
    const panel = document.getElementById("guide-share") as HTMLElement;
    const wa = within(panel).getByRole("link", { name: SHARE.whatsapp });
    expect(wa.getAttribute("href")).toBe(
      `https://wa.me/?text=${encodeURIComponent(SHARE.waText + url())}`
    );
    const mail = within(panel).getByRole("link", { name: SHARE.email });
    expect(mail.getAttribute("href")).toBe(
      `mailto:?subject=${encodeURIComponent(SHARE.mailSubject)}&body=${encodeURIComponent(SHARE.mailBody + url())}`
    );
    fireEvent.click(wa);
    fireEvent.click(mail);
    expect(tracked().slice(1)).toEqual([
      ["shared", "whatsapp"],
      ["shared", "email"],
    ]);
  });

  it("copies the link and says so", async () => {
    page();
    fireEvent.click(screen.getAllByRole("button", { name: SHARE.open }).at(-1)!);
    const panel = document.getElementById("guide-share") as HTMLElement;
    await act(async () => {
      fireEvent.click(within(panel).getByRole("button", { name: SHARE.copy }));
    });
    expect(writeText).toHaveBeenCalledWith(url());
    expect(within(panel).getByRole("button", { name: SHARE.copied })).toBeInTheDocument();
    expect(tracked().at(-1)).toEqual(["shared", "copy"]);
  });

  it("opens the phone's sheet from the header, as a dialog that Escape closes", () => {
    page();
    const opener = screen.getByRole("button", { name: HEADER.share });
    opener.focus();
    fireEvent.click(opener);
    const sheet = screen.getByRole("dialog", { name: SHARE.sheet });
    expect(sheet).toHaveAttribute("aria-modal", "true");
    expect(document.activeElement).toBe(within(sheet).getByRole("button", { name: SHARE.close }));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it("closes the sheet from its backdrop", () => {
    page();
    fireEvent.click(screen.getByRole("button", { name: HEADER.share }));
    fireEvent.click(screen.getByRole("button", { name: SHARE.closeSheet }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

/**
 * The sheet says it is modal (aria-modal), so on phones it is: while it shows, everything else on
 * the page is inert and holds still, and focus can't wander under the dimmed layer. The same
 * state opens the wider screens' panel, which is no dialog and leaves the page as it is.
 */
describe("the page behind the phone's share sheet", () => {
  const width = (phone: boolean) =>
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: phone && query === "(max-width: 640px)",
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
  afterEach(() => vi.unstubAllGlobals());

  it("is inert and still while the sheet shows, and gives focus back once it has gone", () => {
    width(true);
    page();
    const opener = screen.getByRole("button", { name: HEADER.share });
    opener.focus();
    fireEvent.click(opener);
    const box = screen.getByRole("dialog", { name: SHARE.sheet }).parentElement!;
    const behind = Array.from(box.parentElement!.children).filter((el) => el !== box);
    expect(behind.map((el) => el.tagName)).toEqual(["HEADER", "MAIN", "DIV"]);
    for (const el of behind) expect(el).toHaveAttribute("inert");
    expect(box).not.toHaveAttribute("inert");
    expect(document.documentElement.style.overflow).toBe("hidden");

    fireEvent.keyDown(document, { key: "Escape" });
    for (const el of behind) expect(el).not.toHaveAttribute("inert");
    expect(document.documentElement.style.overflow).toBe("");
    expect(document.activeElement).toBe(opener);
  });

  it("stays as it is when the wider screens' panel opens", () => {
    width(false);
    page();
    fireEvent.click(screen.getByRole("button", { name: HEADER.share }));
    expect(document.querySelectorAll("[inert]")).toHaveLength(0);
    expect(document.documentElement.style.overflow).toBe("");
  });
});
