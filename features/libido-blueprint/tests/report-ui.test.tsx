// @vitest-environment jsdom
/**
 * The report's frame and what it may send: before payment only the free part (cover to paywall)
 * leaves the server, the stories step on taps, keys and the bar, and a locked story shows its name and
 * the way to the paywall.
 */
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import LibidoReportStories from "@features/libido-blueprint/ui/report/ReportStories";

import { testPayload } from "./reportFixture";

vi.mock("@features/analytics/client", () => ({ track: vi.fn() }));

afterEach(() => {
  cleanup();
  window.location.hash = "";
});

describe("what a report link sends", () => {
  it("before payment: no chapter 7 to 16, no reason page, none of their fixed texts", () => {
    const p = testPayload("Mia", false);
    expect(p.unlocked).toBe(false);
    expect([p.report.ch7, p.report.ch8, p.report.ch12, p.report.ch13]).toEqual([
      null,
      null,
      null,
      null,
    ]);
    expect(p.report.reason_pages).toEqual([]);
    expect(p.report.guides).toEqual([]);
    expect(Object.keys(p.statics).some((id) => /^C1[456]-/.test(id))).toBe(false);
    expect(JSON.stringify(p)).not.toMatch(/C09-D1-|C07-|C08-|C12-RO|C13-LINE/);
    // The free part is all there, and the paywall can count what is behind it.
    expect(p.report.ch3.head).toBe("C03-HEAD-S4");
    expect(p.report.ch6.pages_after).toBe(10);
    expect(p.screens.filter((sc) => !sc.locked).map((sc) => sc.key)).toEqual([
      "cover",
      "profile",
      "how",
      "where",
      "teaser",
      "unlock",
    ]);
  });

  it("after payment: every chapter, in the order the answer key counts", () => {
    const p = testPayload("Mia", true);
    expect(p.screens.map((sc) => sc.key)).toEqual([
      "cover",
      "profile",
      "how",
      "where",
      "teaser",
      "unlock",
      "turn_ons",
      "turn_offs",
      "reason_1",
      "reason_2",
      "reason_3",
      "stop_worrying",
      "in_the_way",
      "next_step",
      "track",
      "sources",
    ]);
    expect(p.screens.every((sc) => !sc.locked)).toBe(true);
    // Nina: no reason found (D0), so no "What's in the way"; Sara: no partner.
    expect(testPayload("Nina").screens.map((sc) => sc.key)).not.toContain("in_the_way");
    expect(testPayload("Sara").hasPartner).toBe(false);
  });
});

describe("the stories", () => {
  it("steps with the next button and the keys, and names the next chapter", async () => {
    const user = userEvent.setup();
    render(<LibidoReportStories payload={testPayload("Mia", false)} />);
    expect(screen.getByText("1 of 16")).toBeInTheDocument();
    expect(screen.getByText("C01-SUB")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^Next story: / }));
    expect(screen.getByText("2 of 16")).toBeInTheDocument();
    await user.keyboard("{ArrowLeft}");
    expect(screen.getByText("1 of 16")).toBeInTheDocument();
  });

  it("a story can be read with the keyboard alone: its scrolling part takes the focus, by its name", async () => {
    const user = userEvent.setup();
    const payload = testPayload("Mia", false);
    render(<LibidoReportStories payload={payload} />);
    await user.keyboard("{ArrowRight}{ArrowRight}");
    const story = screen.getByRole("region", { name: payload.screens[2]!.title });
    // Past the 16 bars at the top: Safari gives a scrolling area no focus of its own.
    for (let k = 0; k <= 16; k++) await user.tab();
    expect(story).toHaveFocus();
  });

  it("a locked story shows its name and leads to the paywall, which has no bars", async () => {
    const user = userEvent.setup();
    render(<LibidoReportStories payload={testPayload("Mia", false)} />);
    await user.click(
      screen.getByRole("button", {
        name: /Go to story 7: What turns you on \(in the full report\)/,
      })
    );
    expect(screen.getByText("This page is in your full report.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "See the full report" }));
    expect(screen.queryByRole("navigation", { name: "Stories" })).not.toBeInTheDocument();
    expect(
      screen.queryByRole("contentinfo", { name: "Chapter navigation" })
    ).not.toBeInTheDocument();
  });
});
