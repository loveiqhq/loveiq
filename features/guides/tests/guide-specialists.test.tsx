// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@features/guides/ui/track", () => ({ trackGuide: vi.fn() }));

import { SPECIALISTS } from "@features/guides/content/body-confidence";
import {
  MATCH_QUESTIONS,
  SPECIALIST_EXAMPLES,
} from "@features/guides/content/body-confidence-lists";
import { SpecialistMatch } from "@features/guides/ui/SpecialistMatch";
import { Specialists } from "@features/guides/ui/Specialists";
import { trackGuide } from "@features/guides/ui/track";

/**
 * "Find a qualified specialist" (#experts): three example specialists and the lead survey
 * (Mark's board "MVP v2"). The survey stores and sends nothing; its events carry ids only.
 */

const tracked = () => vi.mocked(trackGuide).mock.calls;
const match = () => render(<SpecialistMatch copy={SPECIALISTS} questions={MATCH_QUESTIONS} />);
const option = (name: string) => screen.getByRole("button", { name });
const question = (k: number) => MATCH_QUESTIONS[k]!.label;

/** Answers the first questions: as soon as possible, feeling watched, just me. */
function toMeet() {
  fireEvent.click(option("As soon as possible"));
  fireEvent.click(option("Feeling watched or self-conscious during sex"));
  fireEvent.click(option("Just me"));
}

let observed: Array<{ cb: IntersectionObserverCallback; el: Element }> = [];
beforeEach(() => {
  observed = [];
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(private cb: IntersectionObserverCallback) {}
      observe(el: Element) {
        observed.push({ cb: this.cb, el });
      }
      disconnect() {}
      unobserve() {}
    }
  );
});
afterEach(() => {
  cleanup();
  vi.mocked(trackGuide).mockClear();
  vi.unstubAllGlobals();
});

describe("the specialists section", () => {
  it("shows three example specialists beside the survey", () => {
    render(
      <Specialists copy={SPECIALISTS} examples={SPECIALIST_EXAMPLES} questions={MATCH_QUESTIONS} />
    );
    const section = document.querySelector("section#experts") as HTMLElement;
    expect(within(section).getByRole("heading", { level: 2 })).toHaveTextContent(
      "Find a qualified specialist, wherever you are"
    );
    const cards = within(section).getAllByRole("article");
    expect(cards).toHaveLength(3);
    SPECIALIST_EXAMPLES.forEach((e, k) => {
      expect(cards[k]).toHaveTextContent(e.name);
      expect(cards[k]).toHaveTextContent(e.city);
      expect(cards[k]).toHaveTextContent(e.focus);
    });
    expect(section).toHaveTextContent(SPECIALISTS.examplesNote);
    within(section).getByRole("heading", { name: SPECIALISTS.tileTitle });
  });

  it("counts the section once, when it comes into view", () => {
    render(
      <Specialists copy={SPECIALISTS} examples={SPECIALIST_EXAMPLES} questions={MATCH_QUESTIONS} />
    );
    const seen = observed.find((o) => o.el.id === "experts");
    expect(seen).toBeDefined();
    const entry = (on: boolean) =>
      [{ isIntersecting: on, target: seen!.el }] as IntersectionObserverEntry[];
    act(() => seen!.cb(entry(false), {} as IntersectionObserver));
    expect(tracked()).toEqual([]);
    act(() => seen!.cb(entry(true), {} as IntersectionObserver));
    act(() => seen!.cb(entry(true), {} as IntersectionObserver));
    expect(tracked()).toEqual([["specialist_section_view"]]);
  });
});

describe("the lead survey", () => {
  it("opens on the first question, step 1 of 6, with no way back", () => {
    match();
    expect(screen.getByRole("group", { name: question(0) })).toBeInTheDocument();
    expect(screen.getByText("Step 1 of 6")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Back" })).toBeNull();
  });

  it("moves on as an answer is picked, and counts it by id", () => {
    match();
    fireEvent.click(option("As soon as possible"));
    expect(screen.getByRole("group", { name: question(1) })).toBeInTheDocument();
    expect(screen.getByText("Step 2 of 6")).toBeInTheDocument();
    expect(document.activeElement).toHaveTextContent(question(1));
    fireEvent.click(option("Shame or worry about my body"));
    expect(tracked()).toEqual([
      ["match_start", "ready=asap"],
      ["match_step", "help=shame"],
    ]);
  });

  it("goes back to the last question with its answer kept", () => {
    match();
    fireEvent.click(option("In the next few weeks"));
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByRole("group", { name: question(0) })).toBeInTheDocument();
    expect(option("In the next few weeks")).toHaveAttribute("aria-pressed", "true");
    expect(option("As soon as possible")).toHaveAttribute("aria-pressed", "false");
    expect(tracked().at(-1)).toEqual(["match_step", "back"]);
  });

  it("asks for a city when they'd meet in person", () => {
    match();
    toMeet();
    fireEvent.click(option("In person"));
    const city = screen.getByRole("textbox", { name: SPECIALISTS.cityLabel });
    expect(screen.getByText("Step 4 of 6")).toBeInTheDocument();
    expect(document.activeElement).toBe(city);
    fireEvent.click(screen.getByRole("button", { name: SPECIALISTS.continue }));
    expect(screen.getByRole("alert")).toHaveTextContent(SPECIALISTS.cityError);
    expect(city).toHaveAttribute("aria-invalid", "true");
    fireEvent.change(city, { target: { value: "Wien" } });
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: SPECIALISTS.continue }));
    expect(screen.getByRole("group", { name: question(4) })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByRole("textbox", { name: SPECIALISTS.cityLabel })).toHaveValue("Wien");
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByRole("group", { name: question(3) })).toBeInTheDocument();
    expect(tracked().flat().join(" ")).not.toContain("Wien");
    expect(tracked()).toContainEqual(["match_step", "city"]);
    expect(tracked()).toContainEqual(["match_step", "city-continue"]);
  });

  it("checks the email and the consent, then thanks them, storing nothing", () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    match();
    toMeet();
    fireEvent.click(option("In person"));
    fireEvent.change(screen.getByRole("textbox", { name: SPECIALISTS.cityLabel }), {
      target: { value: "Wien" },
    });
    fireEvent.click(screen.getByRole("button", { name: SPECIALISTS.continue }));
    fireEvent.click(option("€80–150"));

    expect(screen.getByText("Step 6 of 6")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Your answers: As soon as possible · Feeling watched or self-conscious during sex · Just me · In person (Wien) · €80–150"
      )
    ).toBeInTheDocument();
    const email = screen.getByRole("textbox", { name: SPECIALISTS.emailLabel });
    const send = screen.getByRole("button", { name: SPECIALISTS.submit });
    fireEvent.click(send);
    expect(screen.getByRole("alert")).toHaveTextContent(SPECIALISTS.emailError);
    fireEvent.change(email, { target: { value: "sam@example.org" } });
    fireEvent.click(send);
    expect(screen.getByRole("alert")).toHaveTextContent(SPECIALISTS.consentError);
    fireEvent.click(screen.getByRole("checkbox", { name: SPECIALISTS.consent }));
    fireEvent.click(send);

    const done = screen.getByRole("status");
    expect(done).toHaveTextContent(SPECIALISTS.doneTitle);
    expect(within(done).getByText("sam@example.org").tagName).toBe("B");
    expect(done).toHaveTextContent(SPECIALISTS.doneNote);
    expect(tracked().filter(([name]) => name === "match_submit")).toEqual([["match_submit"]]);
    expect(tracked().flat().join(" ")).not.toMatch(/sam@|Wien/);
    expect(tracked()).toContainEqual(["match_step", "email"]);
    expect(tracked()).toContainEqual(["match_step", "consent"]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("goes straight to the budget when they'd meet online, and back from the email", () => {
    match();
    toMeet();
    fireEvent.click(option("Online"));
    expect(screen.getByRole("group", { name: question(4) })).toBeInTheDocument();
    fireEvent.click(option("Under €80"));
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByRole("group", { name: question(4) })).toBeInTheDocument();
    expect(option("Under €80")).toHaveAttribute("aria-pressed", "true");
  });

  it("starts again from the first question with nothing kept", () => {
    match();
    toMeet();
    fireEvent.click(option("Online"));
    fireEvent.click(option("Under €80"));
    fireEvent.change(screen.getByRole("textbox", { name: SPECIALISTS.emailLabel }), {
      target: { value: "sam@example.org" },
    });
    fireEvent.click(screen.getByRole("checkbox", { name: SPECIALISTS.consent }));
    fireEvent.click(screen.getByRole("button", { name: SPECIALISTS.submit }));
    fireEvent.click(screen.getByRole("button", { name: SPECIALISTS.restart }));
    expect(screen.getByRole("group", { name: question(0) })).toBeInTheDocument();
    expect(option("As soon as possible")).toHaveAttribute("aria-pressed", "false");
    expect(tracked().at(-1)).toEqual(["match_step", "restart"]);
  });
});
