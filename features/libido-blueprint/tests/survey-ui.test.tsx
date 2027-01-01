// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import posthog from "posthog-js";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { pingFunnelEvent, track } from "@features/analytics/client";
import { DRAFT_KEY } from "@features/libido-blueprint/logic/draft";
import { ITEMS as SURVEY, type Item } from "@features/libido-blueprint/logic/items";
import { PART_STEP } from "@features/libido-blueprint/logic/steps";
import LibidoBlueprintSurvey from "@features/libido-blueprint/ui/LibidoBlueprintSurvey";
import { ResearchSheet, SHEET_AFTER } from "@features/libido-blueprint/ui/LibidoSheets";
import { __resetOverlayHistoryForTests } from "@shared/ui/overlay-history";

vi.mock("@features/analytics/client", () => ({ track: vi.fn(), pingFunnelEvent: vi.fn() }));

/** The question screens: Previous / Next, the blocked hint, skips, the dots. */
const ITEMS: Item[] = [
  {
    id: "T.G",
    part: "intake",
    text: "How do you describe your gender?",
    type: "single",
    options: [
      { value: "woman", label: "woman" },
      { value: "man", label: "man" },
    ],
    required: true,
    shownTo: "everyone",
  },
  {
    id: "INT.A",
    part: "intake",
    text: "How old are you?",
    type: "number",
    required: true,
    shownTo: "everyone",
  },
  {
    id: "T.P",
    part: "intake",
    text: "Do you have a regular sexual partner?",
    type: "single",
    options: [{ value: "yes", label: "yes" }],
    required: false,
    shownTo: "everyone",
  },
  {
    id: "T.S",
    part: "sdi2",
    text: "A stand-in for a licensed item",
    type: "scale",
    scale: { min: 0, max: 8, minLabel: "Low", maxLabel: "High" },
    required: true,
    shownTo: "everyone",
  },
];

/** AI.1, Mira's follow-up to it, and a question after them. */
const AI_ITEMS: Item[] = [
  {
    id: "AI.1",
    part: "ai1",
    text: "What made you take this test now, and how is your desire affecting you?",
    type: "text",
    maxLength: 500,
    format: "Write as much or as little as you like.",
    required: false,
    shownTo: "everyone",
  },
  {
    id: "AI.1.M",
    part: "ai1",
    type: "text",
    maxLength: 500,
    format: "Answer in a few words, or skip.",
    required: false,
    shownTo: "ai1_followup",
  },
  {
    id: "D.1",
    part: "desire",
    text: "Right now, how much does your level of sexual desire bother you?",
    type: "single",
    options: [{ value: 1, label: "Not at all" }],
    required: true,
    shownTo: "everyone",
  },
];

const next = () => screen.getByRole("button", { name: "Next" });
/** What PostHog's recorder and autocapture leave out, or show as stars. */
const PH_HIDDEN = '[class*="ph-no-capture"], [class*="ph-mask"], [class*="ph-sensitive"]';

async function start(user: ReturnType<typeof userEvent.setup>) {
  render(<LibidoBlueprintSurvey items={ITEMS} />);
  await user.click(screen.getByRole("button", { name: /start/i }));
  // Mark's short guide comes first (21 Dec, M5); these runs skip it.
  await user.click(screen.getByRole("button", { name: /skip intro/i }));
  // The consent screen: two ticks, then "I agree". Research is in the privacy policy only, not the
  // spec's line under the ticks (Mark, 23 Dec 2026, M13).
  // The report only, as LoveIQ's own survey does it: that PostHog records the test is said in the cookie
  // banner and the privacy policy, not here (Eman, 27 Dec 2026).
  expect(
    screen.getByText(
      /^I agree that Applied Psychometrics processes my answers, including answers about my sex life and my mood, worry and stress, to create my report\. I can withdraw my consent at any time\.$/
    )
  ).toBeInTheDocument();
  expect(screen.queryByText(/PostHog/)).not.toBeInTheDocument();
  expect(screen.getAllByRole("checkbox")).toHaveLength(2);
  expect(screen.queryByText(/research|statistics/)).not.toBeInTheDocument();
  const agree = screen.getByRole("button", { name: "I agree" });
  expect(agree).toHaveAttribute("aria-disabled", "true");
  for (const box of screen.getAllByRole("checkbox")) await user.click(box);
  await user.click(agree);
  await screen.findByRole("button", { name: "Next" }, { timeout: 2000 });
}

// Lists scroll their highlighted row into view; jsdom draws nothing to scroll.
beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
});

/** The details screen, the survey's last: an email, then Next sends. */
async function fillDetails(user: ReturnType<typeof userEvent.setup>, email = "mia@example.com") {
  await user.type(
    screen.getByRole("textbox", { name: "What’s your email? Feel free to use an anonymous one." }),
    email
  );
  await user.click(next());
}

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  __resetOverlayHistoryForTests();
  // The next run starts on an entry the survey hasn't marked, as a new visit does.
  window.history.pushState(null, "", "/");
});

/** The phone's or the browser's Back (an iPhone's edge swipe too), and Forward. */
const traverse = (by: -1 | 1) =>
  act(async () => {
    window.history.go(by);
    await new Promise((done) => setTimeout(done, 30));
  });
/** How many of the survey's own entries lie under the one on screen. */
const entries = () => (window.history.state?.libidoStep as number | undefined) ?? 0;

describe("Libido Blueprint screens", () => {
  it("the first page says the test describes, never that it screens (DPIA §8.9; Mark, 24 Dec, M16)", () => {
    render(<LibidoBlueprintSurvey items={ITEMS} />);
    expect(
      screen.getByText("This test describes how your desire works. It’s not a diagnosis.")
    ).toBeVisible();
    expect(document.body).not.toHaveTextContent(/screen/i);
  });

  it("walks Next and Previous, says what is missing, skips the optional and sends at the end", async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error("offline"));
    vi.stubGlobal("fetch", fetchMock);
    window.history.pushState(null, "", "/libido-blueprint?utm_source=google&utm_campaign=c1");
    vi.mocked(pingFunnelEvent).mockClear();
    const user = userEvent.setup();
    await start(user);

    await user.click(next());
    expect(screen.getByText("Answer this question to continue.")).toBeInTheDocument();
    await user.click(screen.getByRole("radio", { name: "Woman" }));
    expect(screen.queryByText("Answer this question to continue.")).not.toBeInTheDocument();
    await user.click(next());
    expect(track).toHaveBeenCalledWith("libido_blueprint_answer", undefined, {
      item: "T.G",
      part: "intake",
    });

    await user.type(screen.getByRole("textbox", { name: "How old are you?" }), "30");
    await user.click(next());
    await user.click(screen.getByRole("button", { name: "Previous" }));
    expect(screen.getByRole("textbox", { name: "How old are you?" })).toHaveValue("30");
    await user.click(next());

    expect(screen.getByText("Do you have a regular sexual partner?")).toBeInTheDocument();
    await user.click(next());

    // Straight to the next part's first question: what the questionnaires' instructions say stands,
    // shortened, in the short guide (Survey Spec v1.5, Flow step 0).
    expect(screen.getAllByRole("radio", { name: /of 9/ })).toHaveLength(9);
    expect(vi.mocked(pingFunnelEvent).mock.lastCall![0]).toBe("libido_part_2");
    await user.click(screen.getByRole("radio", { name: "1 of 9, Low" }));
    await user.click(next());

    // The details screen: Next names what is missing under its field, and sends nothing yet.
    await user.click(next());
    expect(screen.getByText("Enter a valid email address.")).toBeInTheDocument();
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
    // The newsletter switch starts off (DET.OPTIN).
    expect(screen.getByRole("switch")).toHaveAttribute("aria-checked", "false");
    // What a yes covers (the DPO, 30 Dec 2026): other words need a new OPTIN_TERMS_VERSION.
    expect(screen.getByRole("switch")).toHaveAccessibleDescription(
      "Insights on desire, intimacy and new tests. We see which emails you open and click, to improve them."
    );
    // The follow-ups come whatever the switch says, so the field that asks for the address says so.
    expect(screen.getByRole("textbox", { name: /your email/ })).toHaveAccessibleDescription(
      "Use an inbox you check. A private one works best. We’ll send your report there, and emails about it, some with offers. Each has a link that stops them. Enter a valid email address."
    );
    await fillDetails(user);

    expect(fetchMock).toHaveBeenCalledOnce();
    const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
    const sent = JSON.parse(String(init.body));
    expect(sent.answers).toEqual({ "T.G": "woman", "INT.A": 30, "T.S": 0 });
    // The details go as their own part; an empty name as none, and no country (19 Dec 2026).
    expect(sent.contact).toEqual({
      email: "mia@example.com",
      name: null,
      optin: false,
    });
    // When "I agree" was pressed travels with the answers (L14).
    // How long ago it was agreed, so that a phone's wrong clock changes nothing.
    expect(sent.consentAgo).toBeGreaterThanOrEqual(0);
    expect(sent.consentAgo).toBeLessThan(60_000);
    // What brought the visit goes along, so AP can say which ad's tests are finished and paid.
    const tags = { utm_source: "google", utm_campaign: "c1" };
    expect(sent.cameFrom).toEqual(tags);
    // Our own count: each part reached, but never About you, which every start opens on.
    expect([...new Set(vi.mocked(pingFunnelEvent).mock.calls.map(([step]) => step))]).toEqual([
      "libido_view",
      "libido_start",
      "libido_part_2",
      "libido_details",
    ]);
    expect(vi.mocked(pingFunnelEvent).mock.calls.every(([, t]) => t!.utm_campaign === "c1")).toBe(
      true
    );
    expect(await screen.findByText("Your answers didn’t save")).toBeInTheDocument();
    // Some questions come only after certain answers, so its number goes to PostHog alone (track's
    // third slot), whatever the event.
    for (const [name, google] of vi.mocked(track).mock.calls)
      expect(Object.keys(google ?? {}), name).not.toEqual(
        expect.arrayContaining([expect.stringMatching(/^(item|part|total)$/)])
      );
  });

  it("counts each part of the real survey every reader gets, once its first screen shows", () => {
    const parts = [...new Set(SURVEY.map((item) => item.part))];
    expect(Object.fromEntries(parts.map((part) => [part, PART_STEP[part]]))).toEqual({
      intake: undefined,
      sesii: "libido_part_1",
      sdi2: "libido_part_2",
      ai1: undefined,
      desire: "libido_part_3",
      body: "libido_part_4",
      lately: "libido_part_5",
      // Only with a partner.
      relationship: undefined,
      ai2: undefined,
      closing: "libido_closing",
    });
  });

  it("opens the report's private link once the answers are saved", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ success: true, reportUrl: "/libido-blueprint/report/abc" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    );
    vi.stubGlobal("fetch", fetchMock);
    const told: unknown[] = [];
    // The real one, as after a yes to cookies: it keeps its visitor on the device. Nothing leaves here.
    posthog.init("phc_test", {
      api_host: "https://posthog.example",
      persistence: "localStorage",
      advanced_disable_flags: true,
      autocapture: false,
      capture_pageview: false,
      disable_session_recording: true,
      before_send: (sent) => {
        told.push([
          sent!.event,
          sent!.properties.distinct_id,
          sent!.properties.alias ?? sent!.$set,
        ]);
        return null;
      },
    });
    // Back from the report leaves it: neither "Working out your results…" nor a question lies behind it.
    const replace = vi.fn(() => void told.push(["left", entries()]));
    const original = window.location;
    Object.defineProperty(window, "location", {
      value: { ...original, replace },
      configurable: true,
    });
    try {
      const user = userEvent.setup();
      render(<LibidoBlueprintSurvey items={[]} />);
      await user.click(screen.getByRole("button", { name: /start/i }));
      await user.click(screen.getByRole("button", { name: /skip intro/i }));
      for (const box of screen.getAllByRole("checkbox")) await user.click(box);
      await user.click(screen.getByRole("button", { name: "I agree" }));
      await screen.findByRole("button", { name: "Next" }, { timeout: 2000 });
      expect(entries()).toBe(3);
      await user.type(screen.getByRole("textbox", { name: /What should we call you/ }), "Mia");
      await fillDetails(user, " Mia@Example.com ");
      await vi.waitFor(() => expect(replace).toHaveBeenCalledWith("/libido-blueprint/report/abc"));
      await new Promise((done) => setTimeout(done, 700));
      expect(replace).toHaveBeenCalledOnce();
      // The person in PostHog, as on LoveIQ's survey. Never the name: "Only used in our emails." And
      // the report as theirs, by the name PostHog gives its reader where the device keeps none.
      expect(told).toEqual([
        ["$identify", "mia@example.com", { email: "mia@example.com" }],
        ["$create_alias", "mia@example.com", "report-abc"],
        ["left", 0],
      ]);
      // Whoever has the report's link may be someone else, so that name never stays on a device.
      const kept = localStorage.getItem("ph_phc_test_posthog");
      expect(kept).toContain("mia@example.com");
      expect(kept).not.toContain("report-abc");
    } finally {
      Object.defineProperty(window, "location", { value: original, configurable: true });
    }
  });

  it("moves on by itself after a pick when Auto-advance is on", async () => {
    const user = userEvent.setup();
    await start(user);
    await user.click(screen.getByRole("button", { name: "Auto-advance" }));
    await user.click(screen.getByRole("radio", { name: "Woman" }));
    expect(await screen.findByRole("textbox", { name: "How old are you?" })).toBeInTheDocument();
  });

  it("an AI question takes free text, counts it, and can be skipped; Mira's follow-up shows what was written", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          followUp: {
            kind: "question",
            text: "That sounds heavy to carry. If nothing changes, where do you worry this leads?",
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    render(<LibidoBlueprintSurvey items={AI_ITEMS} />);
    await user.click(screen.getByRole("button", { name: /start/i }));
    await user.click(screen.getByRole("button", { name: /skip intro/i }));
    for (const box of screen.getAllByRole("checkbox")) await user.click(box);
    await user.click(screen.getByRole("button", { name: "I agree" }));
    const box = await screen.findByRole("textbox", { name: AI_ITEMS[0]!.text }, { timeout: 2000 });
    await user.type(box, "We barely touch.");
    expect(screen.getByText("16 / 500")).toBeInTheDocument();
    // Their own words, typed or shown back, stay out of Clarity's recordings (as in the main survey).
    const hidden = (el: Element) => el.closest('[data-clarity-mask="true"]') !== null;
    expect(hidden(box)).toBe(true);
    await user.click(next());
    expect(await screen.findByText("You wrote")).toBeInTheDocument();
    expect(hidden(screen.getByText("We barely touch."))).toBe(true);
    expect(hidden(screen.getByText("That sounds heavy to carry."))).toBe(true);
    // PostHog hides what is typed by itself, but not where it is shown back. Mira's words it may see.
    expect(screen.getByText("We barely touch.").closest(PH_HIDDEN)).not.toBeNull();
    expect(screen.getByText("That sounds heavy to carry.").closest(PH_HIDDEN)).toBeNull();
    expect(track).toHaveBeenCalledWith("libido_blueprint_follow_up", undefined, {
      item: "AI.1",
      outcome: "question",
    });
    expect(
      screen.getByRole("heading", { name: "If nothing changes, where do you worry this leads?" })
    ).toBeInTheDocument();
    expect(JSON.parse(String((fetchMock.mock.calls[0]?.[1] as RequestInit).body))).toEqual({
      item: "AI.1",
      answer: "We barely touch.",
      hasPartner: false,
    });
    // Her boards draw no answer format line.
    expect(screen.queryByText("Answer in a few words, or skip.")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Skip this question" }));
    expect(screen.getByText("Why we ask this")).toBeInTheDocument();
  });

  it("Clarity stops before the first question, with a mask behind it; PostHog sees it all, as on LoveIQ's survey (DPIA §8.3)", async () => {
    const calls: unknown[] = [];
    vi.stubGlobal("clarity", (call: string) => {
      calls.push([call, screen.queryAllByRole("radio").length]);
      throw new Error("Clarity's script changed");
    });
    const settings = vi.spyOn(posthog, "set_config");
    const user = userEvent.setup();
    const { container } = render(<LibidoBlueprintSurvey items={ITEMS} />);
    await user.click(screen.getByRole("button", { name: /start/i }));
    await user.click(screen.getByRole("button", { name: /skip intro/i }));
    for (const box of screen.getAllByRole("checkbox")) await user.click(box);
    expect(calls).toEqual([]);
    await user.click(screen.getByRole("button", { name: "I agree" }));
    // The heading, the line a screen reader hears, an option and the counter.
    const shown = [
      ...(await screen.findAllByText(/How do you describe your gender\?/, {}, { timeout: 2000 })),
      screen.getByRole("radio", { name: "Woman" }),
      screen.getByRole("progressbar"),
    ];
    expect(shown).toHaveLength(4);
    for (const el of shown) expect(el.closest('[data-clarity-mask="true"]')).not.toBeNull();
    expect(calls).toEqual([["stop", 0]]);
    // Eman, 27 Dec 2026: everything goes to PostHog as LoveIQ's survey does, the questions, the
    // tapped answers, the heatmap and the pointer included.
    expect(container.querySelector(PH_HIDDEN)).toBeNull();
    expect(settings).not.toHaveBeenCalled();
    const heard: string[] = [];
    const hear = (e: Event) => heard.push(e.type);
    const types = ["mousemove", "pointermove", "touchmove", "click"];
    for (const type of types) document.addEventListener(type, hear, true);
    const answer = screen.getByRole("radio", { name: "Woman" });
    for (const type of types) fireEvent(answer, new Event(type, { bubbles: true }));
    for (const type of types) document.removeEventListener(type, hear, true);
    expect(heard).toEqual(types);
    settings.mockRestore();
  });

  it("someone else on the same device is a new visitor in PostHog: no answer goes under the last email", async () => {
    const kept: Record<string, unknown> = { $user_state: "identified", deploy_env: "staging" };
    const calls: unknown[] = [];
    const spies = [
      vi.spyOn(posthog, "get_property").mockImplementation((name) => kept[name]),
      vi.spyOn(posthog, "reset").mockImplementation(() => void calls.push("reset")),
      vi.spyOn(posthog, "register").mockImplementation((given) => void calls.push(given)),
    ];
    const user = userEvent.setup();
    await start(user);
    // `reset` drops the label every event carries, so it comes back.
    expect(calls).toEqual(["reset", { deploy_env: "staging" }]);
    expect(track).toHaveBeenCalledWith("libido_blueprint_start");
    // Nobody finished here before: the visit stays one, from the landing page on.
    cleanup();
    calls.length = 0;
    kept.$user_state = "anonymous";
    await start(user);
    expect(calls).toEqual([]);
    for (const spy of spies) spy.mockRestore();
  });

  it("Mira's support words, for an answer about self-harm or abuse, reach PostHog but not Google or Clarity", async () => {
    const followUp = { kind: "support", text: "You don’t have to carry this alone." };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ followUp })));
    const user = userEvent.setup();
    render(<LibidoBlueprintSurvey items={AI_ITEMS} />);
    await user.click(screen.getByRole("button", { name: /start/i }));
    await user.click(screen.getByRole("button", { name: /skip intro/i }));
    for (const box of screen.getAllByRole("checkbox")) await user.click(box);
    await user.click(screen.getByRole("button", { name: "I agree" }));
    await user.type(await screen.findByRole("textbox", {}, { timeout: 2000 }), "Too much.");
    await user.click(next());
    const note = await screen.findByRole("note");
    expect(note).toHaveTextContent(followUp.text);
    expect(note.closest('[data-clarity-mask="true"]')).not.toBeNull();
    // Eman, 27 Dec 2026: no exception for them in PostHog. Google never gets track's third slot.
    expect(document.querySelector(PH_HIDDEN)).toBeNull();
    expect(track).toHaveBeenCalledWith("libido_blueprint_follow_up", undefined, {
      item: "AI.1",
      outcome: "support",
    });
    // The card, and what a screen reader hears.
    expect(note.closest("section")).toHaveAccessibleName("Mira");
    expect(document.querySelector("[aria-live]")).toHaveTextContent(/^Mira$/);
    await user.click(screen.getByRole("button", { name: "Pause" }));
    expect(track).toHaveBeenCalledWith(
      "libido_blueprint_pause",
      undefined,
      expect.objectContaining({ item: "note" })
    );
  });

  it("the closing questions: the partner option, men's words, END.7 naming the change and its skip", async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error("offline"));
    vi.stubGlobal("fetch", fetchMock);
    const items = SURVEY.filter(
      (i) => ["INT.G", "INT.S", "INT.P"].includes(i.id) || i.part === "closing"
    );
    const user = userEvent.setup();
    render(<LibidoBlueprintSurvey items={items} />);
    await user.click(screen.getByRole("button", { name: /start/i }));
    await user.click(screen.getByRole("button", { name: /skip intro/i }));
    for (const box of screen.getAllByRole("checkbox")) await user.click(box);
    await user.click(screen.getByRole("button", { name: "I agree" }));
    await user.click(await screen.findByRole("radio", { name: "Man" }, { timeout: 2000 }));
    await user.click(next());
    await user.click(screen.getByRole("radio", { name: "No" }));
    await user.click(next());
    await user.click(screen.getByRole("radio", { name: "No" }));
    await user.click(next());

    // END.6, without a partner and as a man (L18).
    // Eight screens: three about you, four closing, the details.
    expect(screen.getByRole("region", { name: "Question 4 of 8" })).toBeInTheDocument();
    expect(
      screen.queryByRole("radio", { name: "Want sex about as much as my partner does" })
    ).not.toBeInTheDocument();
    // The final boards draw the guide line and no answer format line here.
    expect(screen.getByText("Choose the one that matters most to you.")).toBeVisible();
    expect(screen.queryByText("Select one option.")).not.toBeInTheDocument();
    await user.click(screen.getByRole("radio", { name: "Have more sex drive" }));
    await user.click(next());
    expect(
      screen.getByRole("heading", { name: "How important is it to you to have more sex drive?" })
    ).toBeInTheDocument();
    await user.click(screen.getByRole("radio", { name: "5 of 7" }));

    // A new END.6 answer clears END.7, whose question named the old one (L17).
    await user.click(screen.getByRole("button", { name: "Previous" }));
    await user.click(screen.getByRole("radio", { name: "Feel less pressure around sex" }));
    await user.click(next());
    expect(
      screen.getByRole("heading", {
        name: "How important is it to you to feel less pressure around sex?",
      })
    ).toBeInTheDocument();
    await user.click(next());
    expect(screen.getByText("Answer this question to continue.")).toBeInTheDocument();

    // "Nothing, I’m just curious" skips END.7, and the count drops by one.
    await user.click(screen.getByRole("button", { name: "Previous" }));
    await user.click(screen.getByRole("radio", { name: "Nothing, I’m just curious" }));
    expect(screen.getByRole("region", { name: "Question 4 of 7" })).toBeInTheDocument();
    await user.click(next());
    expect(screen.queryByText("Select all that apply.")).not.toBeInTheDocument();
    expect(screen.getByText("Read at your own pace, with steps to improve")).toBeVisible();
    await user.click(screen.getByRole("checkbox", { name: /^A short guide/ }));
    await user.click(screen.getByRole("checkbox", { name: "None of these" }));
    await user.click(next());
    await user.click(screen.getByRole("radio", { name: "6 of 7" }));
    await user.click(next());
    // The report map opens right before the details screen (Flow 9b).
    // On a phone too low for it, its words scroll and "Keep going" stays in sight.
    const words = screen.getByText("3 questions left").closest(".min-h-0")!;
    expect(words).toContainElement(screen.getByText("Track your change"));
    expect(words).not.toContainElement(screen.getByRole("button", { name: /keep going/i }));
    await user.click(screen.getByRole("button", { name: /keep going/i }));
    await fillDetails(user);

    const sent = JSON.parse(String((fetchMock.mock.calls[0]?.[1] as RequestInit).body));
    expect(sent.answers).toEqual({
      "INT.G": "man",
      "INT.S": "no",
      "INT.P": "no",
      "END.6": "nothing",
      "END.1": ["none"],
      "END.3": 6,
    });
  });

  it("counts Mira's follow-up while its AI question is ahead, and drops it after a skip", async () => {
    const user = userEvent.setup();
    render(<LibidoBlueprintSurvey items={AI_ITEMS} />);
    await user.click(screen.getByRole("button", { name: /start/i }));
    await user.click(screen.getByRole("button", { name: /skip intro/i }));
    for (const box of screen.getAllByRole("checkbox")) await user.click(box);
    await user.click(screen.getByRole("button", { name: "I agree" }));
    expect(
      await screen.findByRole("region", { name: "Question 1 of 4" }, { timeout: 2000 })
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Skip this question" }));
    expect(screen.getByRole("region", { name: "Question 2 of 3" })).toBeInTheDocument();
    // Which one is PostHog's alone.
    expect(track).toHaveBeenCalledWith("libido_blueprint_skip", undefined, { item: "AI.1" });
  });

  it("ends at the age question for anyone under 18, who isn't whoever finishes here next", async () => {
    const reset = vi.spyOn(posthog, "reset");
    const user = userEvent.setup();
    await start(user);
    await user.click(screen.getByRole("radio", { name: "Woman" }));
    await user.click(next());
    await user.type(screen.getByRole("textbox", { name: "How old are you?" }), "17");
    expect(reset).not.toHaveBeenCalled();
    await user.click(next());
    expect(screen.getByText("This one is for adults")).toBeInTheDocument();
    expect(reset).toHaveBeenCalledOnce();
    reset.mockRestore();
  });

  it("the research screen says whom its numbers are about: sexually active people (Sanjin, 30 Dec 2026)", () => {
    render(<ResearchSheet open onClose={vi.fn()} />);
    expect(screen.getByRole("dialog")).toHaveTextContent(
      "Among sexually active people, 34% of women and 15% of men went 3 months or more without interest in sex in the past year."
    );
  });
});

/** C7, the body-worry question the State of Desire sheet follows (Flow: after live order 56). */
const C7_ITEMS: Item[] = [
  {
    id: "C7",
    part: "body",
    text: "During sex, how often do you worry about how your body looks?",
    type: "single",
    options: [{ value: 0, label: "Never" }],
    required: true,
    shownTo: "everyone",
  },
];

/** Intro, consent and "I agree", for any items. */
async function agree(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: /^start$/i }));
  await user.click(screen.getByRole("button", { name: /skip intro/i }));
  for (const box of screen.getAllByRole("checkbox")) await user.click(box);
  await user.click(screen.getByRole("button", { name: "I agree" }));
  await screen.findByRole("button", { name: "Next" }, { timeout: 2000 });
}

/** Past a sheet's first moments, when its box and buttons ignore taps (OPEN_GUARD_MS). */
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 450)));

const sentBody = (fetchMock: ReturnType<typeof vi.fn>) =>
  JSON.parse(String((fetchMock.mock.calls[0]?.[1] as RequestInit).body));

describe("Libido Blueprint: the State of Desire sheet", () => {
  it("opens after C7, starts unticked, and a tick goes with the answers", async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error("offline"));
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    render(<LibidoBlueprintSurvey items={C7_ITEMS} />);
    await agree(user);
    expect(screen.queryByText("Did you know?")).not.toBeInTheDocument();
    await user.click(screen.getByRole("radio", { name: "Never" }));
    await user.click(next());

    expect(screen.getByText("Did you know?")).toBeInTheDocument();
    expect(track).toHaveBeenCalledWith("libido_blueprint_sheet", {
      sheet: "desire",
      action: "open",
    });
    const box = screen.getByRole("checkbox", { name: /Email me a\s5€ off code\.$/ });
    expect(box).not.toBeChecked();
    await settle();
    await user.click(box);
    expect(box).toBeChecked();
    await user.click(screen.getByRole("button", { name: "Keep going" }));
    expect(track).toHaveBeenCalledWith("libido_blueprint_sheet", {
      sheet: "desire",
      action: "close",
      via: "keep_going",
      ticked: true,
    });

    await fillDetails(user);
    const sent = sentBody(fetchMock);
    expect(sent.stateOfDesire).toBe(true);
    expect(sent.answers).toEqual({ C7: 0 });
  });

  it("closed without the tick, sends nothing", async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error("offline"));
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    render(<LibidoBlueprintSurvey items={C7_ITEMS} />);
    await agree(user);
    await user.click(screen.getByRole("radio", { name: "Never" }));
    await user.click(next());
    await settle();
    await user.click(screen.getByRole("button", { name: "Keep going" }));
    expect(track).toHaveBeenCalledWith("libido_blueprint_sheet", {
      sheet: "desire",
      action: "close",
      via: "keep_going",
      ticked: false,
    });

    await fillDetails(user);
    expect(sentBody(fetchMock)).not.toHaveProperty("stateOfDesire");
  });
});

describe("Libido Blueprint: Pause and the draft on this device", () => {
  /** A draft as Pause keeps it, its consent given `ageMs` ago. */
  const keep = (draft: Record<string, unknown>, ageMs = 60 * 60 * 1000) => {
    const consentAt = new Date(Date.now() - ageMs).toISOString();
    localStorage.setItem(DRAFT_KEY, JSON.stringify({ consentAt, ...draft }));
  };

  it("Start opens Mark's short guide: three cards, then the consent, counted under the survey's own name (M5)", async () => {
    vi.mocked(track).mockClear();
    const user = userEvent.setup();
    render(<LibidoBlueprintSurvey items={ITEMS} />);
    await user.click(screen.getByRole("button", { name: /start/i }));
    expect(screen.getByText("Three rules to increase your report quality:")).toBeInTheDocument();
    // The survey's own length, as its intro says.
    expect(screen.getByText(/It takes about 10 minutes from start to finish/)).toBeInTheDocument();
    await user.click(screen.getAllByRole("button", { name: /continue/i })[0]!);
    expect(await screen.findByText("Answer from the perspective of today")).toBeInTheDocument();
    // Only the last card's board has a Back; the arrow key (a swipe, the browser's) goes back too.
    const back = { name: "Go to previous slide" };
    expect(screen.queryByRole("button", back)).toBeNull();
    await user.keyboard("{ArrowLeft}");
    expect(await screen.findByText(/^Three rules/)).toBeInTheDocument();
    await user.keyboard("{ArrowRight}");
    expect(await screen.findByText("Answer from the perspective of today")).toBeInTheDocument();
    await user.click(screen.getAllByRole("button", { name: /continue/i })[0]!);
    expect(await screen.findByText("Your Privacy Matters")).toBeInTheDocument();
    expect(screen.getByRole("button", back)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "> Trust Zone" })).toHaveAttribute(
      "href",
      "https://www.loveiq.org/trust-zone"
    );
    await user.click(screen.getAllByRole("button", { name: /continue/i })[0]!);
    expect(await screen.findByRole("button", { name: "I agree" })).toBeInTheDocument();
    // The privacy policy is LoveIQ's, which has the test's own section. The terms are the company's,
    // whose site the test is on. All by their full address.
    expect(screen.getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual([
      "https://www.loveiq.org/privacy-policy",
      "https://appliedpsychometrics.org/terms",
      "https://appliedpsychometrics.org/terms-of-use",
      "https://appliedpsychometrics.org/subscription-terms",
      "https://appliedpsychometrics.org/disclaimer",
    ]);
    // Its own events, never the main survey's funnel.
    for (const n of [1, 2, 3])
      expect(track).toHaveBeenCalledWith(`libido_blueprint_guide_card_${n}`);
  });

  it("counts the visit as the start page opens and the start at I agree, with the link's tags (AP-Analytics)", async () => {
    window.history.pushState(
      null,
      "",
      "/libido-blueprint?utm_source=google&utm_medium=cpc&utm_campaign=42&utm_term=desire"
    );
    const tags = { utm_source: "google", utm_medium: "cpc", utm_campaign: "42" };
    const { unmount } = render(<LibidoBlueprintSurvey items={ITEMS} />);
    expect(vi.mocked(pingFunnelEvent).mock.calls).toEqual([["libido_view", tags]]);
    unmount();
    await start(userEvent.setup());
    expect(vi.mocked(pingFunnelEvent).mock.calls.at(-1)).toEqual(["libido_start", tags]);
    // An ad click that only Google marked names its source, as LoveIQ's own visits do (proxy.ts).
    window.history.pushState(null, "", "/libido-blueprint?gclid=x");
    render(<LibidoBlueprintSurvey items={ITEMS} />);
    expect(vi.mocked(pingFunnelEvent).mock.calls.at(-1)).toEqual([
      "libido_view",
      { utm_source: "google" },
    ]);
  });

  it.each([
    ["https://www.reddit.com/r/sex/comments/1?q=words", "reddit.com"],
    ["https://www.loveiq.org/", "loveiq.org"],
    // The company's own pages, and no referrer at all.
    [`${window.location.origin}/libido-test`, undefined],
    ["", undefined],
  ])("an untagged visit from %s counts for %s", (referrer, source) => {
    window.history.pushState(null, "", "/libido-blueprint");
    vi.spyOn(document, "referrer", "get").mockReturnValue(referrer);
    render(<LibidoBlueprintSurvey items={ITEMS} />);
    expect(vi.mocked(pingFunnelEvent).mock.calls.at(-1)![1]!.utm_source).toBe(source);
  });

  it("I agree waits for both ticks, and says so when pressed without them", async () => {
    const user = userEvent.setup();
    render(<LibidoBlueprintSurvey items={ITEMS} />);
    await user.click(screen.getByRole("button", { name: /start/i }));
    await user.click(screen.getByRole("button", { name: /skip intro/i }));
    const agree = screen.getByRole("button", { name: "I agree" });
    const [adult, data] = screen.getAllByRole("checkbox");
    // At rest the page is the board's: nothing under the buttons but the terms.
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
    await user.click(adult!);
    await user.click(agree);
    expect(screen.getByRole("status")).toHaveTextContent("Tick both boxes above to continue.");
    expect(data).not.toBeChecked();
    // Enter in a tick is "I agree", as in any form.
    await user.click(data!);
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
    await user.keyboard("{Enter}");
    expect(await screen.findByRole("radio", { name: "Woman" })).toBeInTheDocument();
  });

  it("Skip intro goes straight to the consent, and says from which card", async () => {
    vi.mocked(track).mockClear();
    const user = userEvent.setup();
    render(<LibidoBlueprintSurvey items={ITEMS} />);
    await user.click(screen.getByRole("button", { name: /start/i }));
    // The site's skip link (app/layout.tsx) lands on the guide and on the consent too.
    expect(screen.getByRole("main")).toHaveAttribute("id", "main-content");
    await user.click(screen.getByRole("button", { name: /skip intro/i }));
    expect(screen.getByRole("button", { name: "I agree" })).toBeInTheDocument();
    expect(screen.getByRole("main")).toHaveAttribute("id", "main-content");
    expect(track).toHaveBeenCalledWith("libido_blueprint_guide_skip", { card: 1 });
  });

  it("Pause keeps the answers, the screen and the consent time, follows each move, and under 18 drops it", async () => {
    const user = userEvent.setup();
    await start(user);
    await user.click(screen.getByRole("radio", { name: "Woman" }));
    await user.click(next());
    await user.type(screen.getByRole("textbox", { name: "How old are you?" }), "30");
    // Nothing stays on the device until Pause is pressed.
    expect(localStorage.getItem(DRAFT_KEY)).toBeNull();

    await user.click(screen.getByRole("button", { name: "Pause" }));
    expect(screen.getByRole("heading", { name: "Paused" })).toBeInTheDocument();
    // The pause stays in the question's frame: Pause itself becomes Resume, and Next waits.
    const resume = screen.getAllByRole("button", { name: "Resume" });
    expect(resume).toHaveLength(2);
    expect(resume[1]).toHaveFocus();
    expect(next()).toBeDisabled();
    expect(track).toHaveBeenCalledWith("libido_blueprint_pause", undefined, {
      item: "INT.A",
      done: 1,
      total: 5,
    });
    const kept = JSON.parse(localStorage.getItem(DRAFT_KEY)!);
    // Nothing else: no details, no Mira's words, no tracking ids.
    expect(Object.keys(kept).sort()).toEqual(["answers", "at", "consentAt"]);
    expect(kept).toMatchObject({ answers: { "T.G": "woman", "INT.A": 30 }, at: "INT.A" });
    expect(Date.now() - Date.parse(kept.consentAt)).toBeLessThan(60_000);

    await user.click(resume[0]!);
    expect(screen.getByRole("textbox", { name: "How old are you?" })).toHaveValue("30");
    await user.click(next());
    expect(JSON.parse(localStorage.getItem(DRAFT_KEY)!).at).toBe("T.P");

    // Under 18 keeps nothing (L1), on the device either.
    await user.click(screen.getByRole("button", { name: "Previous" }));
    const age = screen.getByRole("textbox", { name: "How old are you?" });
    await user.clear(age);
    await user.type(age, "17");
    await user.click(next());
    expect(screen.getByText("This one is for adults")).toBeInTheDocument();
    expect(localStorage.getItem(DRAFT_KEY)).toBeNull();
  });

  it("coming back offers Continue, which asks for consent again, then restores the screen and the answers", async () => {
    keep({ answers: { "T.G": "woman", "INT.A": 30 }, at: "T.P" });
    const user = userEvent.setup();
    render(<LibidoBlueprintSurvey items={ITEMS} />);
    expect(await screen.findByText("Your answers so far are kept on this device.")).toBeVisible();
    // On a shared device the next person may not be the one who paused.
    expect(screen.getByText("Not yours? Start over removes them.")).toBeVisible();
    expect(screen.queryByRole("button", { name: /^start$/i })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Continue" }));
    // Whoever continues gives their own consent: the draft's isn't reused.
    for (const box of screen.getAllByRole("checkbox")) await user.click(box);
    await user.click(screen.getByRole("button", { name: "I agree" }));
    expect(await screen.findByText("Do you have a regular sexual partner?")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Question 3 of 5" })).toBeInTheDocument();
    expect(track).toHaveBeenCalledWith(
      "libido_blueprint_resume",
      { via: "draft" },
      { item: "T.P" }
    );
    await user.click(screen.getByRole("button", { name: "Previous" }));
    expect(screen.getByRole("textbox", { name: "How old are you?" })).toHaveValue("30");
  });

  it("counts the part a draft comes back to only once its reader has agreed again", async () => {
    keep({ answers: { "T.G": "woman", "INT.A": 30 }, at: "T.S" });
    vi.mocked(pingFunnelEvent).mockClear();
    const user = userEvent.setup();
    render(<LibidoBlueprintSurvey items={ITEMS} />);
    await user.click(await screen.findByRole("button", { name: "Continue" }));
    for (const box of screen.getAllByRole("checkbox")) await user.click(box);
    const counted = () => vi.mocked(pingFunnelEvent).mock.calls.map(([step]) => step);
    expect(counted()).toEqual(["libido_view"]);
    await user.click(screen.getByRole("button", { name: "I agree" }));
    expect(await screen.findByText("A stand-in for a licensed item")).toBeInTheDocument();
    // Not a start again: it was counted when the survey was begun.
    expect(counted()).toEqual(["libido_view", "libido_part_2"]);
  });

  it("Start over drops the draft and begins a new run at the short guide", async () => {
    keep({ answers: { "T.G": "woman" }, at: "INT.A" });
    const reset = vi.spyOn(posthog, "reset");
    const user = userEvent.setup();
    render(<LibidoBlueprintSurvey items={ITEMS} />);
    await user.click(await screen.findByRole("button", { name: "Start over" }));
    expect(localStorage.getItem(DRAFT_KEY)).toBeNull();
    // "Not yours?": the answers left here never go under the email of whoever finishes next.
    expect(reset).toHaveBeenCalledOnce();
    reset.mockRestore();
    expect(screen.getByText("Three rules to increase your report quality:")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /skip intro/i }));
    expect(screen.getByRole("button", { name: "I agree" })).toBeInTheDocument();
    for (const box of screen.getAllByRole("checkbox")) await user.click(box);
    await user.click(screen.getByRole("button", { name: "I agree" }));
    // A new run: the first question, unanswered.
    expect(await screen.findByRole("radio", { name: "Woman" })).not.toBeChecked();
  });

  it("drops a draft once its consent is 7 days old, as the submit would refuse it", async () => {
    keep({ answers: { "T.G": "woman" }, at: "INT.A" }, 7 * 24 * 60 * 60 * 1000);
    render(<LibidoBlueprintSurvey items={ITEMS} />);
    await vi.waitFor(() => expect(localStorage.getItem(DRAFT_KEY)).toBeNull());
    expect(screen.getByRole("button", { name: /^start$/i })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Continue" })).not.toBeInTheDocument();
    cleanup();

    // Six days on, it is still offered.
    keep({ answers: { "T.G": "woman" }, at: "INT.A" }, 6 * 24 * 60 * 60 * 1000);
    render(<LibidoBlueprintSurvey items={ITEMS} />);
    expect(await screen.findByRole("button", { name: "Continue" })).toBeInTheDocument();
  });

  it("a submit with a picked-up draft sends the new consent time, never the draft's or its tick, then clears it", async () => {
    // A tick kept by an older page: whoever continues didn't give it.
    keep({ answers: {}, at: "details", stateOfDesire: true });
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ success: true, reportUrl: "/libido-blueprint/report/abc" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    );
    vi.stubGlobal("fetch", fetchMock);
    const replace = vi.fn();
    const original = window.location;
    Object.defineProperty(window, "location", {
      value: { ...original, replace },
      configurable: true,
    });
    try {
      const user = userEvent.setup();
      render(<LibidoBlueprintSurvey items={[]} />);
      await user.click(await screen.findByRole("button", { name: "Continue" }));
      for (const box of screen.getAllByRole("checkbox")) await user.click(box);
      await user.click(screen.getByRole("button", { name: "I agree" }));
      await screen.findByRole("textbox", {
        name: "What’s your email? Feel free to use an anonymous one.",
      });
      await fillDetails(user);
      await vi.waitFor(() => expect(replace).toHaveBeenCalledWith("/libido-blueprint/report/abc"));
      const sent = sentBody(fetchMock);
      expect(sent.consentAgo).toBeLessThan(60_000);
      expect(sent).not.toHaveProperty("stateOfDesire");
      expect(localStorage.getItem(DRAFT_KEY)).toBeNull();
    } finally {
      Object.defineProperty(window, "location", { value: original, configurable: true });
    }
  });
});

describe("Libido Blueprint: LoveIQ's reviews after About you (Mark, 21 Dec, M4)", () => {
  afterEach(() => vi.unstubAllEnvs());
  // The real About you questions that end it for a single person, then any question.
  const REVIEW_ITEMS: Item[] = [
    SURVEY.find((i) => i.id === "INT.S")!,
    SURVEY.find((i) => i.id === "INT.P")!,
    ITEMS[3]!,
  ];
  const run = async (user: ReturnType<typeof userEvent.setup>) => {
    render(<LibidoBlueprintSurvey items={REVIEW_ITEMS} />);
    await user.click(screen.getByRole("button", { name: /start/i }));
    await user.click(screen.getByRole("button", { name: /skip intro/i }));
    for (const box of screen.getAllByRole("checkbox")) await user.click(box);
    await user.click(screen.getByRole("button", { name: "I agree" }));
    // Not in a relationship, then no regular partner: the last About you question for them.
    await user.click(await screen.findByRole("radio", { name: /^no$/i }));
    await user.click(screen.getByRole("button", { name: /^next/i }));
    await user.click(await screen.findByRole("radio", { name: /^no$/i }));
    await user.click(screen.getByRole("button", { name: /^next/i }));
  };

  it("opens LoveIQ's TrustScore and review once the About you questions are done", async () => {
    vi.stubEnv("NEXT_PUBLIC_TRUSTPILOT_ENABLED", "true");
    vi.stubEnv("NEXT_PUBLIC_TRUSTPILOT_SCORE", "4.4");
    vi.stubEnv("NEXT_PUBLIC_TRUSTPILOT_REVIEW_COUNT", "12");
    const user = userEvent.setup();
    await run(user);
    expect(
      await screen.findByText(/Very interesting report, and personalised/)
    ).toBeInTheDocument();
    // Trustpilot's own logo, as the board has it, never its name typed beside a star.
    expect(screen.getByRole("img", { name: "Trustpilot" })).toHaveAttribute(
      "src",
      "/libido-blueprint/trustpilot.webp"
    );
    expect(screen.queryByText("Trustpilot")).not.toBeInTheDocument();
    expect(track).toHaveBeenCalledWith("libido_blueprint_sheet", {
      sheet: "review",
      action: "open",
    });
  });

  it("shows nothing while LoveIQ's Trustpilot switch is off, as the main survey does", async () => {
    const user = userEvent.setup();
    await run(user);
    expect(screen.queryByText(/Very interesting report/)).not.toBeInTheDocument();
  });
});

describe("Back goes one screen back, never out of the survey and its answers (real phones, 25 Dec 2026)", () => {
  const age = () => screen.getByRole("textbox", { name: "How old are you?" });

  it("to the question before, its answer kept, and past the first one to the start page", async () => {
    const user = userEvent.setup();
    await start(user);
    await user.click(screen.getByRole("radio", { name: "Woman" }));
    await user.click(next());
    await user.type(age(), "30");
    await user.click(next());
    expect(screen.getByText("Do you have a regular sexual partner?")).toBeInTheDocument();
    // Previous takes its entry off, so Back after it goes on to the question before that.
    await user.click(screen.getByRole("button", { name: "Previous" }));
    expect(await screen.findByDisplayValue("30")).toBe(age());
    await traverse(-1);
    expect(screen.getByRole("radio", { name: "Woman" })).toBeChecked();
    // Forward would pass over what Next checks: it changes nothing.
    await traverse(1);
    expect(screen.getByRole("radio", { name: "Woman" })).toBeChecked();
    await traverse(-1);
    expect(screen.getByRole("button", { name: "I agree" })).toHaveAttribute(
      "aria-disabled",
      "true"
    );
    await traverse(-1);
    expect(screen.getByText("Three rules to increase your report quality:")).toBeInTheDocument();
    await traverse(-1);
    expect(screen.getByRole("button", { name: /^start$/i })).toBeInTheDocument();
    // None of ours left under the start page: the next Back leaves, as anywhere.
    expect(entries()).toBe(0);
  });

  it("closes a short screen as Esc does, the State of Desire tick kept, and stays on the question", async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error("offline"));
    vi.stubGlobal("fetch", fetchMock);
    const items = [SURVEY.find((i) => SHEET_AFTER[i.id] === "desire")!, ITEMS[2]!];
    const user = userEvent.setup();
    render(<LibidoBlueprintSurvey items={items} />);
    await user.click(screen.getByRole("button", { name: /start/i }));
    await user.click(screen.getByRole("button", { name: /skip intro/i }));
    for (const box of screen.getAllByRole("checkbox")) await user.click(box);
    await user.click(screen.getByRole("button", { name: "I agree" }));
    await user.click((await screen.findAllByRole("radio"))[0]!);
    await user.click(next());
    const sheet = await screen.findByRole("dialog");
    // The sheet ignores taps while it rises.
    await new Promise((done) => setTimeout(done, 700));
    await user.click(within(sheet).getByRole("checkbox"));
    await traverse(-1);
    // It goes in two steps of 220 ms; a busy machine once needed more than waitFor's own second.
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument(), 5_000);
    expect(screen.getByText("Do you have a regular sexual partner?")).toBeInTheDocument();
    await user.click(next());
    await fillDetails(user);
    expect(sentBody(fetchMock).stateOfDesire).toBe(true);
  });

  it("Previous, then a quick Next: the reader stays where Next took them", async () => {
    const user = userEvent.setup();
    await start(user);
    await user.click(screen.getByRole("radio", { name: "Woman" }));
    await user.click(next());
    expect(await screen.findByRole("textbox")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Previous" }));
    expect(await screen.findByRole("radio", { name: "Woman" })).toBeChecked();
    await user.click(next());
    // Longer than the wait after which Previous moves without the browser.
    await new Promise((done) => setTimeout(done, 700));
    expect(screen.getByRole("textbox")).toBeInTheDocument();
  });

  it("after a reload mid-run, the start page has none of the old entries under it", async () => {
    const user = userEvent.setup();
    await start(user);
    expect(entries()).toBe(3);
    cleanup();
    render(<LibidoBlueprintSurvey items={ITEMS} />);
    await vi.waitFor(() => expect(entries()).toBe(0));
    expect(screen.getByRole("button", { name: /^start$/i })).toBeInTheDocument();
  });

  it("through the guide's cards and the consent page, and from the pause to the question", async () => {
    const user = userEvent.setup();
    render(<LibidoBlueprintSurvey items={ITEMS} />);
    await user.click(screen.getByRole("button", { name: /start/i }));
    const card = () => document.querySelector("main")!.textContent;
    const first = card();
    await user.click(screen.getAllByRole("button", { name: "Continue to next slide" })[0]!);
    await vi.waitFor(() => expect(card()).not.toBe(first));
    await traverse(-1);
    expect(card()).toBe(first);
    await user.click(screen.getByRole("button", { name: /skip intro/i }));
    await traverse(-1);
    expect(card()).toBe(first);
    await user.click(screen.getByRole("button", { name: /skip intro/i }));
    for (const box of screen.getAllByRole("checkbox")) await user.click(box);
    await user.click(screen.getByRole("button", { name: "I agree" }));
    await user.click(await screen.findByRole("button", { name: "Pause" }));
    expect(screen.getByRole("heading", { name: "Paused" })).toBeInTheDocument();
    await traverse(-1);
    expect(screen.getByRole("radio", { name: "Woman" })).toBeInTheDocument();
  });

  it("from answers that didn’t save to the details, still filled in", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
    const user = userEvent.setup();
    render(<LibidoBlueprintSurvey items={[]} />);
    await user.click(screen.getByRole("button", { name: /start/i }));
    await user.click(screen.getByRole("button", { name: /skip intro/i }));
    for (const box of screen.getAllByRole("checkbox")) await user.click(box);
    await user.click(screen.getByRole("button", { name: "I agree" }));
    await screen.findByRole("button", { name: "Next" });
    await fillDetails(user);
    expect(await screen.findByText("Your answers didn’t save")).toBeInTheDocument();
    expect(screen.getByText(/They’re still here/)).toBeInTheDocument();
    await traverse(-1);
    expect(screen.getByDisplayValue("mia@example.com")).toBeInTheDocument();
  });

  it("the site’s skip link leaves no entry behind: Next.js reloads the page when Back meets one", async () => {
    const user = userEvent.setup();
    await start(user);
    await user.click(screen.getByRole("radio", { name: "Woman" }));
    await user.click(next());
    const at = entries();
    await act(async () => {
      window.location.hash = "main-content";
      await new Promise((done) => setTimeout(done, 60));
    });
    expect(window.location.hash).toBe("");
    expect(entries()).toBe(at);
    await user.click(screen.getByRole("button", { name: "Previous" }));
    expect(await screen.findByRole("radio", { name: "Woman" })).toBeChecked();
  });
});

describe("what the reader does while Mira reads ends the wait (code review, 25 Dec 2026)", () => {
  const ai1 = () => screen.findByRole("textbox", { name: AI_ITEMS[0]!.text });
  /** AI.1 written and on its way to Mira; the call returned is her question arriving. */
  async function reading(user: ReturnType<typeof userEvent.setup>) {
    let answer = (_: Response) => {};
    const asked = vi.fn(() => new Promise<Response>((done) => (answer = done)));
    vi.stubGlobal("fetch", asked);
    render(<LibidoBlueprintSurvey items={[ITEMS[0]!, ...AI_ITEMS]} />);
    await agree(user);
    await user.click(screen.getByRole("radio", { name: "Woman" }));
    await user.click(next());
    await user.type(await ai1(), "We rush.");
    await user.click(next());
    expect(screen.getByText("Mira is reading your answer…")).toBeInTheDocument();
    const late = () =>
      act(async () =>
        answer(
          Response.json({ followUp: { kind: "question", text: "I see. What gets in the way?" } })
        )
      );
    return { asked, late };
  }
  const noQuestion = () => expect(screen.queryByText("You wrote")).not.toBeInTheDocument();

  it("Skip keeps nothing of what was typed, however late her question comes", async () => {
    const user = userEvent.setup();
    const { late } = await reading(user);
    await user.click(screen.getByRole("button", { name: "Skip this question" }));
    expect(await screen.findByRole("heading", { name: AI_ITEMS[2]!.text })).toBeVisible();
    await late();
    noQuestion();
    expect(screen.getByRole("heading", { name: AI_ITEMS[2]!.text })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Previous" }));
    expect(await ai1()).toHaveValue("");
  });

  it("an edit stays as typed, and Next asks her about it", async () => {
    const user = userEvent.setup();
    const { asked, late } = await reading(user);
    await user.type(await ai1(), " Always.");
    expect(screen.queryByText("Mira is reading your answer…")).not.toBeInTheDocument();
    await late();
    noQuestion();
    expect(await ai1()).toHaveValue("We rush. Always.");
    await user.click(next());
    expect(asked).toHaveBeenCalledTimes(2);
    await late();
    expect(await screen.findByRole("heading", { name: "What gets in the way?" })).toBeVisible();
    expect(screen.getByText("We rush. Always.")).toBeInTheDocument();
  });

  it("Back and Previous go to the question before, and Pause stays paused", async () => {
    const user = userEvent.setup();
    const { late } = await reading(user);
    await traverse(-1);
    await late();
    expect(screen.getByRole("radio", { name: "Woman" })).toBeChecked();
    await user.click(next());
    expect(await ai1()).toHaveValue("We rush.");
    await user.click(next());
    await user.click(screen.getByRole("button", { name: "Previous" }));
    expect(await screen.findByRole("radio", { name: "Woman" })).toBeChecked();
    await late();
    expect(screen.getByRole("radio", { name: "Woman" })).toBeChecked();

    await user.click(next());
    await user.click(next());
    await user.click(screen.getByRole("button", { name: "Pause" }));
    await late();
    expect(screen.getByRole("heading", { name: "Paused" })).toBeInTheDocument();
    await user.click(screen.getAllByRole("button", { name: "Resume" })[0]!);
    expect(await ai1()).toHaveValue("We rush.");
  });
});

describe("the start page begins a new run (code review, 25 Dec 2026)", () => {
  it("with nothing left of the last one: who starts next may be someone else", async () => {
    const user = userEvent.setup();
    await start(user);
    await user.click(screen.getByRole("radio", { name: "Woman" }));
    await traverse(-1);
    await user.click(screen.getByRole("button", { name: "Return to site" }));
    expect(await screen.findByRole("button", { name: /^start$/i })).toBeInTheDocument();
    await vi.waitFor(() => expect(entries()).toBe(0));
    await agree(user);
    expect(screen.getByRole("radio", { name: "Woman" })).not.toBeChecked();
    expect(entries()).toBe(3);
  });

  it("offers what Pause kept", async () => {
    const user = userEvent.setup();
    await start(user);
    await user.click(screen.getByRole("radio", { name: "Woman" }));
    await user.click(screen.getByRole("button", { name: "Pause" }));
    await user.click(screen.getAllByRole("button", { name: "Resume" })[0]!);
    await screen.findByRole("radio", { name: "Woman" });
    await traverse(-1);
    await user.click(screen.getByRole("button", { name: "Return to site" }));
    expect(await screen.findByRole("button", { name: "Continue" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Start over" })).toBeInTheDocument();
  });
});

describe("the strips behind a phone browser’s bars (a real iPhone, 25 Dec 2026)", () => {
  it("take the page’s own colour: the dark guide’s, then white with the questions", async () => {
    // Safari 26 and later reads the body’s colour, older ones the theme colour.
    const strips = () => [
      document.body.style.backgroundColor,
      document.querySelector('meta[name="theme-color"]')?.getAttribute("content"),
    ];
    const user = userEvent.setup();
    render(<LibidoBlueprintSurvey items={ITEMS} />);
    expect(strips()).toEqual(["rgb(255, 255, 255)", "#ffffff"]);
    await user.click(screen.getByRole("button", { name: /start/i }));
    expect(strips()).toEqual(["rgb(102, 57, 95)", "#66395f"]);
    await user.click(screen.getByRole("button", { name: /skip intro/i }));
    expect(strips()).toEqual(["rgb(169, 130, 159)", "#a9829f"]);
    for (const box of screen.getAllByRole("checkbox")) await user.click(box);
    await user.click(screen.getByRole("button", { name: "I agree" }));
    expect(strips()).toEqual(["rgb(255, 255, 255)", "#ffffff"]);
    expect(document.querySelectorAll('meta[name="theme-color"]')).toHaveLength(1);
    cleanup();
    expect(strips()).toEqual(["", undefined]);
  });
});

describe("a survey the server refuses", () => {
  /** The details filled in and sent, with this answer. */
  async function refusedWith(error: string) {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ error }, { status: 400 })));
    const user = userEvent.setup();
    render(<LibidoBlueprintSurvey items={[]} />);
    await agree(user);
    await fillDetails(user);
  }

  it("for its email goes back to the details and says so", async () => {
    await refusedWith("Invalid email");
    expect(await screen.findByText(/That email address didn’t go through/)).toBeInTheDocument();
    expect(screen.getByDisplayValue("mia@example.com")).toBeInTheDocument();
  });

  it("for anything else never blames the email", async () => {
    await refusedWith("Invalid input");
    expect(await screen.findByText("Your answers didn’t save")).toBeInTheDocument();
    expect(screen.queryByText(/email address didn’t go through/)).not.toBeInTheDocument();
  });
});

describe("answers nobody has sent or kept yet", () => {
  /** What the browser would do as the page closes or loads again: ask first, or just go. */
  const asksFirst = () => {
    const leaving = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(leaving);
    return leaving.defaultPrevented;
  };

  it("leaving asks first, and a phone’s pull to refresh is off, until Pause keeps them", async () => {
    const user = userEvent.setup();
    await start(user);
    expect(asksFirst()).toBe(false);
    await user.click(screen.getByRole("radio", { name: "Woman" }));
    expect(asksFirst()).toBe(true);
    expect(document.documentElement.style.overscrollBehaviorY).toBe("none");
    await user.click(screen.getByRole("button", { name: "Pause" }));
    expect(asksFirst()).toBe(false);
    expect(document.documentElement.style.overscrollBehaviorY).toBe("");
  });

  it("asks while they didn’t save, never on the way to the report", async () => {
    // An answer without the report's address (a proxy's page, say) counts as not saved.
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ ok: true })));
    const user = userEvent.setup();
    await start(user);
    await user.click(screen.getByRole("radio", { name: "Woman" }));
    await user.click(next());
    await user.type(screen.getByRole("textbox", { name: "How old are you?" }), "30");
    for (let i = 0; i < 2; i++) await user.click(next());
    await user.click(screen.getByRole("radio", { name: "1 of 9, Low" }));
    await user.click(next());
    await fillDetails(user);
    expect(await screen.findByText("Your answers didn’t save")).toBeInTheDocument();
    expect(asksFirst()).toBe(true);
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise(() => {}))
    );
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(screen.getByText("Working out your results…")).toBeInTheDocument();
    expect(asksFirst()).toBe(false);
  });
});

describe("a phone on its side, or a question longer than the screen (25 Dec 2026)", () => {
  it("every screen opens at its top, and an answer leaves the page where it is", async () => {
    // Chrome's own answers with a promise since 2026: handed to React as an effect's clean-up, it broke
    // the page on the first move (a real phone, 25 Dec).
    const scrollTo = vi
      .spyOn(window, "scrollTo")
      .mockImplementation(() => Promise.resolve() as unknown as void);
    const user = userEvent.setup();
    await start(user);
    scrollTo.mockClear();
    await user.click(screen.getByRole("radio", { name: "Woman" }));
    expect(scrollTo).not.toHaveBeenCalled();
    await user.click(next());
    expect(scrollTo).toHaveBeenLastCalledWith({ top: 0, behavior: "instant" });
    scrollTo.mockClear();
    await user.click(screen.getByRole("button", { name: "Previous" }));
    await screen.findByRole("radio", { name: "Woman" });
    expect(scrollTo).toHaveBeenLastCalledWith({ top: 0, behavior: "instant" });
    scrollTo.mockRestore();
  });

  it("the browser doesn't put an old position back as a sheet closes or on Back", () => {
    window.history.scrollRestoration = "auto";
    const { unmount } = render(<LibidoBlueprintSurvey items={[]} />);
    expect(window.history.scrollRestoration).toBe("manual");
    unmount();
    expect(window.history.scrollRestoration).toBe("auto");
  });
});

describe("the details screen on a phone's keyboard", () => {
  it("Go on the email sends, as Next does, and Next on the name moves to the email", async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error("offline"));
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    render(<LibidoBlueprintSurvey items={[]} />);
    await user.click(screen.getByRole("button", { name: /start/i }));
    await user.click(screen.getByRole("button", { name: /skip intro/i }));
    for (const box of screen.getAllByRole("checkbox")) await user.click(box);
    await user.click(screen.getByRole("button", { name: "I agree" }));
    await user.type(await screen.findByRole("textbox", { name: /call you/ }), "Mia{Enter}");
    const email = screen.getByRole("textbox", { name: /your email/ });
    expect(email).toHaveFocus();
    await user.type(email, "mia{Enter}");
    expect(screen.getByText("Enter a valid email address.")).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
    await user.type(email, "@example.com{Enter}");
    expect(fetchMock).toHaveBeenCalledOnce();
  });
});
