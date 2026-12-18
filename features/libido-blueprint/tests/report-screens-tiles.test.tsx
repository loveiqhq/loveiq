// @vitest-environment jsdom
/**
 * Stories 7 and 8, the turn-on and turn-off tiles: one tile per source in the engine's order, each
 * with its source line, its strongest kind or the close-second sentence, its research and its
 * pointer, for Mia, Sara (no partner) and Jonas (a man). Texts are their Text Library ids
 * (reportFixture), so nothing private is in here.
 */
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { track } from "@features/analytics/client";
import { plain } from "@features/libido-blueprint/ui/report/Md";
import LibidoReportStories from "@features/libido-blueprint/ui/report/ReportStories";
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
    expect(track).toHaveBeenLastCalledWith("libido_report_tile", {
      screen: "turn_ons",
      source: "A3",
      index: 3,
      open: true,
    });

    await user.click(buttons[2]!);
    expect(expanded()).toEqual(["false", "false", "false"]);
    expect(track).toHaveBeenLastCalledWith("libido_report_tile", {
      screen: "turn_ons",
      source: "A3",
      index: 3,
      open: false,
    });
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
