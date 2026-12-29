// @vitest-environment jsdom
/**
 * The report's frame and what it may send: before payment only the free part (cover to paywall)
 * leaves the server, the stories step on taps, keys and the bar, and a locked story shows its name and
 * the way to the paywall.
 */
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import LibidoReportPage from "@/app/libido-blueprint/report/[token]/page";
import { pingFunnelEvent } from "@features/analytics/client";
import { REASON_NAMES } from "@features/libido-blueprint/logic/report";
import { scoreLibidoBlueprint } from "@features/libido-blueprint/logic/score";
import { reportCounter, responseByToken } from "@features/libido-blueprint/server/store";
import LibidoReportStories from "@features/libido-blueprint/ui/report/ReportStories";
import { __resetOverlayHistoryForTests } from "@shared/ui/overlay-history";

import { MIA } from "./mia";
import { ID_TEXTS, testPayload } from "./reportFixture";

vi.mock("@features/analytics/client", () => ({ track: vi.fn(), pingFunnelEvent: vi.fn() }));
vi.mock("@features/libido-blueprint/server/store", async (real) => ({
  ...(await real<object>()),
  libidoBlueprintEnabled: () => true,
  responseByToken: vi.fn(),
  reportTexts: async () => ID_TEXTS,
}));

afterEach(() => {
  cleanup();
  __resetOverlayHistoryForTests();
  vi.restoreAllMocks();
  window.location.hash = "";
});

describe("what a report link sends", () => {
  it("before payment: no chapter 7 to 16, no reason page, none of their fixed texts", () => {
    const p = testPayload("Mia", false);
    expect(p.unlocked).toBe(false);
    expect([p.report.ch7, p.report.ch8, p.report.ch12, p.report.ch13]).toEqual([
      null,
      null,
      null,
      null,
    ]);
    expect(p.report.reason_pages).toEqual([]);
    expect(p.report.guides).toEqual([]);
    expect(Object.keys(p.statics).some((id) => /^C1[456]-/.test(id))).toBe(false);
    expect(JSON.stringify(p)).not.toMatch(/C09-D1-|C07-|C08-|C12-RO|C13-LINE/);
    // The free part is all there, and the paywall can count what is behind it.
    expect(p.report.ch3.head).toBe("C03-HEAD-S4");
    // Nothing else the engine works out goes along, such as the reasons that fired (`fired`), which
    // tell the turn-offs the profile holds back. A new part has to be let out here on purpose.
    const sent = Object.entries(p.report).filter(([, v]) => v && Object.keys(v).length > 0);
    expect(sent.map(([k]) => k).sort()).toEqual(["ch2", "ch3", "ch4", "ch5", "ch6", "results"]);
    expect(p.report.ch6.pages_after).toBe(10);
    // "One line per shown reason, without naming it" (the Manual): nor does a page's title.
    for (const name of Object.values(REASON_NAMES)) expect(JSON.stringify(p)).not.toContain(name);
    expect(testPayload("Mia").screens[8]).toMatchObject({ title: REASON_NAMES.D1 });
    expect(p.screens.filter((sc) => !sc.locked).map((sc) => sc.key)).toEqual([
      "cover",
      "profile",
      "how",
      "where",
      "teaser",
      "unlock",
    ]);
  });

  it("after payment: every chapter, in the order the answer key counts", () => {
    const p = testPayload("Mia", true);
    expect(p.screens.map((sc) => sc.key)).toEqual([
      "cover",
      "profile",
      "how",
      "where",
      "teaser",
      "unlock",
      "turn_ons",
      "turn_offs",
      "reason_1",
      "reason_2",
      "reason_3",
      "stop_worrying",
      "in_the_way",
      "next_step",
      "track",
      "sources",
    ]);
    expect(p.screens.every((sc) => !sc.locked)).toBe(true);
    // Nina: no reason found (D0), so no "What's in the way".
    expect(testPayload("Nina").screens.map((sc) => sc.key)).not.toContain("in_the_way");
  });
});

describe("the stories", () => {
  it("steps with the next button and the keys, and names the next chapter", async () => {
    const user = userEvent.setup();
    render(<LibidoReportStories payload={testPayload("Mia", false)} />);
    expect(screen.getByText("1 of 16")).toBeInTheDocument();
    expect(screen.getByText("C01-SUB")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^Next story: / }));
    expect(screen.getByText("2 of 16")).toBeInTheDocument();
    await user.keyboard("{ArrowLeft}");
    expect(screen.getByText("1 of 16")).toBeInTheDocument();
  });

  it("names the chapter at the top and the next story at the bottom, as the boards do", async () => {
    const p = testPayload("Mia");
    expect(p.screens.map((sc) => sc.chapter ?? sc.title)).toEqual([
      "Your results",
      "Your profile",
      "How your libido works",
      "Where your desire goes",
      "What’s getting in the way",
      "C06-CHAPTER",
      "Turn-ons and turn-offs",
      "Turn-ons and turn-offs",
      "What’s behind it",
      "What’s behind it",
      "What’s behind it",
      "What it doesn’t point to",
      "What’s in the way",
      "Your next step",
      "Track your change",
      "Sources",
    ]);
    window.location.hash = "#7";
    render(<LibidoReportStories payload={p} />);
    const bar = screen.getByText("7 of 16").parentElement!;
    expect(bar).toHaveTextContent("Turn-ons and turn-offs");
    // Two stories share this chapter: a screen reader hears which one it is on.
    expect(bar).toHaveAttribute("aria-live", "polite");
    expect(bar).toHaveTextContent("What turns you on");
    expect(screen.getByRole("img", { name: "Applied Psychometrics" })).toBeInTheDocument();
    const footer = within(screen.getByRole("contentinfo", { name: "Chapter navigation" }));
    expect(footer.getByText("What turns you off")).toBeInTheDocument();
  });

  it("opens at the story a link names, whatever its number is for this reader", () => {
    const openAt = (hash: string, unlocked: boolean) => {
      window.location.hash = hash;
      const { unmount } = render(<LibidoReportStories payload={testPayload("Mia", unlocked)} />);
      const at = screen.getByText(/^\d+ of 16$|^Close$/).textContent;
      unmount();
      return [at, window.location.hash];
    };
    expect(openAt("#next_step", true)).toEqual(["14 of 16", "#14"]);
    expect(openAt("#turn_ons", false)).toEqual(["7 of 16", "#7"]);
    // Paid, the paywall is no page to read.
    expect(openAt("#unlock", true)).toEqual(["7 of 16", "#7"]);
    // A chapter this report doesn't have: from the start.
    expect(openAt("#reason_9", true)).toEqual(["1 of 16", "#1"]);
  });

  it("opens the paywall from an email's link", () => {
    window.location.hash = "#unlock";
    render(<LibidoReportStories payload={testPayload("Mia", false)} />);
    expect(window.location.hash).toBe("#6");
  });

  it("ends where the cookie banner begins: unanswered, it lay over Next and Unlock (25 Dec 2026)", () => {
    render(<LibidoReportStories payload={testPayload("Mia", false)} />);
    const page = screen.getByRole("main");
    expect(page).toHaveClass("h-[calc(100dvh-var(--liq-consent-h,0px))]");
    // Everything inside takes its height from the page, so nothing goes under the banner.
    expect(page.innerHTML).not.toMatch(/(^|[\s"\]:])h-(dvh|\[calc\(100dvh)/);
  });

  it("Clarity records none of its words: the whole report is masked (DPIA §8.9)", () => {
    render(<LibidoReportStories payload={testPayload("Mia", true)} />);
    expect(screen.getByRole("main")).toHaveAttribute("data-clarity-mask", "true");
  });

  it("goes back one story from the bar; the cover closes the report, the last story closes to the cover", async () => {
    const user = userEvent.setup();
    render(<LibidoReportStories payload={testPayload("Mia")} />);
    expect(screen.queryByRole("button", { name: /^Previous story/ })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Close the report" })).toHaveAttribute("href", "/");
    await user.keyboard("{ArrowRight}{ArrowRight}");
    expect(screen.queryByRole("link", { name: "Close the report" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Previous story: Your profile" }));
    expect(screen.getByText("2 of 16")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^Go to story 16/ }));
    expect(screen.getByRole("button", { name: "Previous story: Track your change" })).toBeVisible();
    expect(screen.getByText("In chapter")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Back to the start of the report" }));
    expect(screen.getByText("1 of 16")).toBeInTheDocument();
  });

  it("turns the page on a tap anywhere on the cover, then only at the edges, so reading is safe", () => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
      left: 0,
      width: 390,
    } as DOMRect);
    render(<LibidoReportStories payload={testPayload("Mia")} />);
    const tap = (clientX: number) => {
      fireEvent.click(screen.getByRole("region"), { clientX });
      return screen.getByText(/^\d+ of 16$/).textContent;
    };
    expect([200, 200, 40, 350, 380, 10].map(tap)).toEqual([
      "2 of 16",
      "2 of 16",
      "2 of 16",
      "2 of 16",
      "3 of 16",
      "2 of 16",
    ]);
  });

  it("says Scroll until the story's end is near; on the pages of tiles, until the first scroll", () => {
    const height = vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(1200);
    const room = vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(600);
    const cueAt = (story: number, ...tops: number[]) => {
      window.location.hash = `#${story}`;
      const { unmount } = render(<LibidoReportStories payload={testPayload("Mia")} />);
      const seen = tops.map((top) => {
        const region = screen.getByRole("region");
        region.scrollTop = top;
        fireEvent.scroll(region);
        return screen.getByText("Scroll").classList.contains("opacity-100");
      });
      unmount();
      return seen;
    };
    expect(cueAt(9, 0, 80, 530, 545)).toEqual([true, true, true, false]);
    expect(cueAt(7, 0, 80)).toEqual([true, false]);
    height.mockReturnValue(610);
    expect(cueAt(9, 0)).toEqual([false]);
    // A phone on its side with the cookie banner up: the cue would stand on the page's title. The
    // story keeps its padding even in a frame without any height.
    height.mockReturnValue(1200);
    room.mockImplementation(function (this: HTMLElement) {
      return this.getAttribute("role") === "region" ? 128 : 0;
    });
    expect(cueAt(9, 0)).toEqual([false]);
  });

  it("a story can be read with the keyboard alone: its scrolling part takes the focus, by its name", async () => {
    const user = userEvent.setup();
    const payload = testPayload("Mia", false);
    render(<LibidoReportStories payload={payload} />);
    await user.keyboard("{ArrowRight}{ArrowRight}");
    const story = screen.getByRole("region", { name: payload.screens[2]!.title });
    // Past the 16 bars at the top: Safari gives a scrolling area no focus of its own.
    for (let k = 0; k <= 16; k++) await user.tab();
    expect(story).toHaveFocus();
  });

  it("a locked story shows its name and leads to the paywall, which has no bars", async () => {
    const user = userEvent.setup();
    render(<LibidoReportStories payload={testPayload("Mia", false)} />);
    await user.click(
      screen.getByRole("button", {
        name: /Go to story 7: What turns you on \(in the full report\)/,
      })
    );
    expect(screen.getByText("This page is in your full report.")).toBeInTheDocument();
    // The open tiles stand in the whole window; the page that says they are locked keeps its margins.
    expect(screen.getByRole("region")).toHaveClass("px-[26px]");
    await user.click(screen.getByRole("button", { name: "See the full report" }));
    expect(screen.queryByRole("navigation", { name: "Stories" })).not.toBeInTheDocument();
    expect(
      screen.queryByRole("contentinfo", { name: "Chapter navigation" })
    ).not.toBeInTheDocument();
  });
});

describe("our own count of how far a reader gets", () => {
  const AS = { visitor_id: "22222222-2222-4222-8222-222222222222", day: "2026-12-02" };
  const counted = () => vi.mocked(pingFunnelEvent).mock.calls;

  it("counts the report opened, its paywall reached and its prices opened, as the page names it", async () => {
    vi.mocked(pingFunnelEvent).mockClear();
    const user = userEvent.setup();
    render(<LibidoReportStories payload={testPayload("Mia", false)} countAs={AS} />);
    expect(counted()).toEqual([["libido_report", AS]]);
    await user.keyboard("{ArrowRight}{ArrowRight}{ArrowRight}{ArrowRight}");
    expect(counted()).toHaveLength(1);
    await user.keyboard("{ArrowRight}");
    expect(counted().at(-1)).toEqual(["libido_paywall", AS]);
    expect(counted()).toHaveLength(2);
    await user.click(screen.getByRole("button", { name: "C06-BUTTON" }));
    expect(counted().at(-1)).toEqual(["libido_prices", AS]);
  });

  it("is named by the page from the report's link and its survey's day", async () => {
    const token = "t".repeat(32);
    const stored = {
      id: "r1",
      created_at: "2026-12-01T23:30:00Z",
      answers: MIA,
      result: scoreLibidoBlueprint(MIA),
      unlocked_at: null,
      ai: null,
    };
    vi.mocked(responseByToken).mockResolvedValue(stored as never);
    const page = await LibidoReportPage({ params: Promise.resolve({ token }) });
    expect(page.props.countAs).toEqual(reportCounter(token, stored));
    expect(page.props.countAs.day).toBe("2026-12-02");
  });

  it("counts nothing on a paid report: the server names nobody then", async () => {
    vi.mocked(pingFunnelEvent).mockClear();
    render(<LibidoReportStories payload={testPayload("Mia", true)} countAs={null} />);
    expect(counted()).toEqual([]);
  });
});

describe("Back (a phone's, the browser's, an iPhone's edge swipe)", () => {
  const back = () =>
    act(async () => {
      window.history.back();
      await new Promise((done) => setTimeout(done, 30));
    });

  it("turns to the story read before, wherever the reader jumped from", async () => {
    const user = userEvent.setup();
    render(<LibidoReportStories payload={testPayload("Mia")} />);
    await user.keyboard("{ArrowRight}{ArrowRight}");
    await user.click(screen.getByRole("button", { name: /Go to story 9:/ }));
    expect(screen.getByText("9 of 16")).toBeInTheDocument();
    await back();
    expect(screen.getByText("3 of 16")).toBeInTheDocument();
    await back();
    expect(screen.getByText("2 of 16")).toBeInTheDocument();
    // The site's skip link leaves no entry of its own to step back over.
    await act(async () => {
      window.location.hash = "main-content";
      await new Promise((done) => setTimeout(done, 60));
    });
    expect(window.location.hash).toBe("#2");
  });

  it("closes the price sheet and stays on the paywall; the next one turns the page", async () => {
    const user = userEvent.setup();
    render(<LibidoReportStories payload={testPayload("Mia", false)} />);
    await user.keyboard("{ArrowRight}{ArrowRight}{ArrowRight}{ArrowRight}{ArrowRight}");
    await user.click(screen.getByRole("button", { name: "C06-BUTTON" }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    await back();
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument(), 5_000);
    expect(screen.getByRole("button", { name: "C06-BUTTON" })).toBeInTheDocument();
    await back();
    expect(screen.getByText("5 of 16")).toBeInTheDocument();
  });
});
