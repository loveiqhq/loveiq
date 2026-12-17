// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Item } from "@features/libido-blueprint/logic/items";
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
  // The consent screen: two ticks, then "I agree" (Survey Spec v1.4, Flow step 1).
  expect(screen.getByText(/Applied Psychometrics processes my answers/)).toBeInTheDocument();
  const agree = screen.getByRole("button", { name: "I agree" });
  expect(agree).toBeDisabled();
  for (const box of screen.getAllByRole("checkbox")) await user.click(box);
  await user.click(agree);
  await screen.findByRole("button", { name: "Next" }, { timeout: 2000 });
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

    expect(fetchMock).toHaveBeenCalledOnce();
    const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
    const sent = JSON.parse(String(init.body));
    expect(sent.answers).toEqual({ "T.G": "woman", "INT.A": 30, "T.S": 0 });
    // When "I agree" was pressed travels with the answers (L14).
    expect(Date.now() - Date.parse(sent.consentAt)).toBeLessThan(60_000);
    expect(await screen.findByText("Your answers didn’t save")).toBeInTheDocument();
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
