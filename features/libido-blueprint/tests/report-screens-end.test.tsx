// @vitest-environment jsdom
/**
 * The report's last three stories: Your next step (14), Track your change (15) and Sources (16).
 * Texts are their Text Library ids (reportFixture); the rows whose shape the screens read (prices,
 * check-in options, the reminder) get made-up rows of the same shape, never the library's words.
 */
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import LibidoReportStories from "@features/libido-blueprint/ui/report/ReportStories";
import NextStep from "@features/libido-blueprint/ui/report/screens/NextStep";
import { nextStepCards } from "@features/libido-blueprint/ui/report/screens/nextStepCards";
import Sources, { SourceList } from "@features/libido-blueprint/ui/report/screens/Sources";
import Track from "@features/libido-blueprint/ui/report/screens/Track";
import type { LibidoReportPayload, ScreenKey } from "@features/libido-blueprint/ui/report/types";

import { testPayload, type TestPerson } from "./reportFixture";

vi.mock("@features/analytics/client", () => ({ track: vi.fn() }));

afterEach(() => {
  cleanup();
  window.location.hash = "";
});

/** A paid report with chapter 14's rows too: the headline, the intros and every row its cards name. */
function payloadOf(name: TestPerson, rows: Record<string, string> = {}): LibidoReportPayload {
  const p = testPayload(name);
  const ids = [
    "C14-HEAD",
    "C14-INTRO-1",
    "C14-INTRO-2",
    "C14-INTRO-3",
    ...nextStepCards(p.report.shown, p.report.fired, p.hasPartner).flatMap((c) =>
      Object.values(c.ids).flat()
    ),
  ];
  return {
    ...p,
    statics: { ...p.statics, ...Object.fromEntries(ids.map((id) => [id, id])), ...rows },
  };
}

const props = (payload: LibidoReportPayload, key: ScreenKey, go = vi.fn()) => ({
  payload,
  screen: payload.screens.find((sc) => sc.key === key)!,
  go,
});

describe("Your next step (14)", () => {
  it("Mia: one headline, three cards in gen.py's order, every row each card names", () => {
    const p = payloadOf("Mia");
    render(<NextStep {...props(p, "next_step")} />);
    expect(screen.getAllByRole("heading", { level: 1 }).map((h) => h.textContent)).toEqual([
      "C14-HEAD",
    ]);
    expect(screen.getByText("C14-INTRO-3")).toBeInTheDocument();
    // One heading per card, in the list of cards.
    const cards = screen.getAllByRole("list")[0]!;
    expect(
      within(cards)
        .getAllByRole("heading", { level: 2 })
        .map((h) => h.textContent)
    ).toEqual(["C14-GUIDE-BC-HEAD", "C14-GUIDE-NP-HEAD", "C14-MIRA-D2-HEAD"]);
    for (const id of [
      "C14-GUIDE-BC-TEXT",
      "C14-GUIDE-BC-B3",
      "C14-GUIDE-NP-B1",
      "C14-MIRA-D2-TEXT",
      "C14-MIRA-B1",
      "C14-MIRA-D2-B2",
      "C14-MIRA-FOOT",
    ])
      expect(screen.getByText(id)).toBeInTheDocument();
    expect(screen.getAllByText("C14-GUIDE-BADGE")).toHaveLength(2);
    // Mira has no button; each guide hides its prices behind one.
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual([
      "C14-GUIDE-OPEN-BTN",
      "C14-GUIDE-OPEN-BTN",
    ]);
  });

  it("a guide's prices open from its button, start on the preselected one, and buy at the chosen price", async () => {
    const user = userEvent.setup();
    const onAction = vi.fn();
    const p = payloadOf("Tom", {
      "C14-GUIDE-PRICES": "€1 low · €2 fair (preselected) · €3 high · own",
      "C14-GUIDE-BTN": "buy for {price}",
    });
    render(<NextStep {...props(p, "next_step")} onAction={onAction} />);
    expect(screen.getByText("C14-INTRO-1")).toBeInTheDocument();
    const open = screen.getByRole("button", { name: "C14-GUIDE-OPEN-BTN" });
    expect(open).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("radio")).not.toBeInTheDocument();

    await user.click(open);
    expect(open).toHaveAttribute("aria-expanded", "true");
    const group = screen.getByRole("group", { name: "C14-GUIDE-PWYW-HEAD" });
    expect(within(group).getAllByRole("radio")).toHaveLength(4);
    expect(screen.getByRole("radio", { name: "€2 fair" })).toBeChecked();
    expect(screen.getByText("C14-GUIDE-FOOT")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "buy for €2" }));
    expect(onAction).toHaveBeenLastCalledWith({ kind: "guide", guide: "NP", price: "€2" });
    // The Novelty and Play guide isn't written yet: the card says so instead of going quiet.
    expect(screen.getByRole("status")).toHaveTextContent("This guide is still being written.");

    // Their own amount: a field, and the button waits for a sum.
    await user.click(screen.getByRole("radio", { name: "own" }));
    const buy = screen.getByRole("button", { name: /^buy for/ });
    expect(buy).toBeDisabled();
    await user.type(screen.getByRole("textbox", { name: "own" }), "4,50");
    await user.click(screen.getByRole("button", { name: "buy for €4,50" }));
    expect(onAction).toHaveBeenLastCalledWith({ kind: "guide", guide: "NP", price: "€4,50" });
  });

  it("Lena: the therapist and the stress guide, through onAction", async () => {
    const user = userEvent.setup();
    const onAction = vi.fn();
    const p = payloadOf("Lena", {
      "C14-SOON-B-COVER": "series · soon · cover title · subtitle · one · two",
    });
    render(<NextStep {...props(p, "next_step")} onAction={onAction} />);
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual([
      "C14-GUIDE-NP-HEAD",
      "C14-SOON-A-HEAD",
      "C14-SOON-B-HEAD",
    ]);

    const therapist = screen.getByRole("button", { name: "C14-SOON-A-BTN" });
    await user.click(therapist);
    expect(therapist).toHaveAttribute("aria-pressed", "true");
    expect(onAction).toHaveBeenLastCalledWith({ kind: "soon", key: "A", on: true });

    const notify = screen.getByRole("checkbox", { name: "C14-SOON-B-BTN" });
    expect(notify).not.toBeChecked();
    await user.click(notify);
    expect(notify).toBeChecked();
    expect(onAction).toHaveBeenLastCalledWith({ kind: "soon", key: "B", on: true });
    // The cover draws its lines; the pitch and the ribbon are the library's.
    expect(screen.getByText("cover title")).toBeInTheDocument();
    expect(screen.getByText("one · two")).toBeInTheDocument();
    expect(screen.getByText("C14-SOON-B-PITCH")).toBeInTheDocument();
    expect(screen.getByText("C14-SOON-B-BADGE")).toBeInTheDocument();
  });

  it("Sara: the therapist and explore, two places to start", async () => {
    const user = userEvent.setup();
    const onAction = vi.fn();
    render(<NextStep {...props(payloadOf("Sara"), "next_step")} onAction={onAction} />);
    expect(screen.getByText("C14-INTRO-2")).toBeInTheDocument();
    expect(screen.getByText("C14-EXPLORE-TEXT")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "C14-EXPLORE-BTN" }));
    expect(onAction).toHaveBeenLastCalledWith({ kind: "explore" });
  });

  it("in the stories, a card's button does not turn the page", async () => {
    const user = userEvent.setup();
    render(<LibidoReportStories payload={payloadOf("Mia")} />);
    await user.click(screen.getByRole("button", { name: "Go to story 14: Your next step" }));
    expect(screen.getByText("14 of 16")).toBeInTheDocument();
    await user.click(screen.getAllByRole("button", { name: "C14-GUIDE-OPEN-BTN" })[0]!);
    await user.click(screen.getAllByRole("radio")[0]!);
    expect(screen.getByText("14 of 16")).toBeInTheDocument();
  });
});

describe("Track your change (15)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-18T12:00:00Z"));
  });
  afterEach(() => vi.useRealTimers());

  const rows = {
    "C15-CHECKIN-OPTIONS": "soon · later · much later",
    "C15-CHECKIN-WHEN": "retake on {date}",
    "C15-REMIND": "remind me · set for {date}",
  };

  it("retakes in 4 weeks unless another option is picked, and the reminder follows the date", async () => {
    const user = userEvent.setup();
    const onRemind = vi.fn();
    const p = payloadOf("Mia", rows);
    render(<Track {...props(p, "track")} onRemind={onRemind} />);
    expect(screen.getAllByRole("heading", { level: 1 }).map((h) => h.textContent)).toEqual([
      "C15-HEAD",
    ]);
    const group = screen.getByRole("radiogroup", { name: "C15-CHECKIN-HEAD" });
    expect(within(group).getByRole("radio", { name: "soon" })).toBeChecked();
    expect(screen.getByText("retake on 15 January 2027")).toBeInTheDocument();

    const remind = screen.getByRole("button", { name: "remind me" });
    await user.click(remind);
    expect(remind).toHaveTextContent("set for 15 January 2027");
    expect(remind).toHaveAttribute("aria-pressed", "true");
    expect(onRemind).toHaveBeenLastCalledWith(new Date("2027-01-15T12:00:00Z"));

    // Another option moves the date (13 weeks) and takes the reminder off.
    await user.click(within(group).getByRole("radio", { name: "later" }));
    expect(screen.getByText("retake on 19 March 2027")).toBeInTheDocument();
    expect(onRemind).toHaveBeenLastCalledWith(null);
    expect(remind).toHaveTextContent("remind me");
    await user.click(within(group).getByRole("radio", { name: "much later" }));
    expect(screen.getByText("retake on 18 June 2027")).toBeInTheDocument();
  });

  it("counts the studies under the sources' title, and says nothing without them", () => {
    const rows = { "C15-SOURCES-COUNT": "{n} studies" };
    render(<Track {...props({ ...payloadOf("Sara", rows), sourceCount: 31 }, "track")} />);
    expect(
      screen.getByRole("button", { name: /C15-SOURCES-HEAD\s*31 studies/ })
    ).toBeInTheDocument();
    cleanup();
    render(<Track {...props({ ...payloadOf("Sara", rows), sourceCount: 0 }, "track")} />);
    expect(screen.queryByText(/studies/)).not.toBeInTheDocument();
  });

  it("names when to get help and leads to the sources", async () => {
    const user = userEvent.setup();
    const go = vi.fn();
    render(<Track {...props(payloadOf("Sara", rows), "track", go)} />);
    expect(screen.getByRole("heading", { level: 2, name: "C15-HELP-HEAD" })).toBeInTheDocument();
    expect(screen.getByText("C15-HELP-TEXT")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /C15-SOURCES-HEAD/ }));
    expect(go).toHaveBeenCalledWith("sources");
  });
});

describe("Sources (16)", () => {
  it("draws the headline, intro and footer, with the payload's sources between", () => {
    const p = {
      ...payloadOf("Mia"),
      sources: [{ group: "Story 3 · a story", entries: ["Author, A. (2001). One."] }],
    };
    render(<Sources {...props(p, "sources")} />);
    expect(screen.getAllByRole("heading", { level: 1 }).map((h) => h.textContent)).toEqual([
      "C16-HEAD",
    ]);
    expect(screen.getByText("C16-INTRO")).toBeInTheDocument();
    expect(screen.getByText("C16-FOOTER")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 2, name: "Story 3 · a story" })
    ).toBeInTheDocument();
    expect(screen.getByRole("listitem")).toHaveTextContent("Author, A. (2001). One.");
  });

  it("the list: one labelled group each, its sources as a list", () => {
    render(
      <SourceList
        groups={[
          {
            group: "Story 3 · a story",
            entries: ["Author, A. (2001). One.", "Other, B. (2002). Two."],
          },
          { group: "measured", entries: ["Third, C. (2003). Three."] },
        ]}
      />
    );
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual([
      "Story 3 · a story",
      "measured",
    ]);
    expect(
      screen.getAllByRole("list").map((l) => within(l).getAllByRole("listitem").length)
    ).toEqual([2, 1]);
  });
});
