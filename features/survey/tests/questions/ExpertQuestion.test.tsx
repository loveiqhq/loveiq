// @vitest-environment jsdom
import { readFileSync } from "node:fs";

import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { surveyQuestions } from "@/data/survey-data";
import QuestionHeading from "@features/survey/ui/questions/QuestionHeading";
import SingleChoiceQuestion from "@features/survey/ui/questions/SingleChoiceQuestion";

/**
 * Survey 2.0's expert question (17004) as Mark's board "Q-new-expert" draws it: a "Free" tag on
 * the Yes, and under a picked Yes the phone number one of our experts calls (Marcus, 24 Nov).
 */
afterEach(cleanup);

const EXPERT = surveyQuestions.find((q) => q.qId === "17004")!;
const YES = "Yes, I'd like a free talk with an expert";
const NO = "No, thanks";
const yesOption = () => screen.getByRole("radio", { name: /^Yes, I'd like a free talk/ });

/** The screen as the engine holds it: the answer and the phone box's text kept in state. */
function setup(initial: { value?: string; phone?: string; forceValidation?: boolean } = {}) {
  const onChange = vi.fn();
  const onPhone = vi.fn();
  function Screen() {
    const [value, setValue] = useState<string | null>(initial.value ?? null);
    const [phone, setPhone] = useState(initial.phone ?? "");
    return (
      <SingleChoiceQuestion
        question={EXPERT}
        value={value}
        onChange={(v) => {
          onChange(v);
          setValue(v);
        }}
        otherText={phone}
        onOtherTextChange={(t) => {
          onPhone(t);
          setPhone(t);
        }}
        forceValidation={initial.forceValidation}
      />
    );
  }
  render(<Screen />);
  return { onChange, onPhone };
}

describe("the expert question's screen", () => {
  // A Berlin browser, wherever the tests run: the code starts with the browser's own country.
  beforeEach(() => {
    const real = Intl.DateTimeFormat.prototype.resolvedOptions;
    vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockImplementation(function (
      this: Intl.DateTimeFormat
    ) {
      return { ...real.call(this), timeZone: "Europe/Berlin" };
    });
  });
  afterEach(() => vi.restoreAllMocks());

  it("tags the Yes as free", () => {
    setup();
    expect(within(yesOption()).getByText("Free")).toBeTruthy();
    expect(within(screen.getByRole("radio", { name: NO })).queryByText("Free")).toBeNull();
  });

  it("asks for the phone number only once Yes is picked, a Berlin browser's code first", async () => {
    setup();
    expect(screen.queryByLabelText("Your phone number")).toBeNull();
    await userEvent.click(yesOption());
    expect(screen.getByLabelText("Your phone number")).toBeTruthy();
    const code = screen.getByRole("combobox", { name: "Country code" }) as HTMLSelectElement;
    expect(code.value).toBe("DE");
    expect(screen.getByText("DE +49")).toBeTruthy();
    expect(
      screen.getByText(
        "So one of our experts can call you to set up your free talk. You can ask us to delete your number any time at hello@loveiq.org."
      )
    ).toBeTruthy();
  });

  it("says how to take the number back, at the address the privacy policy gives for it (§3.6)", async () => {
    setup();
    await userEvent.click(yesOption());
    const helper = screen.getByText(/delete your number any time at/).textContent ?? "";
    const address = /at (\S+@\S+?)\.$/.exec(helper)?.[1];
    expect(address).toBe("hello@loveiq.org");
    // The policy's own words for changing your mind about the talk, in section 3.6.
    const policy = readFileSync("app/privacy-policy/page.tsx", "utf8");
    const section36 = policy.slice(policy.indexOf("3.6 A free talk"), policy.indexOf("Section 4"));
    expect(section36).toContain("If you change your mind");
    expect(section36).toContain(`mailto:${address}`);
  });

  it("stores the country code and the number together", async () => {
    const { onPhone } = setup({ value: YES });
    await userEvent.type(screen.getByLabelText("Your phone number"), "151 23");
    expect(onPhone).toHaveBeenLastCalledWith("+49 151 23");
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Country code" }), "AT");
    expect(onPhone).toHaveBeenLastCalledWith("+43 151 23");
  });

  // Eman, 28 Nov: every country, so a reader off Mark's first 17 can leave a number we can call.
  it("lists every country by name, so a reader in New Zealand can pick theirs", async () => {
    const { onPhone } = setup({ value: YES });
    const code = screen.getByRole("combobox", { name: "Country code" });
    expect(within(code).getAllByRole("option").length).toBeGreaterThanOrEqual(200);
    expect(within(code).getByRole("option", { name: "New Zealand +64" })).toBeTruthy();
    await userEvent.type(screen.getByLabelText("Your phone number"), "21 1234567");
    await userEvent.selectOptions(code, "NZ");
    expect(onPhone).toHaveBeenLastCalledWith("+64 21 1234567");
  });

  it("says what is missing when Next is pressed without a full number", () => {
    setup({ value: YES, phone: "+49 123", forceValidation: true });
    expect(screen.getByRole("alert").textContent).toBe(
      "Add your phone number so an expert can call you."
    );
  });

  it("keeps the number out of session recordings", () => {
    setup({ value: YES });
    const input = screen.getByLabelText("Your phone number");
    expect(input.getAttribute("data-clarity-mask")).toBe("true");
    expect(input.className).toContain("ph-no-capture");
  });

  it("drops a typed number when another answer is picked", async () => {
    const { onPhone } = setup({ value: YES, phone: "+49 1512345678" });
    await userEvent.click(screen.getByRole("radio", { name: NO }));
    expect(screen.queryByLabelText("Your phone number")).toBeNull();
    expect(onPhone).toHaveBeenLastCalledWith("");
  });
});

describe("the expert question's heading", () => {
  it("opens the helper with a bold “It's free.”", () => {
    render(<QuestionHeading question={EXPERT} />);
    expect(screen.getByText("It's free.").tagName).toBe("STRONG");
    expect(
      screen.getByText(/Our trained coaches and therapists can help you understand your results/)
    ).toBeTruthy();
  });
});

// Mark, 24 Nov: the country code starts with the reader's own, from the browser.
describe("the phone field's country code", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    cleanup();
  });

  it("starts with the browser's country and keeps the reader's own pick", async () => {
    const { default: ExpertPhoneField } =
      await import("@features/survey/ui/questions/ExpertPhoneField");
    const real = Intl.DateTimeFormat.prototype.resolvedOptions;
    vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockImplementation(function (
      this: Intl.DateTimeFormat
    ) {
      return { ...real.call(this), timeZone: "Europe/Vienna" };
    });
    const changes: string[] = [];
    const { rerender } = render(
      <ExpertPhoneField value="" onChange={(v) => changes.push(v)} showError={false} />
    );
    expect(screen.getByRole("combobox")).toHaveValue("AT");
    expect(screen.getByText("AT +43")).toBeTruthy();
    await userEvent.type(screen.getByRole("textbox"), "6");
    expect(changes.at(-1)).toBe("+43 6");
    rerender(
      <ExpertPhoneField value="+41 79" onChange={(v) => changes.push(v)} showError={false} />
    );
    expect(screen.getByRole("combobox")).toHaveValue("CH");
  });

  it("keeps Jamaica, not the US, when the reader picks it: both dial +1", async () => {
    const { default: ExpertPhoneField } =
      await import("@features/survey/ui/questions/ExpertPhoneField");
    const changes: string[] = [];
    const onChange = (v: string) => changes.push(v);
    const { rerender } = render(
      <ExpertPhoneField value="+49 876" onChange={onChange} showError={false} />
    );
    await userEvent.selectOptions(screen.getByRole("combobox"), "JM");
    expect(changes.at(-1)).toBe("+1 876");
    rerender(<ExpertPhoneField value="+1 876" onChange={onChange} showError={false} />);
    expect(screen.getByRole("combobox")).toHaveValue("JM");
    expect(screen.getByText("JM +1")).toBeTruthy();
  });
});
