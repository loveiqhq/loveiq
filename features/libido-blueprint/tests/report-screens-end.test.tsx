// @vitest-environment jsdom
/**
 * The report's last three stories: Your next step (14), Track your change (15) and Sources (16).
 * Texts are their Text Library ids (reportFixture); the rows whose shape the screens read (prices,
 * check-in options, the reminder) get made-up rows of the same shape, never the library's words.
 */
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { RequestKind } from "@features/libido-blueprint/server/store";
import LibidoReportStories from "@features/libido-blueprint/ui/report/ReportStories";
import NextStep from "@features/libido-blueprint/ui/report/screens/NextStep";
import { nextStepCards } from "@features/libido-blueprint/ui/report/screens/nextStepCards";
import Sources, { SourceList } from "@features/libido-blueprint/ui/report/screens/Sources";
import Track from "@features/libido-blueprint/ui/report/screens/Track";
import type { LibidoReportPayload, ScreenKey } from "@features/libido-blueprint/ui/report/types";

import { testPayload, type TestPerson } from "./reportFixture";

vi.mock("@features/analytics/client", () => ({
  track: vi.fn(),
  getGaMeasurementContext: () => ({ clientId: "1.2", sessionId: "3", consent: true }),
}));
vi.mock("@shared/http/csrf-client", () => ({ getCsrfToken: () => "csrf" }));
const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
beforeEach(() => {
  fetchMock.mockReset().mockImplementation(async () => new Response("{}"));
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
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
    ...nextStepCards(p.report).flatMap((c) => Object.values(c.ids).flat()),
  ];
  return {
    ...p,
    statics: { ...p.statics, ...Object.fromEntries(ids.map((id) => [id, id])), ...rows },
  };
}

/** The check-in card's rows, in the library's shape. */
const REMIND_ROWS = {
  "C15-CHECKIN-OPTIONS": "soon · later · much later",
  "C15-REMIND": "remind me · set for {date}",
};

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
    // Mark, 21 Dec: the Body Confidence guide sells at its one price, €3.99, with no picker (M1);
    // Novelty and Play isn't written yet, so it is coming soon with a "notify me" (M2). Mira has no button.
    expect(screen.getAllByText("C14-GUIDE-BADGE")).toHaveLength(1);
    expect(screen.getByText("Coming soon")).toBeInTheDocument();
    expect(screen.queryByText("C14-GUIDE-OPEN-BTN")).not.toBeInTheDocument();
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual([
      "C14-GUIDE-BTN→",
      "Notify me when it’s ready",
      "Maybe later",
    ]);
  });

  it("the guide's box says it as its board does: a title per point, the guarantee on its own line", () => {
    const p = payloadOf("Mia", {
      "C14-GUIDE-BC-B1": "**What it is.** One line on it.",
      "C14-GUIDE-BC-B2": "A point without a title.",
      "C14-GUIDE-FOOT": "money back · paid once",
    });
    render(<NextStep {...props(p, "next_step")} />);
    // The title without its full stop, the rest below it.
    const title = screen.getByText("What it is");
    expect(title.closest("li")!.querySelectorAll("br")).toHaveLength(1);
    expect(title.closest("li")).toHaveTextContent("What it isOne line on it.");
    expect(
      screen.getByText("A point without a title.").closest("li")!.querySelector("br")
    ).toBeNull();
    expect(screen.getByText("money back")).toBeInTheDocument();
    expect(screen.getByText("paid once")).toBeInTheDocument();
    // Mira doesn't come with Novelty and Play yet (Mark, 28 Dec 2026).
    expect(screen.getByText("C14-GUIDE-NP-B2")).toBeInTheDocument();
    expect(screen.queryByText("C14-GUIDE-NP-B3")).not.toBeInTheDocument();
  });

  it("Maybe later turns to the page after it", async () => {
    const user = userEvent.setup();
    const go = vi.fn();
    render(<NextStep {...props(payloadOf("Mia"), "next_step", go)} />);
    await user.click(screen.getByRole("button", { name: "Maybe later" }));
    expect(go).toHaveBeenCalledWith("track");
  });

  it("the Body Confidence guide buys at its one price, and Novelty and Play takes a notify me (M1, M2)", async () => {
    const user = userEvent.setup();
    const onAction = vi.fn();
    const p = payloadOf("Mia", { "C14-GUIDE-BTN": "Get my guide for {price}" });
    render(<NextStep {...props(p, "next_step")} onAction={onAction} />);
    expect(screen.queryByRole("radio")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Get my guide for €3.99" }));
    expect(onAction).toHaveBeenLastCalledWith({ kind: "guide", guide: "BC", cents: 399 });

    const notify = screen.getByRole("button", { name: "Notify me when it’s ready" });
    expect(notify).toHaveAttribute("aria-pressed", "false");
    await user.click(notify);
    expect(notify).toHaveAttribute("aria-pressed", "true");
    expect(onAction).toHaveBeenLastCalledWith({ kind: "soon", key: "NP", on: true });
    const thanks = /We’ll email you the day it’s ready\./;
    expect(screen.getByText(thanks)).toHaveAttribute("role", "status");
    // A second press takes it back, as the therapist's button does.
    await user.click(notify);
    expect(onAction).toHaveBeenLastCalledWith({ kind: "soon", key: "NP", on: false });
    expect(screen.queryByText(thanks)).not.toBeInTheDocument();
  });

  it("Lena: the therapist and the stress guide, through onAction", async () => {
    const user = userEvent.setup();
    const onAction = vi.fn();
    const p = payloadOf("Lena", {
      "C14-SOON-A-HEAD": "Someone who fits you",
      "C14-SOON-B-COVER": "series · soon · cover title, second part · subtitle · one · two",
      "C14-SOON-B-PITCH": "**The lead in bold.** The rest of it.",
    });
    render(<NextStep {...props(p, "next_step")} onAction={onAction} />);
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual([
      "C14-GUIDE-NP-HEAD",
      "Someone who fits you",
      "C14-SOON-B-HEAD",
    ]);
    // The boards' last words in the gradient's italics.
    for (const words of ["fits you", "in bold", "second part"])
      expect(screen.getByText(words)).toHaveClass("italic");

    // Mark, 21 Dec (M8): the board's three photos, which we have the rights to. They are
    // AI-made, so they stay decoration: nothing names them as our therapists.
    const faces = [...document.querySelectorAll("img")].filter((i) =>
      i.getAttribute("src")?.includes("/libido-blueprint/therapist-")
    );
    expect(faces).toHaveLength(3);
    for (const face of faces) expect(face).toHaveAttribute("alt", "");

    const therapist = screen.getByRole("button", { name: "C14-SOON-A-BTN" });
    await user.click(therapist);
    expect(therapist).toHaveAttribute("aria-pressed", "true");
    expect(onAction).toHaveBeenLastCalledWith({ kind: "soon", key: "A", on: true });
    // Mark, 23 Dec 2026 (M15): the team looks for one by hand, so nothing here says "not yet".
    const thanks = "Thanks. We’ll look for a therapist who fits you and email you.";
    expect(screen.getByText(thanks)).toHaveAttribute("role", "status");
    await user.click(therapist);
    expect(onAction).toHaveBeenLastCalledWith({ kind: "soon", key: "A", on: false });
    expect(screen.queryByText(thanks)).not.toBeInTheDocument();

    const notify = screen.getByRole("checkbox", { name: "C14-SOON-B-BTN" });
    expect(notify).not.toBeChecked();
    await user.click(notify);
    expect(notify).toBeChecked();
    expect(onAction).toHaveBeenLastCalledWith({ kind: "soon", key: "B", on: true });
    // The cover draws its lines; the pitch and the ribbon are the library's.
    expect(screen.getByText(/^cover title,/)).toBeInTheDocument();
    expect(screen.getByText("one · two")).toBeInTheDocument();
    expect(screen.getByText("The rest of it.")).toBeInTheDocument();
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

  it("a notify me that couldn't be saved is taken back, and says so", async () => {
    const user = userEvent.setup();
    for (const [person, role, name] of [
      ["Mia", "button", "Notify me when it’s ready"],
      ["Lena", "button", "C14-SOON-A-BTN"],
      ["Lena", "checkbox", "C14-SOON-B-BTN"],
    ] as const) {
      const onAction = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true);
      render(<NextStep {...props(payloadOf(person), "next_step")} onAction={onAction} />);
      const notify = screen.getByRole(role, { name });
      const isOn = () =>
        role === "checkbox"
          ? (notify as HTMLInputElement).checked
          : notify.getAttribute("aria-pressed") === "true";
      await user.click(notify);
      expect(await screen.findByRole("alert")).toHaveTextContent("That didn’t save.");
      expect(isOn()).toBe(false);
      expect(screen.queryByText(/^Thanks\./)).not.toBeInTheDocument();
      // The next press saves it, and the line goes.
      await user.click(notify);
      expect(isOn()).toBe(true);
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      cleanup();
    }
  });

  it("a second tap waits for the first one's answer: two taps on a dead line leave it off", async () => {
    const user = userEvent.setup();
    let answer = (_: boolean) => {};
    const onAction = vi.fn(() => new Promise<boolean>((done) => (answer = done)));
    render(<NextStep {...props(payloadOf("Mia"), "next_step")} onAction={onAction} />);
    const notify = screen.getByRole("button", { name: "Notify me when it’s ready" });
    await user.click(notify);
    await user.click(notify);
    expect(onAction).toHaveBeenCalledTimes(1);
    answer(false);
    expect(await screen.findByRole("alert")).toHaveTextContent("That didn’t save.");
    expect(notify).toHaveAttribute("aria-pressed", "false");
  });

  it("the guide's button opens the guide's own checkout: one per press, and it says when it can't", async () => {
    const user = userEvent.setup();
    let answer = (_: Response) => {};
    fetchMock.mockImplementation((url) =>
      url === "/api/stripe/guide"
        ? new Promise<Response>((done) => (answer = done))
        : Promise.resolve(new Response("{}"))
    );
    render(<NextStep {...props(payloadOf("Mia"), "next_step")} onAction={vi.fn()} />);
    const buy = screen.getByRole("button", { name: "C14-GUIDE-BTN" });
    await user.click(buy);
    await user.click(buy);
    const checkouts = fetchMock.mock.calls.filter(([url]) => url === "/api/stripe/guide");
    expect(checkouts).toHaveLength(1);
    expect(JSON.parse(String(checkouts[0]![1]!.body))).toMatchObject({
      guide: "body_confidence",
      displayedPriceCents: 399,
      gaClientId: "1.2",
    });
    // The guide's events count the press as this report's.
    const counted = fetchMock.mock.calls.find(([url]) => url === "/api/mira/event");
    expect(JSON.parse(String(counted![1]!.body))).toEqual({
      type: "guide",
      name: "buy_click",
      detail: "libido-report",
    });
    expect(buy).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent("Opening secure checkout…");

    answer(new Response("{}", { status: 503 }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Please try again.");
    expect(buy).toBeEnabled();
  });

  it("in the stories, a card's button does not turn the page", async () => {
    const user = userEvent.setup();
    render(<LibidoReportStories payload={payloadOf("Mia")} />);
    await user.click(screen.getByRole("button", { name: "Go to story 14: Your next step" }));
    expect(screen.getByText("14 of 16")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Notify me when it’s ready" }));
    expect(screen.getByText("14 of 16")).toBeInTheDocument();
  });
});

describe("what the reader asked for stays on", () => {
  const go = (user: ReturnType<typeof userEvent.setup>, story: string) =>
    user.click(screen.getByRole("button", { name: new RegExp(`^Go to story \\d+: ${story}$`) }));
  beforeEach(() =>
    window.history.replaceState(null, "", `/libido-blueprint/report/${"A".repeat(32)}`)
  );
  afterEach(() => window.history.replaceState(null, "", "/"));

  it("when they turn to another story and back", async () => {
    const user = userEvent.setup();
    render(<LibidoReportStories payload={payloadOf("Mia", REMIND_ROWS)} />);
    await go(user, "Your next step");
    await user.click(screen.getByRole("button", { name: "Notify me when it’s ready" }));
    await go(user, "Track your change");
    await user.click(screen.getByRole("radio", { name: "later" }));
    await user.click(screen.getByRole("button", { name: "remind me" }));
    await go(user, "Sources");
    // The board's page: only the company's site adds its cookie settings (company-site.test.tsx).
    expect(screen.queryByRole("button", { name: "Cookie settings" })).not.toBeInTheDocument();
    await go(user, "Track your change");
    expect(screen.getByRole("button", { name: /^set for / })).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    expect(screen.getByRole("radio", { name: "later" })).toBeChecked();
    await go(user, "Your next step");
    const notify = screen.getByRole("button", { name: "Notify me when it’s ready" });
    expect(notify).toHaveAttribute("aria-pressed", "true");

    // Taken back, it stays off too.
    await user.click(notify);
    await go(user, "Track your change");
    await go(user, "Your next step");
    expect(screen.getByRole("button", { name: "Notify me when it’s ready" })).toHaveAttribute(
      "aria-pressed",
      "false"
    );
  });

  it("not when it couldn't be saved", async () => {
    const user = userEvent.setup();
    fetchMock.mockImplementation(async () => new Response("{}", { status: 500 }));
    render(<LibidoReportStories payload={payloadOf("Mia", REMIND_ROWS)} />);
    await go(user, "Your next step");
    await user.click(screen.getByRole("button", { name: "Notify me when it’s ready" }));
    await screen.findByRole("alert");
    await go(user, "Track your change");
    await go(user, "Your next step");
    expect(screen.getByRole("button", { name: "Notify me when it’s ready" })).toHaveAttribute(
      "aria-pressed",
      "false"
    );
  });

  it("on a later visit: every notify me we hold, and the reminder on its own day", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2027-01-10T12:00:00Z"));
    try {
      const user = userEvent.setup();
      const held = (kind: RequestKind, remind_on: string | null = null) => ({
        kind,
        remind_on,
        updated_at: "2026-12-18T20:00:00Z",
      });
      const lena = {
        ...payloadOf("Lena", REMIND_ROWS),
        requests: [held("therapist"), held("stress_guide"), held("retake_reminder", "2027-03-19")],
      };
      render(<NextStep {...props(lena, "next_step")} onAction={vi.fn()} />);
      expect(screen.getByRole("button", { name: "C14-SOON-A-BTN" })).toHaveAttribute(
        "aria-pressed",
        "true"
      );
      expect(screen.getByRole("checkbox", { name: "C14-SOON-B-BTN" })).toBeChecked();
      cleanup();

      const onRemind = vi.fn();
      render(<Track {...props(lena, "track")} onRemind={onRemind} />);
      const remind = screen.getByRole("button", { name: "set for Fri 19 March" });
      expect(screen.getByRole("radio", { name: "later" })).toBeChecked();
      // Off and on again, the day follows the choice from today.
      await user.click(remind);
      expect(onRemind).toHaveBeenLastCalledWith(null);
      expect(remind).toHaveTextContent("remind me");
      await user.click(remind);
      expect(onRemind).toHaveBeenLastCalledWith(new Date("2027-04-11T12:00:00Z"));
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("Track your change (15)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-18T12:00:00Z"));
  });
  afterEach(() => vi.useRealTimers());

  const rows = REMIND_ROWS;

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

    const remind = screen.getByRole("button", { name: "remind me" });
    await user.click(remind);
    expect(remind).toHaveTextContent("set for Fri 15 January");
    expect(remind).toHaveAttribute("aria-pressed", "true");
    expect(onRemind).toHaveBeenLastCalledWith(new Date("2027-01-15T12:00:00Z"));

    // Another option moves the date (13 weeks) and takes the reminder off.
    await user.click(within(group).getByRole("radio", { name: "later" }));
    expect(onRemind).toHaveBeenLastCalledWith(null);
    expect(remind).toHaveTextContent("remind me");
    await user.click(remind);
    expect(remind).toHaveTextContent("set for Fri 19 March");
    await user.click(within(group).getByRole("radio", { name: "much later" }));
    await user.click(remind);
    expect(remind).toHaveTextContent("set for Fri 18 June");
  });

  it("a reminder that couldn't be saved, or taken off, stays as it was and says so", async () => {
    const user = userEvent.setup();
    const onRemind = vi.fn().mockResolvedValueOnce(false);
    render(<Track {...props(payloadOf("Mia", rows), "track")} onRemind={onRemind} />);
    const remind = screen.getByRole("button", { name: "remind me" });
    await user.click(remind);
    expect(await screen.findByRole("alert")).toHaveTextContent("That didn’t save.");
    expect(remind).toHaveTextContent("remind me");
    expect(remind).toHaveAttribute("aria-pressed", "false");

    onRemind.mockResolvedValueOnce(true);
    await user.click(remind);
    expect(remind).toHaveTextContent("set for Fri 15 January");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    // Another time, but the first reminder couldn't be taken off: it still stands, on its own day.
    onRemind.mockResolvedValueOnce(false);
    await user.click(screen.getByRole("radio", { name: "later" }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(remind).toHaveTextContent("set for Fri 15 January");
    expect(screen.getByRole("radio", { name: "soon" })).toBeChecked();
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

  it("names when to get help and leads to the sources, or back to the report's start", async () => {
    const user = userEvent.setup();
    const go = vi.fn();
    render(<Track {...props(payloadOf("Sara", rows), "track", go)} />);
    expect(screen.getByRole("heading", { level: 2, name: "C15-HELP-HEAD" })).toBeInTheDocument();
    expect(screen.getByText("C15-HELP-TEXT")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /C15-SOURCES-HEAD/ }));
    expect(go).toHaveBeenLastCalledWith("sources");
    await user.click(screen.getByRole("button", { name: "Back to your report" }));
    expect(go).toHaveBeenLastCalledWith("cover");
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
