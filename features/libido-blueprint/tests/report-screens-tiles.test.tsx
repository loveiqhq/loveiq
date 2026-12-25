// @vitest-environment jsdom
/**
 * Stories 7 and 8, the turn-on and turn-off tiles: one tile per source in the engine's order, each
 * with its source line, its strongest kind or the close-second sentence, its research and its
 * pointer, for Mia, Sara (no partner) and Jonas (a man). Texts are their Text Library ids
 * (reportFixture), so nothing private is in here.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { track } from "@features/analytics/client";
import { plain } from "@features/libido-blueprint/ui/report/Md";
import LibidoReportStories from "@features/libido-blueprint/ui/report/ReportStories";
import { tileStack } from "@features/libido-blueprint/ui/report/screens/tileStack";
import TurnOffs from "@features/libido-blueprint/ui/report/screens/TurnOffs";
import TurnOns from "@features/libido-blueprint/ui/report/screens/TurnOns";

import { testPayload, type TestPerson } from "./reportFixture";

vi.mock("@features/analytics/client", () => ({ track: vi.fn() }));

beforeAll(() => {
  // jsdom doesn't scroll; opening a tile asks to.
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  cleanup();
  window.location.hash = "";
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

type Story = "turn_ons" | "turn_offs";

/** One story drawn on its own, with extra fixed texts if given; returns its chapter. */
function draw(name: TestPerson, key: Story, statics: Record<string, string> = {}) {
  const base = testPayload(name, true);
  const payload = { ...base, statics: { ...base.statics, ...statics } };
  const Screen = key === "turn_ons" ? TurnOns : TurnOffs;
  const sc = payload.screens.find((x) => x.key === key)!;
  render(<Screen payload={payload} screen={sc} go={vi.fn()} />);
  return payload.report[key === "turn_ons" ? "ch7" : "ch8"]!;
}

/** Per tile, in order: source, source line, kind (null: a close second), pointer. */
type Row = [string, string, string | null, string];
const EXPECTED: Record<"Mia" | "Sara" | "Jonas", Record<Story, Row[]>> = {
  Mia: {
    turn_ons: [
      ["A1", "C07-SRC-MIND-MORE", null, "C07-PTR-MIND-TOUCH"],
      ["A2", "C07-SRC-PARTNER-MORE", "C07-KIND-CARE", "C07-PTR-PARTNER"],
      ["A3", "C07-SRC-NEW-SAME", "C07-KIND-LETGO", "C07-PTR-NEW"],
    ],
    turn_offs: [
      // Her top turn-on and turn-off kinds are a pair: the first tile ends with their link line.
      ["B1", "C08-SRC-HEAD-MORE", "C08-KIND-SELF-TOP", "C08-LINK-TOUCH-SELF"],
      ["B2", "C08-SRC-SYNC-MORE", "C08-KIND-MISSED", "C08-PTR-SYNC"],
      ["B3", "C08-SRC-SAFE-MORE", "C08-KIND-TRUST", "C08-PTR-SAFE"],
    ],
  },
  Sara: {
    turn_ons: [
      ["A1", "C07-SRC-MIND-SAME", "C07-KIND-CHEM-TOP", "C07-PTR-MIND-CHEM"],
      ["A3", "C07-SRC-NEW-SAME", "C07-KIND-PLACE", "C07-PTR-NEW"],
      ["A2", "C07-SRC-PARTNER-LESS", "C07-KIND-CARE", "C07-PTR-PARTNER"],
    ],
    turn_offs: [
      ["B1", "C08-SRC-HEAD-MORE", null, "C08-PTR-HEAD"],
      ["B3", "C08-SRC-SAFE-SAME", "C08-KIND-ONLYSEX", "C08-PTR-SAFE"],
      ["B2", "C08-SRC-SYNC-SAME", null, "C08-PTR-SYNC"],
    ],
  },
  Jonas: {
    turn_ons: [
      ["A1", "C07-SRC-MIND-SAME:men", null, "C07-PTR-MIND-CHEM:men"],
      ["A3", "C07-SRC-NEW-SAME:men", null, "C07-PTR-NEW:men"],
      ["A2", "C07-SRC-PARTNER-SAME:men", null, "C07-PTR-PARTNER:men"],
    ],
    turn_offs: [
      ["B1", "C08-SRC-HEAD-MORE:men", "C08-KIND-PERF-TOP:men", "C08-PTR-HEAD:men"],
      ["B2", "C08-SRC-SYNC-SAME:men", null, "C08-PTR-SYNC:men"],
      ["B3", "C08-SRC-SAFE-SAME:men", null, "C08-PTR-SAFE:men"],
    ],
  },
};

describe.each(["Mia", "Sara", "Jonas"] as const)("%s's tiles", (name) => {
  it.each(["turn_ons", "turn_offs"] as const)(
    "%s: in the engine's order, each with its texts, the first open",
    (key) => {
      const ch = draw(name, key);
      const rows = EXPECTED[name][key];
      expect(ch.boxes.map((b) => b.src)).toEqual(rows.map(([src]) => src));
      expect(screen.getAllByRole("heading", { level: 1 }).map((h) => h.textContent)).toEqual([
        ch.head,
      ]);
      screen.getByText(ch.intro);

      const heads = screen.getAllByRole("heading", { level: 2 });
      expect(heads).toHaveLength(rows.length);
      rows.forEach(([, srcLine, kind, pointer], i) => {
        const b = ch.boxes[i]!;
        const tile = within(heads[i]!.closest("li")!);
        expect(heads[i]!.textContent!.startsWith(`${b.name}: ${b.pct}`)).toBe(true);
        expect(tile.getByRole("button", { hidden: true })).toHaveAttribute(
          "aria-expanded",
          String(i === 0)
        );
        // Only the open tile's texts are on show; the others' wait in the page.
        if (i === 0) expect(tile.getByText(srcLine)).toBeVisible();
        else expect(tile.getByText(srcLine)).not.toBeVisible();
        tile.getByText(pointer);
        for (const line of b.research) tile.getByText(line);
        if (kind) {
          tile.getByText(kind);
          expect(b.second).toBeNull();
        } else {
          // The close second: the strongest kind in bold, then the sentence naming the runner-up.
          expect(b.second).not.toBeNull();
          expect(tile.getByText(b.kind, { selector: "strong" })).toBeInTheDocument();
          tile.getByText((_, el) => el?.tagName === "P" && el.textContent === plain(b.kind_text));
        }
      });
    }
  );
});

/** The boards' own script (Report-Mia-07 and -08), for tiles that all fit its window. */
function board(scroll: number, first: number, heads: number[], bodies: number[]) {
  const ss = (x: number) => {
    const v = Math.max(0, Math.min(1, x));
    return v * v * (3 - 2 * v);
  };
  const p = Math.max(0, Math.min(2, scroll / 300));
  const i = Math.min(1, Math.floor(p));
  const t = ss((p - i - 0.12) / 0.76);
  const f = [0, 0, 0];
  f[i] = 1 - t;
  f[i + 1] = t;
  const closed = heads.map((h, k) => h + 14 * Math.min(1, f[k]! * 4));
  const T = [0, first + closed[0]! + 14 - 12, first + closed[0]! + 14 + closed[1]! + 14 - 12];
  return { f, y: T[i]! + (T[i + 1]! - T[i]!) * t, height: 670 + 640, bodies };
}

describe("the stack of tiles as the page scrolls", () => {
  const sizes = { view: 670, first: 93, heads: [98, 98, 98], bodies: [420, 380, 400] };

  it("is the boards', step by step, where every tile fits the window", () => {
    for (let scroll = 0; scroll <= 640; scroll += 5) {
      const ours = tileStack(scroll, sizes);
      const theirs = board(scroll, sizes.first, sizes.heads, sizes.bodies);
      ours.open.forEach((f, k) => expect(f).toBeCloseTo(theirs.f[k]!, 9));
      expect(ours.shift).toBeCloseTo(theirs.y, 9);
      expect(ours.height).toBe(theirs.height);
    }
    expect(tileStack(0, sizes).starts).toEqual([0, 300, 600]);
  });

  it("reads a tile taller than the window to its end before the next one opens", () => {
    const small = { ...sizes, view: 400 };
    const at = (scroll: number) => tileStack(scroll, small);
    // Open, tile 1 ends at 93 + 98 + 14 + 420 = 625, and 14 px are left under it.
    expect(at(0).starts).toEqual([0, 239 + 300, 239 + 300 + (12 + 98 + 14 + 380 + 14 - 400) + 300]);
    expect(at(239)).toMatchObject({ open: [1, 0, 0], shift: 239 });
    // The last one too, and the page ends there.
    const end = at(0).height - small.view;
    const last = at(end);
    expect(last.open).toEqual([0, 0, 1]);
    const bottom = small.first + 2 * (98 + 14) + 98 + 14 + 400 - last.shift;
    expect(bottom).toBeCloseTo(400 - 14, 9);
    // It never jumps on the way.
    for (let scroll = 1; scroll <= end; scroll++)
      expect(Math.abs(at(scroll).shift - at(scroll - 1).shift)).toBeLessThan(4);
  });

  /** Mia's turn-ons in the stories, in a window of the boards' height. */
  function stories() {
    const user = userEvent.setup();
    const of = (test: (el: Element) => number) =>
      function (this: Element) {
        return test(this);
      };
    vi.spyOn(Element.prototype, "clientHeight", "get").mockImplementation(
      of((el) => (el.getAttribute("role") === "region" ? 670 : 0))
    );
    vi.spyOn(Element.prototype, "scrollHeight", "get").mockImplementation(of(() => 400));
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(of(() => 96));
    const glide = vi.fn();
    Element.prototype.scrollTo = glide as typeof Element.prototype.scrollTo;

    window.location.hash = "#7";
    const payload = testPayload("Mia", true);
    render(<LibidoReportStories payload={payload} />);
    const region = screen.getByRole("region");
    const boxes = payload.report.ch7!.boxes;
    const button = (k: number) =>
      screen.getByRole("button", { name: new RegExp(`^${boxes[k]!.name}: `) });
    const expanded = () =>
      within(region)
        .getAllByRole("button")
        .map((b) => b.getAttribute("aria-expanded"));
    const scrollTo = (top: number) => {
      region.scrollTop = top;
      fireEvent.scroll(region);
    };
    const event = (k: number, via: string) => [
      "libido_report_tile",
      { screen: "turn_ons", open: true, index: k + 1, via },
      // Which one stands there is a finding of the report: never Google's.
      { source: boxes[k]!.src },
    ];
    return { user, glide, button, expanded, scrollTo, event, lines: boxes.map((b) => b.src_line) };
  }

  it("follows the scroll in the stories; a tap glides to its tile, and both are tracked", async () => {
    const { user, glide, button, expanded, scrollTo, event, lines } = stories();
    expect(expanded()).toEqual(["true", "false", "false"]);
    expect(screen.getByText(lines[0]!)).toBeVisible();
    expect(screen.getByText(lines[1]!)).not.toBeVisible();

    scrollTo(300);
    expect(expanded()).toEqual(["false", "true", "false"]);
    expect(screen.getByText(lines[0]!)).not.toBeVisible();
    expect(screen.getByText(lines[1]!)).toBeVisible();
    expect(track).toHaveBeenLastCalledWith(...event(1, "scroll"));

    fireEvent.click(button(2));
    expect(glide).toHaveBeenLastCalledWith({ top: 600, behavior: "smooth" });
    expect(track).toHaveBeenLastCalledWith(...event(2, "tap"));
    scrollTo(600);
    expect(expanded()).toEqual(["false", "false", "true"]);
    expect(track).toHaveBeenLastCalledWith(...event(2, "tap"));
    // The open one stays open: there is always one.
    vi.mocked(track).mockClear();
    await user.click(button(2));
    expect(track).not.toHaveBeenCalled();
    expect(expanded()).toEqual(["false", "false", "true"]);
  });

  it("brings in the tile a key puts the focus on, which may stand below the window or above it", async () => {
    const { user, glide, button, scrollTo, event } = stories();
    button(0).focus();
    await user.tab();
    expect(button(1)).toHaveFocus();
    await waitFor(() => expect(glide).toHaveBeenLastCalledWith({ top: 300, behavior: "smooth" }));
    expect(track).toHaveBeenLastCalledWith(...event(1, "key"));
    // Enter before the glide has ended is no second opening.
    vi.mocked(track).mockClear();
    await user.keyboard("{Enter}");
    scrollTo(300);
    expect(track).not.toHaveBeenCalled();

    await user.tab({ shift: true });
    expect(button(0)).toHaveFocus();
    await waitFor(() => expect(glide).toHaveBeenLastCalledWith({ top: 0, behavior: "smooth" }));
    expect(track).toHaveBeenLastCalledWith(...event(0, "key"));
  });
});

describe("a tile", () => {
  it("opens one at a time, says where the reader sits, and is tracked", async () => {
    const user = userEvent.setup();
    const ch = draw("Mia", "turn_ons");
    const buttons = screen.getAllByRole("button");
    const expanded = () => buttons.map((b) => b.getAttribute("aria-expanded"));
    const panel = (b: HTMLElement) => document.getElementById(b.getAttribute("aria-controls")!)!;

    expect(expanded()).toEqual(["true", "false", "false"]);
    expect([ch.boxes[0]!.pct, ch.boxes[2]!.pct]).toEqual([94, 65]);
    expect(buttons[0]).toHaveAccessibleName(
      `${ch.boxes[0]!.name}: 94th percentile, more than most`
    );
    expect(buttons[2]).toHaveAccessibleName(`${ch.boxes[2]!.name}: 65th percentile, average`);
    expect(panel(buttons[0]!)).toBeVisible();

    await user.click(buttons[2]!);
    expect(expanded()).toEqual(["false", "false", "true"]);
    expect(panel(buttons[0]!)).not.toBeVisible();
    expect(panel(buttons[2]!)).toBeVisible();
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
    expect(track).toHaveBeenLastCalledWith(
      "libido_report_tile",
      { screen: "turn_ons", index: 3, open: true, via: "tap" },
      { source: "A3" }
    );

    await user.click(buttons[2]!);
    expect(expanded()).toEqual(["false", "false", "false"]);
    expect(track).toHaveBeenLastCalledWith(
      "libido_report_tile",
      { screen: "turn_ons", index: 3, open: false, via: "tap" },
      { source: "A3" }
    );
  });

  it("titles the kind with C07-KIND-LABEL in both chapters, once the payload sends it", () => {
    draw("Mia", "turn_ons");
    expect(screen.queryAllByRole("heading", { level: 3 })).toEqual([]);
    cleanup();
    for (const key of ["turn_ons", "turn_offs"] as const) {
      draw("Jonas", key, { "C07-KIND-LABEL": "C07-KIND-LABEL" });
      // The open tile's is on show; the closed tiles' wait with their texts.
      expect(screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual([
        "C07-KIND-LABEL",
      ]);
      cleanup();
    }
  });

  it("in the stories: its button and a tap on its texts never turn the story", async () => {
    const user = userEvent.setup();
    const payload = testPayload("Mia", true);
    const second = payload.report.ch7!.boxes[1]!;
    window.location.hash = "#7";
    render(<LibidoReportStories payload={payload} />);
    expect(screen.getByText("7 of 16")).toBeInTheDocument();

    const button = screen.getByRole("button", { name: new RegExp(`^${second.name}: `) });
    await user.click(button);
    expect(button).toHaveAttribute("aria-expanded", "true");
    await user.click(screen.getByText(second.src_line));
    expect(screen.getByText("7 of 16")).toBeInTheDocument();

    // Outside the tiles a tap still turns it.
    await user.click(screen.getByRole("heading", { level: 1 }));
    expect(screen.getByText("8 of 16")).toBeInTheDocument();
    expect(screen.getAllByRole("heading", { level: 1 }).map((h) => h.textContent)).toEqual([
      payload.report.ch8!.head,
    ]);
  });
});
