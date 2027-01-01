// @vitest-environment jsdom
/**
 * The reason pages and chapters 12 and 13, drawn from the payloads of Sanjin's test people with
 * every text replaced by its Text Library id: each slot lands where the boards put it, a design
 * text the payload doesn't send yet stays out, and the links lead to the next step page. Texts
 * shaped like the library's ("**Title.** Body", "None…", "{page}") are made up here, never copied.
 */
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { track } from "@features/analytics/client";
import InTheWay from "@features/libido-blueprint/ui/report/screens/InTheWay";
import Reason from "@features/libido-blueprint/ui/report/screens/Reason";
import StopWorrying from "@features/libido-blueprint/ui/report/screens/StopWorrying";
import type {
  LibidoReportPayload,
  ScreenKey,
  ScreenProps,
} from "@features/libido-blueprint/ui/report/types";

import { testPayload } from "./reportFixture";

vi.mock("@features/analytics/client", () => ({ track: vi.fn() }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const withStatics = (
  p: LibidoReportPayload,
  extra: Record<string, string>
): LibidoReportPayload => ({
  ...p,
  statics: { ...p.statics, ...extra },
});

/** Draws one screen of a payload; reason pages by their index (0 for the first). */
function draw(p: LibidoReportPayload, key: ScreenKey, reasonIndex?: number) {
  const go = vi.fn<(key: ScreenKey) => void>();
  const sc = p.screens.find((x) => x.key === key) ?? { key, title: "", locked: false };
  const props = { payload: p, screen: sc, go, reasonIndex };
  const View = key === "stop_worrying" ? StopWorrying : key === "in_the_way" ? InTheWay : Reason;
  const { container } = render(<View {...props} />);
  return { go, container };
}
const drawReason = (p: LibidoReportPayload, k: number) => draw(p, `reason_${k + 1}`, k);

const h1 = () => screen.getAllByRole("heading", { level: 1 });
/** The level a screen reader hears under a meter's label: as text, never in an attribute, which
 *  Clarity's mask would let through (DPIA §8.9). */
const level = (label: string) => {
  const card = screen.getAllByText(label)[0]!.closest("div")!;
  expect(card.innerHTML).not.toMatch(/aria-value/);
  return within(card)
    .getAllByText(/^(Low|Medium|High|lo|mid|hi)$/)
    .filter((el) => !el.closest("[aria-hidden]"))
    .map((el) => el.textContent);
};

describe("a reason page", () => {
  it("Mia, reason 1 (D1): every slot in its place, the meter at High, the three headings", () => {
    const p = testPayload("Mia");
    drawReason(p, 0);
    expect(h1().map((h) => h.textContent)).toEqual([p.report.reason_pages[0]!.name]);
    for (const slot of ["WH", "WI", "WHY", "R1", "R2", "NUDGE", "HR", "PROD"])
      expect(screen.getByText(`C09-D1-${slot}`)).toBeInTheDocument();
    expect(level("C09-D1-MTR")).toEqual(["High"]);
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual([
      "What it is",
      "Why it happens",
      "What helps",
    ]);
    // Why it happens: the reason, then the two research lines, as a list.
    const why = screen.getByText("C09-D1-WHY").closest("ul")!;
    expect(within(why).getAllByRole("listitem")).toHaveLength(3);
    // No counter, pointer or AI paragraph while the payload doesn't send them.
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.queryByText(/C09-COUNT|C09-PTR/)).not.toBeInTheDocument();
  });

  it("Mia, reason 2 (D7): Mark's diagram under its title, with one caption and no button", () => {
    const p = testPayload("Mia");
    drawReason(p, 1);
    expect(screen.getByText("C09-D7-DIAG")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "C09-D7-DIAG" })).toBeInTheDocument();
    // The meter's label also names the familiarity curve.
    expect(screen.getAllByText("C09-D7-MTR")).toHaveLength(2);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    cleanup();

    drawReason(
      withStatics(p, {
        "C09-D7-DIAG-AXIS": "axis-1 · axis-2 · axis-3",
        "C09-D7-DIAG-CAP1": "cap-1",
        "C09-D7-DIAG-CAP2": "cap-2",
        "C09-D7-DIAG-CAP3": "cap-3",
        "C09-D7-DIAG-CAP4": "cap-4",
        "C09-D7-DIAG-BTN": "add · again",
      }),
      1
    );
    for (const a of ["axis-1", "axis-2", "axis-3", "cap-1"])
      expect(screen.getByText(a)).toBeInTheDocument();
    const img = screen.getByRole("img", { name: "C09-D7-DIAG" });
    expect(img).toHaveAccessibleDescription("cap-1");
    // The library still has a button and three more captions; no board draws them.
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.queryByText(/cap-[234]|add|again/)).not.toBeInTheDocument();
  });

  it("Mia, reason 3 (D2): Mira's card", () => {
    drawReason(testPayload("Mia"), 2);
    expect(screen.getByRole("img", { name: "Mira" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "On WhatsApp" })).toBeInTheDocument();
    expect(screen.getByText("C09-D2-PROD")).toBeInTheDocument();
  });

  it("Lena, reason 2 (D4): the therapists' faces beside the title, as decoration", () => {
    const p = withStatics(testPayload("Lena"), { "C09-D4-PTITLE": "A way back, with support" });
    expect(p.report.reason_pages[1]!.code).toBe("D4");
    const { container } = drawReason(p, 1);
    // AI-made pictures (Mark, 21 Dec 2026, M8): nothing names them as our therapists.
    expect(
      [...container.querySelectorAll("img")].map((i) => [i.getAttribute("src"), i.alt])
    ).toEqual([1, 2, 3].map((k) => [`/libido-blueprint/therapist-${k}.webp`, ""]));
    expect(screen.getByText("with support")).toHaveClass("italic");
    cleanup();
    // A reason with a guide has the book instead.
    expect(drawReason(testPayload("Mia"), 0).container.querySelector("img")).toBeNull();
  });

  it("breaks before a guide's name only after a short lead-in, as the boards do", () => {
    const p = testPayload("Mia");
    const [guide] = p.report.guides[0]!;
    const brBefore = () => screen.getByText(guide).previousElementSibling?.tagName === "BR";
    for (const [lead, breaks] of [
      ["Twenty characters it", true],
      ["Twenty-one characters", false],
    ] as const) {
      p.report.reason_pages[0]!.texts.PROD = `${lead} ${guide} guide.`;
      drawReason(p, 0);
      expect(brBefore()).toBe(breaks);
      cleanup();
    }
  });

  it("fills the counter, the meter's words, the guide and its page once the payload sends them", async () => {
    const user = userEvent.setup();
    const p = withStatics(testPayload("Mia"), {
      "C09-COUNT": "R {n}/{total}",
      "C09-METER-LOW": "lo",
      "C09-METER-MED": "mid",
      "C09-METER-HIGH": "hi",
      "C09-PTR-GUIDE": "guide on {page}.",
    });
    const [guide] = p.report.guides[0]!;
    p.report.reason_pages[0]!.texts.PROD = `Read our ${guide} guide.`;
    (p.report.reason_pages[0] as { ai?: string }).ai = "AI-PARAGRAPH";
    const { go } = drawReason(p, 0);
    expect(screen.getByText("R 1/3")).toBeInTheDocument();
    expect(screen.getByText("AI-PARAGRAPH")).toBeInTheDocument();
    expect(level("C09-D1-MTR")).toEqual(["hi"]);
    for (const w of ["lo", "mid", "hi"]) expect(screen.getByText(w)).toBeInTheDocument();
    // The guide's name stands on its own (set in Lora italic), inside its line.
    expect(screen.getByText(guide).tagName).toBe("SPAN");
    // The next step is story 14 in Mia's report.
    await user.click(screen.getByRole("button", { name: "Page 14" }));
    expect(go).toHaveBeenCalledWith("next_step");
    // The reason itself is a finding of the report: never Google's.
    expect(track).toHaveBeenLastCalledWith("libido_report_next_step_link", undefined, {
      screen: "reason_1",
      reason: "D1",
    });
  });

  it("Lena, reason 4 (D10): a safety page, with the doctor and no pointer", () => {
    const p = withStatics(testPayload("Lena"), {
      "C09-COUNT": "R {n}/{total}",
      "C09-PTR-GUIDE": "guide on {page}.",
      "C09-PTR-NEXT": "next on {page}.",
    });
    expect(p.report.reason_pages[3]).toMatchObject({ code: "D10", safety: true });
    drawReason(p, 3);
    expect(h1()).toHaveLength(1);
    expect(screen.getByText("R 4/4")).toBeInTheDocument();
    expect(screen.getByText("C09-D10-PROD")).toBeInTheDocument();
    expect(level("C09-D10-MTR")).toHaveLength(1);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("Lena, reason 3 (D9): nothing to offer yet, so the library's note stays out and the pointer shows", () => {
    const p = withStatics(testPayload("Lena"), { "C09-PTR-NEXT": "next on {page}." });
    p.report.reason_pages[2]!.texts.PROD = "None yet (a note for the team).";
    drawReason(p, 2);
    expect(screen.queryByText(/None yet/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Page 14" })).toBeInTheDocument();
  });

  it("Jonas, reason 2 (D8) and 3 (D7): the men's texts, and a meter at Medium", () => {
    const p = testPayload("Jonas");
    drawReason(p, 1);
    expect(h1()[0]).toHaveTextContent(p.report.reason_pages[1]!.name);
    expect(screen.getByText("C09-D8-WH:men")).toBeInTheDocument();
    expect(level("C09-D8-MTR:men")).toEqual(["High"]);
    cleanup();
    drawReason(p, 2);
    expect(level("C09-D7-MTR:men")).toEqual(["Medium"]);
    expect(screen.getByRole("img", { name: "C09-D7-DIAG:men" })).toBeInTheDocument();
  });

  it("Nina (D0): no counter, no meter, Why it matters", () => {
    const p = withStatics(testPayload("Nina"), { "C09-COUNT": "R {n}/{total}" });
    drawReason(p, 0);
    expect(h1()).toHaveLength(1);
    expect(screen.queryByText(/^R /)).not.toBeInTheDocument();
    expect(screen.queryByText("Medium")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Why it matters" })).toBeInTheDocument();
    expect(screen.getByText("C09-D0-WH")).toBeInTheDocument();
  });
});

describe("What you can stop worrying about", () => {
  it("Mia: the intro and count, one ticked item per rule-out, the closing lines", () => {
    const p = testPayload("Mia");
    draw(p, "stop_worrying");
    expect(h1().map((h) => h.textContent)).toEqual(["C12-HEAD"]);
    expect(screen.getByText("C12-COUNT-N").parentElement).toHaveTextContent(
      "C12-INTRO C12-COUNT-N"
    );
    const items = within(screen.getByRole("list")).getAllByRole("listitem");
    expect(items.map((li) => li.textContent)).toEqual(p.report.ch12!.item_ids);
    expect(screen.getByText("C12-CLOSE-FIX C12-CLOSE-WORK")).toBeInTheDocument();
  });

  it("ticks the first alone until the reader scrolls, then each one past 72% of the window", () => {
    // The story's window: 600 px of a page `long` px high, the four items 200 px apart from 100 down.
    const long = vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(1400);
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(600);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
      this: HTMLElement
    ) {
      const k = [...(this.closest("ul")?.children ?? [])].indexOf(this);
      const down = this.closest("[role='region']")!.scrollTop;
      return { top: k < 0 ? 0 : 100 + 200 * k - down } as DOMRect;
    });
    const p = testPayload("Mia");
    const story = (page?: ReactNode) => (
      <div role="region" aria-label="story">
        {page}
      </div>
    );
    const ticked = (...tops: number[]) => {
      // The window still stands where the story before was left.
      const { rerender } = render(story());
      const region = screen.getByRole("region");
      region.scrollTop = 500;
      rerender(
        story(<StopWorrying payload={p} screen={p.screens[0]!} go={vi.fn<ScreenProps["go"]>()} />)
      );
      const on = () =>
        screen.getAllByRole("listitem").filter((li) => li.querySelector(".opacity-100")).length;
      const seen = [on()];
      for (const top of tops) {
        region.scrollTop = top;
        fireEvent.scroll(region);
        seen.push(on());
      }
      cleanup();
      return seen;
    };
    // The second stands above the line from the start, and is ticked with the first scroll. A tick
    // stays when the reader scrolls back up.
    expect(ticked(0, 10, 70, 10)).toEqual([1, 1, 2, 3, 3]);
    // A page that ends before the last one gets there: all of them by its end.
    long.mockReturnValue(800);
    expect(ticked(100, 145)).toEqual([1, 3, 4]);
    // One with next to nothing to scroll: all of them at once.
    long.mockReturnValue(640);
    expect(ticked()).toEqual([4]);
  });

  it("Jonas: the closing lines with his safety reason", () => {
    draw(testPayload("Jonas"), "stop_worrying");
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    expect(screen.getByText("C12-CLOSE-FIX:men C12-CLOSE-WORK-SAFE:men")).toBeInTheDocument();
  });

  it("Lena: nothing ruled out, so no page", () => {
    const p = testPayload("Lena");
    expect(p.report.ch12).toMatchObject({ skip: true, item_ids: [] });
    expect(p.screens.map((sc) => sc.key)).not.toContain("stop_worrying");
    expect(draw(p, "stop_worrying").container).toBeEmptyDOMElement();
  });

  it("Nina (D0): no closing lines; a library item's title stands on its own", () => {
    const p = testPayload("Nina");
    p.report.ch12!.items[0] = "**A made-up title.** A made-up body.";
    draw(p, "stop_worrying");
    expect(screen.getByRole("heading", { level: 2, name: "A made-up title" })).toBeInTheDocument();
    expect(screen.getByText("A made-up body.")).toBeInTheDocument();
    expect(screen.queryByText(/C12-CLOSE/)).not.toBeInTheDocument();
  });
});

describe("What’s in the way", () => {
  it("Mia: the reasons numbered on one card, then the good news", () => {
    const p = testPayload("Mia");
    draw(p, "in_the_way");
    expect(h1().map((h) => h.textContent)).toEqual(["C13-HEAD"]);
    expect(screen.getByText("C13-INTRO-N")).toBeInTheDocument();
    const lines = within(screen.getByRole("list")).getAllByRole("listitem");
    expect(lines.map((li) => li.textContent)).toEqual(
      p.report.ch13!.lines.map((l, k) => `${k + 1}${l}`)
    );
    const news = screen.getByRole("region", { name: "C13-GN-HEAD" });
    expect(within(news).getByText("C13-GN-D1, C13-GN-D7 and C13-GN-D2.")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("Lena: four reasons, and the link to the next step once the payload sends it", async () => {
    const user = userEvent.setup();
    const p = withStatics(testPayload("Lena"), { "C13-TEASER": "teaser" });
    const { go } = draw(p, "in_the_way");
    expect(screen.getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      "1C13-LINE-D3",
      "2C13-LINE-D4",
      "3C13-LINE-D9",
      "4C13-LINE-D10",
    ]);
    await user.click(screen.getByRole("button", { name: "teaser" }));
    expect(go).toHaveBeenCalledWith("next_step");
    // Only a report with something in the way has this page: its name is PostHog's alone.
    expect(track).toHaveBeenLastCalledWith("libido_report_next_step_link", undefined, {
      screen: "in_the_way",
    });
  });

  it("Nina (D0): no page", () => {
    expect(draw(testPayload("Nina"), "in_the_way").container).toBeEmptyDOMElement();
  });
});
