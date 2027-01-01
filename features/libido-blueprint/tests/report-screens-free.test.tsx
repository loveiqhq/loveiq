// @vitest-environment jsdom
/**
 * Stories 4 to 6, the free part after the profile: where desire goes, the teaser and the paywall,
 * drawn from the payload alone. The fixture's texts are their Text Library ids; where a check needs
 * a row's real shape (three names split by " · ", a two-line title) it sets a neutral stand-in.
 */
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import LibidoReportStories from "@features/libido-blueprint/ui/report/ReportStories";
import Teaser from "@features/libido-blueprint/ui/report/screens/Teaser";
import Unlock from "@features/libido-blueprint/ui/report/screens/Unlock";
import WhereYourDesireGoes from "@features/libido-blueprint/ui/report/screens/WhereYourDesireGoes";
import type {
  LibidoReportPayload,
  ScreenKey,
  ScreenProps,
} from "@features/libido-blueprint/ui/report/types";

import { testPayload } from "./reportFixture";

vi.mock("@features/analytics/client", () => ({ track: vi.fn() }));

afterEach(() => {
  cleanup();
  window.location.hash = "";
});

const props = (
  payload: LibidoReportPayload,
  key: ScreenKey,
  more: Partial<ScreenProps> = {}
): ScreenProps => ({
  payload,
  screen: payload.screens.find((sc) => sc.key === key)!,
  go: vi.fn(),
  ...more,
});

const items = () =>
  within(screen.getByRole("list"))
    .getAllByRole("listitem")
    .map((li) => li.textContent);

describe("story 4, where your desire goes", () => {
  it.each([false, true])(
    "Mia (unlocked: %s): every line of chapter 4, in the board's order",
    (unlocked) => {
      const { container } = render(
        <WhereYourDesireGoes {...props(testPayload("Mia", unlocked), "where")} />
      );
      expect(screen.getAllByRole("heading", { level: 1 }).map((h) => h.textContent)).toEqual([
        "C04-HEAD-P2",
      ]);
      expect(screen.getByRole("heading", { level: 2, name: "C04-NORMAL-Q" })).toBeInTheDocument();
      const texts = [...container.querySelectorAll("p, span")].map((el) => el.textContent);
      const order = [
        "C04-NORMAL-A",
        "C04-NUM-LOW C04-OTHERS-SAME",
        "C04-CHG-YEAR C04-LOVE",
        "C04-MYTH-M7-X",
        "C04-MYTH-M7-TRUE",
        "C04-GAP-LESS-T",
        "C04-REL-HAPPY",
        "C04-BRIDGE-REASONS",
      ].map((t) => texts.indexOf(t));
      expect(order.every((at) => at >= 0)).toBe(true);
      expect([...order].sort((a, b) => a - b)).toEqual(order);
      // The lines sit at their percentiles (Mia: 11, 59, 64), named for a screen reader.
      expect(
        ["P", "O", "S"].map(
          (k) => container.querySelector<HTMLElement>(`[data-line="${k}"]`)!.style.left
        )
      ).toEqual(["11%", "59%", "64%"]);
      expect(
        screen.getByRole("img", { name: /Less than most.*Average.*Average/ })
      ).toBeInTheDocument();
    }
  );

  it("names the three lines and sets each one's band in bold, in the board's short words", () => {
    const p = testPayload("Sara", false);
    p.statics["C02-LINES-NAMES"] = "n1 · n2 · n3";
    render(<WhereYourDesireGoes {...props(p, "where")} />);
    const chart = screen.getByRole("img", {
      name: "n1: Less than most, n2: Average, n3: Slightly less",
    });
    const bold = [...chart.querySelectorAll(".font-bold")].map((el) => el.textContent);
    expect(bold).toEqual(["Less", "Average", "Less"]);
  });

  it("brings the myth in as the reader scrolls to it, and all of it by the story's end", () => {
    // The story's window: 600 px of a page `long` px high, the myth 700 px down it.
    const draw = (long: number) => {
      render(
        <div role="region" aria-label="story">
          <WhereYourDesireGoes {...props(testPayload("Mia", false), "where")} />
        </div>
      );
      const region = screen.getByRole("region", { name: "story" });
      const truth = screen.getByText("C04-MYTH-M7-TRUE").closest<HTMLElement>("[data-myth] > *")!;
      Object.defineProperties(region, {
        clientHeight: { value: 600 },
        scrollHeight: { value: long },
      });
      region.getBoundingClientRect = () => ({ top: 0 }) as DOMRect;
      truth.parentElement!.getBoundingClientRect = () =>
        ({ top: 700 - region.scrollTop }) as DOMRect;
      const at = (top: number) => {
        region.scrollTop = top;
        fireEvent.scroll(region);
        return Number(truth.style.opacity);
      };
      return at;
    };
    let at = draw(1600);
    expect(at(0)).toBe(0);
    // Halfway from three quarters of the window (450) to under a third of it (180).
    expect(at(700 - 315)).toBeCloseTo((0.5 - 0.45) / 0.3, 5);
    expect(at(1000)).toBe(1);
    expect(at(0)).toBe(0);
    cleanup();
    // A page that ends with the myth still low in the window: whole by its end all the same.
    at = draw(1000);
    expect(at(0)).toBe(0);
    expect(at(400)).toBe(1);
    cleanup();
    // One that doesn't scroll shows it from the start.
    expect(draw(600)(0)).toBe(1);
  });

  it("Sara, no partner: no reassurance, gap or relationship line", () => {
    render(<WhereYourDesireGoes {...props(testPayload("Sara", false), "where")} />);
    expect(screen.getByText("C04-NUM-LOW C04-OTHERS-DIFF")).toBeInTheDocument();
    expect(screen.getByText("C04-CHG-ALWAYS")).toBeInTheDocument();
    expect(screen.getByText("C04-MYTH-G-X")).toBeInTheDocument();
    expect(screen.getByText("C04-BRIDGE-REASONS")).toBeInTheDocument();
    expect(screen.queryByText(/C04-(LOVE|GAP|REL)/)).not.toBeInTheDocument();
  });

  it("Nina, no reason (D0): one number sentence for all three lines, and the D0 bridge", () => {
    render(<WhereYourDesireGoes {...props(testPayload("Nina", false), "where")} />);
    expect(screen.getByText("C04-NUM-ALL-MID")).toBeInTheDocument();
    expect(screen.getByText("C04-BRIDGE-D0")).toBeInTheDocument();
    expect(screen.queryByText(/C04-(LOVE|GAP|REL)/)).not.toBeInTheDocument();
  });

  it("the myth's label shows once the payload carries C04-MYTH-LABEL", () => {
    const p = testPayload("Mia", false);
    render(<WhereYourDesireGoes {...props(p, "where")} />);
    expect(screen.getAllByRole("heading", { level: 2 })).toHaveLength(1);
    cleanup();
    p.statics["C04-MYTH-LABEL"] = "C04-MYTH-LABEL";
    render(<WhereYourDesireGoes {...props(p, "where")} />);
    expect(screen.getByRole("heading", { level: 2, name: "C04-MYTH-LABEL" })).toBeInTheDocument();
  });

  it("sets the number of people in bold, to the end of its sentence", () => {
    const p = testPayload("Mia", false);
    p.report.ch4.num = "a b 9 c d. e";
    render(<WhereYourDesireGoes {...props(p, "where")} />);
    expect(screen.getByText("9 c d").tagName).toBe("STRONG");
  });
});

describe("story 5, the teaser", () => {
  it("Mia: the reasons' head, one locked line per reason, the closing line", () => {
    render(<Teaser {...props(testPayload("Mia", false), "teaser")} />);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("C05-HEAD-REASONS");
    expect(screen.getByText("C05-INTRO-REASONS")).toBeInTheDocument();
    expect(items()).toEqual(["C05-LINE-D1", "C05-LINE-D7", "C05-LINE-D2"]);
    expect(screen.getByText("C05-CLOSE")).toBeInTheDocument();
  });

  it("Nina, no reason (D0): the D0 head, intro and lines", () => {
    render(<Teaser {...props(testPayload("Nina", false), "teaser")} />);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("C05-HEAD-D0");
    expect(screen.getByText("C05-INTRO-D0")).toBeInTheDocument();
    expect(items()).toEqual(["C05-LINE-D0", "C05-LINE-FILL-OFF", "C05-LINE-FILL-ON"]);
  });

  it("Sara: two reasons and a filler; Lena: four lines", () => {
    render(<Teaser {...props(testPayload("Sara", false), "teaser")} />);
    expect(items()).toEqual(["C05-LINE-D18", "C05-LINE-D12", "C05-LINE-FILL-OFF"]);
    cleanup();
    render(<Teaser {...props(testPayload("Lena", false), "teaser")} />);
    expect(items()).toHaveLength(4);
  });
});

describe("story 6, the paywall", () => {
  it("the count, the list and a real button that opens the price choice", async () => {
    const user = userEvent.setup();
    const onUnlock = vi.fn();
    const p = testPayload("Mia", false);
    const sp = props(p, "unlock", { onUnlock });
    const { container } = render(<Unlock {...sp} />);
    // The blurred page under the card is a picture: unreachable, and none of its own words.
    const behind = container.querySelector("[inert]")!;
    expect(behind).toHaveAttribute("aria-hidden", "true");
    expect(behind.textContent).not.toMatch(/C13-|C09-|C12-/);
    expect(behind.querySelector("button, a")).toBeNull();
    expect(screen.getAllByRole("heading", { level: 1 }).map((h) => h.textContent)).toEqual([
      "C06-COUNT",
    ]);
    expect(screen.getByText("C06-HEAD")).toBeInTheDocument();
    expect(screen.getByText("C06-INTRO")).toBeInTheDocument();
    expect(items()).toEqual(["C06-LIST-1", "C06-LIST-2", "C06-LIST-3", "C06-LIST-4"]);
    await user.click(screen.getByRole("button", { name: "C06-BUTTON" }));
    expect(onUnlock).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole("button", { name: /^Previous story/ }));
    expect(sp.go).toHaveBeenCalledWith("teaser");
  });

  it("without a price choice the button does nothing", async () => {
    const user = userEvent.setup();
    render(<Unlock {...props(testPayload("Sara", false), "unlock")} />);
    await user.click(screen.getByRole("button", { name: "C06-BUTTON" }));
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("C06-COUNT");
  });

  it("sets the title in two lines, the first half in the gradient", () => {
    const p = testPayload("Mia", false);
    p.report.ch6.title = "a b c d e f";
    render(<Unlock {...props(p, "unlock")} />);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("a b c d e f");
    expect(screen.getByText("a b c")).toHaveClass("italic");
  });

  it("in the stories, its back button returns to the teaser", async () => {
    const user = userEvent.setup();
    window.location.hash = "#6";
    render(<LibidoReportStories payload={testPayload("Mia", false)} />);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("C06-COUNT");
    await user.click(screen.getByRole("button", { name: /^Previous story/ }));
    expect(screen.getByText("5 of 16")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("C05-HEAD-REASONS");
  });
});
