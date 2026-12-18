// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { ITEMS as SURVEY, type Item } from "@features/libido-blueprint/logic/items";
import LibidoBlueprintSurvey from "@features/libido-blueprint/ui/LibidoBlueprintSurvey";

vi.mock("@features/analytics/client", () => ({ track: vi.fn() }));

/** The screens in the main survey's design: Previous / Next, the blocked hint, skips, the rings. */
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

async function start(user: ReturnType<typeof userEvent.setup>) {
  render(
    <LibidoBlueprintSurvey
      items={ITEMS}
      intros={{ sesii: "", sdi2: "Think about the past month." }}
    />
  );
  await user.click(screen.getByRole("button", { name: /start/i }));
  // The consent screen: two ticks, then "I agree", and the research line under the ticks
  // (Survey Spec v1.5, Flow step 1).
  expect(
    screen.getByText(/including answers about my sex life and my mood, worry and stress/)
  ).toBeInTheDocument();
  expect(
    screen.getByText(
      "Without anything that identifies you, your answers may also be used for research and published statistics."
    )
  ).toBeInTheDocument();
  const agree = screen.getByRole("button", { name: "I agree" });
  expect(agree).toBeDisabled();
  for (const box of screen.getAllByRole("checkbox")) await user.click(box);
  await user.click(agree);
  await screen.findByRole("button", { name: "Next" }, { timeout: 2000 });
}

// The country list scrolls its highlighted row into view; jsdom draws nothing to scroll.
beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
});

/** The details screen, the survey's last: an email and a country, then Next sends. */
async function fillDetails(user: ReturnType<typeof userEvent.setup>) {
  await user.type(
    screen.getByRole("textbox", { name: "What’s your email? Feel free to use an anonymous one." }),
    "mia@example.com"
  );
  await user.type(
    screen.getByRole("combobox", { name: "Which country do you live in?" }),
    "Germany"
  );
  await user.click(screen.getByRole("option", { name: /Germany/ }));
  await user.click(next());
}

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe("Libido Blueprint screens", () => {
  it("walks Next and Previous, says what is missing, skips the optional and sends at the end", async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error("offline"));
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    await start(user);

    await user.click(next());
    expect(screen.getByText("Answer this question to continue.")).toBeInTheDocument();
    await user.click(screen.getByRole("radio", { name: "Woman" }));
    expect(screen.queryByText("Answer this question to continue.")).not.toBeInTheDocument();
    await user.click(next());

    await user.type(screen.getByRole("textbox", { name: "How old are you?" }), "30");
    await user.click(next());
    await user.click(screen.getByRole("button", { name: "Previous" }));
    expect(screen.getByRole("textbox", { name: "How old are you?" })).toHaveValue("30");
    await user.click(next());

    expect(screen.getByText("Do you have a regular sexual partner?")).toBeInTheDocument();
    await user.click(next());

    expect(screen.getByText("Think about the past month.")).toBeInTheDocument();
    await user.click(next());
    expect(screen.getAllByRole("button", { name: /of 8$/ })).toHaveLength(9);
    await user.click(screen.getByRole("button", { name: "0 of 8" }));
    await user.click(next());

    // The details screen: Next names what is missing under its field, and sends nothing yet.
    await user.click(next());
    expect(screen.getByText("Enter a valid email address.")).toBeInTheDocument();
    expect(screen.getByText("Select your country.")).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
    // The newsletter switch starts off (DET.OPTIN).
    expect(screen.getByRole("switch")).toHaveAttribute("aria-checked", "false");
    await fillDetails(user);

    expect(fetchMock).toHaveBeenCalledOnce();
    const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
    const sent = JSON.parse(String(init.body));
    expect(sent.answers).toEqual({ "T.G": "woman", "INT.A": 30, "T.S": 0 });
    // The details go as their own part, the country as its ISO code; an empty name as none.
    expect(sent.contact).toEqual({
      email: "mia@example.com",
      name: null,
      country: "DE",
      optin: false,
    });
    // When "I agree" was pressed travels with the answers (L14).
    expect(Date.now() - Date.parse(sent.consentAt)).toBeLessThan(60_000);
    expect(await screen.findByText("Your answers didn’t save")).toBeInTheDocument();
  });

  it("opens the report's private link once the answers are saved", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ success: true, reportUrl: "/libido-blueprint/report/abc" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    );
    vi.stubGlobal("fetch", fetchMock);
    const assign = vi.fn();
    const original = window.location;
    Object.defineProperty(window, "location", {
      value: { ...original, assign },
      configurable: true,
    });
    try {
      const user = userEvent.setup();
      render(<LibidoBlueprintSurvey items={[]} intros={{ sesii: "", sdi2: "" }} />);
      await user.click(screen.getByRole("button", { name: /start/i }));
      for (const box of screen.getAllByRole("checkbox")) await user.click(box);
      await user.click(screen.getByRole("button", { name: "I agree" }));
      await screen.findByRole("button", { name: "Next" }, { timeout: 2000 });
      await fillDetails(user);
      await vi.waitFor(() => expect(assign).toHaveBeenCalledWith("/libido-blueprint/report/abc"));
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
    render(<LibidoBlueprintSurvey items={AI_ITEMS} intros={{ sesii: "", sdi2: "" }} />);
    await user.click(screen.getByRole("button", { name: /start/i }));
    for (const box of screen.getAllByRole("checkbox")) await user.click(box);
    await user.click(screen.getByRole("button", { name: "I agree" }));
    const box = await screen.findByRole("textbox", { name: AI_ITEMS[0]!.text }, { timeout: 2000 });
    await user.type(box, "We barely touch.");
    expect(screen.getByText("16/500")).toBeInTheDocument();
    await user.click(next());
    expect(await screen.findByText("You wrote")).toBeInTheDocument();
    expect(screen.getByText("We barely touch.")).toBeInTheDocument();
    expect(screen.getByText("That sounds heavy to carry.")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "If nothing changes, where do you worry this leads?" })
    ).toBeInTheDocument();
    expect(JSON.parse(String((fetchMock.mock.calls[0]?.[1] as RequestInit).body))).toEqual({
      item: "AI.1",
      answer: "We barely touch.",
      hasPartner: false,
    });
    await user.click(screen.getByRole("button", { name: "Skip this question" }));
    expect(screen.getByText("Why we ask this")).toBeInTheDocument();
  });

  it("the closing questions: the partner option, men's words, END.7 naming the change and its skip", async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error("offline"));
    vi.stubGlobal("fetch", fetchMock);
    const items = SURVEY.filter(
      (i) => ["INT.G", "INT.S", "INT.P"].includes(i.id) || i.part === "closing"
    );
    const user = userEvent.setup();
    render(<LibidoBlueprintSurvey items={items} intros={{ sesii: "", sdi2: "" }} />);
    await user.click(screen.getByRole("button", { name: /start/i }));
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
    await user.click(screen.getByRole("radio", { name: "Have more sex drive" }));
    await user.click(next());
    expect(
      screen.getByRole("heading", { name: "How important is it to you to have more sex drive?" })
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "5 of 7" }));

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
    await user.click(screen.getByRole("checkbox", { name: /^A short guide/ }));
    await user.click(screen.getByRole("checkbox", { name: "None of these" }));
    await user.click(next());
    await user.click(screen.getByRole("button", { name: "6 of 7" }));
    await user.click(next());
    // The report map opens right before the details screen (Flow 9b).
    expect(screen.getByText("3 questions left")).toBeInTheDocument();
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
    render(<LibidoBlueprintSurvey items={AI_ITEMS} intros={{ sesii: "", sdi2: "" }} />);
    await user.click(screen.getByRole("button", { name: /start/i }));
    for (const box of screen.getAllByRole("checkbox")) await user.click(box);
    await user.click(screen.getByRole("button", { name: "I agree" }));
    expect(
      await screen.findByRole("region", { name: "Question 1 of 4" }, { timeout: 2000 })
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Skip this question" }));
    expect(screen.getByRole("region", { name: "Question 2 of 3" })).toBeInTheDocument();
  });

  it("ends at the age question for anyone under 18", async () => {
    const user = userEvent.setup();
    await start(user);
    await user.click(screen.getByRole("radio", { name: "Woman" }));
    await user.click(next());
    await user.type(screen.getByRole("textbox", { name: "How old are you?" }), "17");
    await user.click(next());
    expect(screen.getByText("This one is for adults")).toBeInTheDocument();
  });
});
