// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { parseFilters } from "@features/admin/server/ap/filters";
import {
  buildUnlockFeedbackPage,
  parseUnlockFeedback,
  type SendState,
} from "@features/admin/server/ap/unlock-feedback";

const view = vi.hoisted(() => ({ payload: null as unknown, bar: null as unknown }));
vi.mock("@features/admin/ui/hooks/useAdminFetch", () => ({
  useAdminFetch: () => ({ data: view.payload, loading: false, error: null, refetch: () => {} }),
}));
vi.mock("@features/admin/ui/ap/useApFilters", () => ({ useApFilters: () => ({ params: {} }) }));
vi.mock("@features/admin/ui/ap/ApFilterBar", () => ({
  default: (props: unknown) => {
    view.bar = props;
    return null;
  },
}));
vi.mock("@features/admin/ui/ap/csv", () => ({ exportTables: vi.fn() }));

import ApUnlockFeedback from "@features/admin/ui/ap/ApUnlockFeedback";
import { KpiTileV2 } from "@features/admin/ui/ap/kit";
import { activeKey, NAV } from "@features/admin/ui/ap/nav";

const AFTER = { reached: {}, read_ms: 0, closed: 0, ups: 0, downs: 0, shared: false };
const answer = (reason: string, over: Record<string, unknown> = {}) => ({
  day: "2026-10-20",
  arm: "A",
  sent_at: "2026-10-20T08:00:00Z",
  src: "google",
  med: "cpc",
  delivered_at: "2026-10-20T08:00:05Z",
  clicked_at: "2026-10-20T08:30:00Z",
  reason,
  answered_at: "2026-10-20T08:30:10Z",
  loads: 1,
  chips: [],
  note: null,
  device: "mobile",
  already_paid: false,
  unlocked_at: "2026-10-20T08:30:11Z",
  gender: "Woman",
  age: "25–34",
  archetype: "Spark Seeker",
  after: AFTER,
  ...over,
});

const rows = [
  ...Array.from({ length: 21 }, () => answer("too_expensive", { chips: ["About half the price"] })),
  answer("privacy", {
    device: "desktop",
    chips: ["Seeing it on my bank statement"],
    note: "Didn’t want it on our bank statement. Text me on 0151 2345678",
    detail_at: "2026-10-21T19:02:00Z",
  }),
  answer("other", {
    note: "Thought it was a subscription.",
    detail_at: "2026-10-21T21:30:00Z",
  }),
];

const ON: SendState = { on: true, changed: "2026-10-19", lastSent: "2026-10-25" };

function payload(firstSent: string | null = "2026-10-19", state: SendState = ON) {
  return buildUnlockFeedbackPage({
    data: parseUnlockFeedback({ rows: firstSent ? rows : [], paid: [], first_sent: firstSent }),
    previous: null,
    filters: parseFilters({ period: "custom", from: "2026-10-19", to: "2026-10-25" }, "2026-10-26"),
    state,
    today: "2026-10-26",
    now: new Date("2026-10-26T10:00:00Z"),
  });
}

afterEach(cleanup);

describe("the Unlock feedback page", () => {
  it("draws every section of the design, the subject test and data quality too", () => {
    view.payload = payload();
    render(<ApUnlockFeedback />);
    for (const h of [
      "From send to answer",
      "Data quality",
      "Why they didn’t unlock",
      "Reasons by segment",
      "Answers per day after send",
      "Subject test",
      "After the free unlock",
      "Written answers",
    ]) {
      expect(screen.getByRole("heading", { name: h })).toBeTruthy();
    }
    expect(screen.getByText("Epic running · day 8")).toBeTruthy();
    expect(
      screen.getByText(
        "Share of 23 confirmed answers. Pick a reason to see what people added on the follow-up page."
      )
    ).toBeTruthy();
    // The tile's own line, as the design writes it under the value.
    expect(screen.getByText("100.0% of 23 sent")).toBeTruthy();
    // No placeholder for the reminder this email never had.
    expect(screen.queryByText("From reminder")).toBeNull();
    expect(screen.getByText("One tap, and your full LoveIQ report is yours, free")).toBeTruthy();
    // Bots are taken off the raw clicks, with the real minus sign only when there are any.
    expect(screen.queryByText(/^−/)).toBeNull();
  });

  it("fixes the filters the page cannot apply, and says why", () => {
    view.payload = payload();
    render(<ApUnlockFeedback />);
    expect(view.bar).toMatchObject({
      scope: "assessment",
      // Its emails go to free survey readers only: the Funnel filter has nothing to narrow.
      fixed: ["funnel", "source", "device", "tier", "visitor"],
    });
  });

  it("shows a picked reason's follow-up chips and words", () => {
    view.payload = payload();
    render(<ApUnlockFeedback />);
    const aside = screen.getByRole("complementary", { name: "Selected reason" });
    expect(within(aside).getByText("More than I wanted to pay")).toBeTruthy();
    expect(within(aside).getByText("What would have felt fair?")).toBeTruthy();
    expect(within(aside).getByText("21 answers · 21 added detail (100.0%)")).toBeTruthy();

    const privacy = screen.getByRole("button", { name: /Paying felt too personal/ });
    expect(privacy.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(privacy);
    expect(privacy.getAttribute("aria-pressed")).toBe("true");
    expect(within(aside).getByText("What gave them pause?")).toBeTruthy();
    expect(within(aside).getByText("Seeing it on my bank statement")).toBeTruthy();
    // The reader's words, masked on the server: no phone number reaches the page.
    expect(
      within(aside).getByText("“Didn’t want it on our bank statement. Text me on [masked]”")
    ).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/2345678/);
  });

  it("greys out the groups under 20 answers", () => {
    view.payload = payload();
    render(<ApUnlockFeedback />);
    const table = screen.getByRole("table", { name: "Reasons by segment" });
    const row = within(table).getByRole("rowheader", {
      name: "More than I wanted to pay",
    }).parentElement!;
    const cells = within(row).getAllByRole("cell");
    // Mobile: 22 answers, 21 of them this reason, in the heat's purple.
    expect(cells[0]!.textContent).toBe("95.5%");
    expect(cells[0]!.className).not.toMatch(/text-ap-muted/);
    // Desktop: one answer, greyed, yet readable (4.5:1; the quieter grey read 2.9:1).
    expect(cells[1]!.textContent).toBe("0.0%");
    expect(cells[1]!.className).toMatch(/text-ap-muted/);
    expect(cells[1]!.className).not.toMatch(/text-ap-quiet/);
    // Its heading at full strength too: faded to 60% it read 2.4:1 (round 4, 13 Dec 2026).
    const heads = within(table).getAllByRole("columnheader");
    expect(heads.filter((h) => /opacity-/.test(h.className))).toEqual([]);
  });

  // Round 4 (axe at 390px): four tables scrolled sideways with nothing in them to take focus, so a
  // keyboard couldn't reach their right-hand columns.
  it("lets a keyboard scroll every table that scrolls sideways", () => {
    view.payload = payload();
    render(<ApUnlockFeedback />);
    const boxes = [...document.querySelectorAll<HTMLElement>(".overflow-x-auto")];
    expect(boxes.length).toBeGreaterThanOrEqual(4);
    for (const box of boxes) {
      const focusable = box.querySelector("button, a[href], input, select, textarea, [tabindex]");
      if (focusable) continue;
      expect(box.tabIndex, box.textContent!.slice(0, 40)).toBe(0);
      expect(box.getAttribute("role")).toBe("region");
      expect(box.getAttribute("aria-label")).toMatch(/, scrolls sideways$/);
    }
  });

  it("searches the written answers, newest first", () => {
    view.payload = payload();
    render(<ApUnlockFeedback />);
    const table = screen.getByRole("table", { name: "Written answers" });
    const texts = () =>
      within(table)
        .getAllByRole("row")
        .slice(1)
        .map((r) => within(r).getAllByRole("cell")[2]!.textContent);
    expect(texts()).toEqual([
      "Thought it was a subscription.",
      "Didn’t want it on our bank statement. Text me on [masked]",
    ]);
    fireEvent.change(screen.getByLabelText("Search answers"), { target: { value: "BANK" } });
    expect(texts()).toEqual(["Didn’t want it on our bank statement. Text me on [masked]"]);
    fireEvent.change(screen.getByLabelText("Search answers"), { target: { value: "partner" } });
    expect(within(table).getByText("No answer matches the search.")).toBeTruthy();
  });

  it("greys the pill out while the hourly send is off, with the last send", () => {
    view.payload = payload("2026-10-19", {
      on: false,
      changed: "2026-10-22",
      lastSent: "2026-11-03",
    });
    render(<ApUnlockFeedback />);
    const pill = screen.getByText("Off · last sent 3 Nov 2026");
    expect(pill.className).toMatch(/text-ap-muted/);
    expect(screen.queryByText(/Epic running/)).toBeNull();
  });

  it("tells the subject test as ended, in the past tense", () => {
    view.payload = payload();
    render(<ApUnlockFeedback />);
    const card = screen.getByRole("region", { name: "Subject test" });
    expect(card.textContent).toMatch(/Ended 23 Nov 2026 with no winner \(test #8\)/);
    expect(card.textContent).toMatch(/If the email goes out again, it uses C\./);
    expect(card.textContent).toMatch(/Emails sent after 23 Nov 2026 are not counted here\./);
    expect(card.textContent).not.toMatch(/draws one|differ by|names the reader/);
  });

  it("names pay to start only as history, in the paid group's rule", () => {
    view.payload = payload();
    render(<ApUnlockFeedback />);
    const card = screen.getByRole("region", { name: "After the free unlock" });
    expect(
      within(card).getByText(
        "What the 23 people did with their full report, against readers who paid to unlock theirs in the same period."
      )
    ).toBeTruthy();
    expect(card.textContent).toMatch(/on pay to start \(retired 27 Nov 2026\)/);
  });

  it("fits the segments table in the card at 1440 px (about 1,060 px inside it)", () => {
    view.payload = payload();
    render(<ApUnlockFeedback />);
    const table = screen.getByRole("table", { name: "Reasons by segment" });
    expect(parseFloat(table.style.minWidth)).toBeLessThanOrEqual(1040);
    // Narrower (1366 px), an age band wraps whole under "Age", never at its dash.
    const heads = within(table)
      .getAllByRole("columnheader")
      .map((h) => h.textContent);
    expect(heads).toContain("Age 18\u2060–\u206024n = 0");
  });

  it("gives each of the six tiles its info card", () => {
    view.payload = payload();
    render(<ApUnlockFeedback />);
    for (const label of [
      "Delivered",
      "Answers",
      "Added detail",
      "Free unlocks",
      "Opened report",
      "Unsubscribed",
    ]) {
      // A key the registry lacks draws a grey icon titled "Not defined yet.".
      const button = screen.getByRole("button", { name: `About ${label}` });
      expect(button.getAttribute("title"), label).not.toBe("Not defined yet.");
    }
  });

  it("says so before the first email", () => {
    view.payload = payload(null);
    render(<ApUnlockFeedback />);
    expect(screen.getByText("Not sent yet")).toBeTruthy();
    expect(
      screen.getByText(
        "The email has not been sent yet: every figure here starts with the first send."
      )
    ).toBeTruthy();
    expect(screen.getByText("No written answers in this range.")).toBeTruthy();
  });
});

describe("a tile with its own line", () => {
  it("writes the change against the period before, then the line", () => {
    render(
      <KpiTileV2
        foot
        tile={{
          key: "delivered",
          label: "Delivered",
          unit: "count",
          value: 2,
          prev: 1,
          goodWhen: "up",
          spark: [1, 2],
          foot: "50.0% of 4 sent",
          blocked: null,
          trend: "",
        }}
      />
    );
    const change = screen.getByText("+100.0% ·");
    expect(change.className).toMatch(/text-ap-good/);
    expect(change.parentElement!.textContent).toBe("+100.0% · 50.0% of 4 sent");
  });
});

describe("the sidebar", () => {
  it("lists Unlock feedback after Payment and Pay to start, and lights it on its page", () => {
    const items = NAV.flatMap((g) => g.items);
    const i = items.findIndex((x) => x.key === "a-payment");
    expect(items[i + 1]).toMatchObject({ key: "a-pay-to-start" });
    expect(items[i + 2]).toMatchObject({
      key: "a-unlock",
      label: "Unlock feedback",
      href: "/admin/ap/assessment-a/unlock-feedback",
      level: 2,
    });
    expect(activeKey("/admin/ap/assessment-a/unlock-feedback")).toBe("a-unlock");
  });
});
