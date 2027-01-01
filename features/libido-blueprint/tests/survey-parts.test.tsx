// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  ClosingCard,
  Dots,
  Footer,
  Row,
  TopRow,
  dotSize,
} from "@features/libido-blueprint/ui/LibidoParts";

afterEach(cleanup);

describe("the survey's own parts, as on the Master File's boards", () => {
  it("every scale's dots grow towards its ends, a long scale's from a smaller middle", () => {
    const sizes = (points: number) => Array.from({ length: points }, (_, i) => dotSize(i, points));
    expect(sizes(4)).toEqual([40, 35, 35, 40]);
    expect(sizes(5)).toEqual([40, 36, 32, 36, 40]);
    expect(sizes(7)).toEqual([40, 37, 35, 32, 35, 37, 40]);
    expect(sizes(9)).toEqual([36, 34, 32, 30, 28, 30, 32, 34, 36]);
  });

  it("a dot says its place, the ends what they mean, and arrows move without answering", async () => {
    const onPick = vi.fn();
    const user = userEvent.setup();
    render(
      <Dots name="How much?" min={0} max={8} ends={["Low", "High"]} value={4} onPick={onPick} />
    );
    const dots = screen.getAllByRole("radio");
    expect(dots).toHaveLength(9);
    expect(dots[0]).toHaveAccessibleName("1 of 9, Low");
    expect(dots[8]).toHaveAccessibleName("9 of 9, High");
    expect(screen.getByRole("radio", { name: "5 of 9" })).toBeChecked();

    dots[8]!.focus();
    await user.keyboard("{ArrowRight}");
    expect(dots[0]).toHaveFocus();
    await user.keyboard("{ArrowLeft}{ArrowUp}");
    expect(dots[7]).toHaveFocus();
    expect(onPick).not.toHaveBeenCalled();
    await user.keyboard("{Enter}");
    expect(onPick).toHaveBeenCalledExactlyOnceWith(7);
  });

  it("Part 1's dots carry their answers", () => {
    render(
      <Dots name="S" min={1} max={2} labels={["One end", "Other end"]} value={2} onPick={vi.fn()} />
    );
    expect(screen.getByRole("radio", { name: "Other end" })).toBeChecked();
    expect(screen.getByText("One end")).toBeVisible();
  });

  it("a closing card sets the explanation in brackets on its own line", () => {
    render(
      <ClosingCard multi picked onPick={vi.fn()} label="A short guide (read at your own pace)" />
    );
    expect(screen.getByText("Read at your own pace")).toBeVisible();
    expect(screen.getByRole("checkbox", { name: /^A short guide/ })).toBeChecked();
    expect(screen.getByRole("checkbox")).not.toHaveTextContent(/[()]/);
  });

  it("Auto-advance explains itself on a tap; a tap elsewhere or Esc closes it", async () => {
    const user = userEvent.setup();
    const onAutoAdvance = vi.fn();
    render(
      <TopRow autoAdvance={false} onAutoAdvance={onAutoAdvance} paused={false} onPause={vi.fn()} />
    );
    const why = screen.getByRole("button", { name: "Explain auto-advance" });
    const tip = screen.getByText(/opens as soon as you pick an answer/);
    expect(why).toHaveAccessibleDescription(tip.textContent!);
    expect(tip).not.toBeVisible();
    await user.click(why);
    expect(tip).toBeVisible();
    await user.click(tip);
    expect(tip).toBeVisible();
    await user.click(why);
    expect(tip).not.toBeVisible();
    await user.click(why);
    await user.click(document.body);
    expect(tip).not.toBeVisible();
    await user.click(why);
    await user.keyboard("{Escape}");
    expect(tip).not.toBeVisible();
    expect(onAutoAdvance).not.toHaveBeenCalled();
  });

  it("the progress is the plain share of the screens, and a pale Next still takes the tap", async () => {
    const onNext = vi.fn();
    const user = userEvent.setup();
    render(
      <Footer
        done={69}
        total={74}
        minutes={1}
        hintId="hint"
        nextOff
        onPrevious={vi.fn()}
        onNext={onNext}
      />
    );
    const bar = screen.getByRole("progressbar", { name: "Survey progress" });
    expect(bar).toHaveAttribute("aria-valuenow", "95");
    expect(bar).toHaveAttribute("aria-valuetext", "Question 70 of 74");
    const next = screen.getByRole("button", { name: "Next" });
    expect(next).toHaveAttribute("aria-disabled", "true");
    await user.click(next);
    expect(onNext).toHaveBeenCalledOnce();
  });

  it("a row opens and closes, and says which", async () => {
    const onToggle = vi.fn();
    const user = userEvent.setup();
    render(<Row label="Why we ask this" text="Because." onToggle={onToggle} />);
    expect(screen.getByText("Because.")).not.toBeVisible();
    await user.click(screen.getByRole("button", { name: "Why we ask this" }));
    expect(screen.getByText("Because.")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Why we ask this" }));
    expect(onToggle.mock.calls).toEqual([[true], [false]]);
  });
});
