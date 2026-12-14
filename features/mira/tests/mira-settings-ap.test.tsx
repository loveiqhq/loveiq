// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { parseFilters } from "@features/admin/server/ap/filters";
import {
  buildMiraPage,
  type MiraData,
  type MiraEventRow,
  type MiraPayload,
} from "@features/admin/server/ap/mira";

vi.mock("@shared/observability/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
const view = vi.hoisted(() => ({ payload: null as unknown }));
vi.mock("@features/admin/ui/hooks/useAdminFetch", () => ({
  useAdminFetch: () => ({ data: view.payload, loading: false, error: null, refetch: () => {} }),
}));
vi.mock("@features/admin/ui/ap/useApFilters", () => ({ useApFilters: () => ({ params: {} }) }));
vi.mock("@features/admin/ui/ap/ApFilterBar", () => ({ default: () => null }));

import ApMira from "@features/admin/ui/ap/ApMira";

/**
 * AP › Mira › Settings (21 Nov 2026): the choices of today's accounts, and changes per week. Its
 * weeks start with the one Settings reached production in (the MVP, 2 Dec 2026), so the changes
 * here fall from then on.
 */

afterEach(cleanup);

const TODAY = "2026-12-12";
const ev = (name: string, who: { anon?: string; user?: string }, at: string): MiraEventRow => ({
  name,
  anon_id: who.anon ?? null,
  user_id: who.user ?? null,
  at: Date.parse(at),
  detail: null,
});
const account = (id: string, email: string, prefs: Record<string, string | null>) => ({
  id,
  email,
  created_at: "2026-11-02T09:00:00Z",
  style: {},
  use_assessment: false,
  ...prefs,
});

/** Lea chose Dark, Large and German; Ana never chose; Ben chose Light and German; staff, Dark. */
const DATA: MiraData = {
  users: [
    account("lea", "lea@example.com", { theme: "dark", text_size: "large", reply_language: "de" }),
    account("ana", "ana@example.com", { theme: null, text_size: null, reply_language: null }),
    account("ben", "ben@example.com", { theme: "light", text_size: null, reply_language: "de" }),
    account("staff", "eman@loveiq.org", {
      theme: "dark",
      text_size: "small",
      reply_language: "bs",
    }),
  ],
  events: [
    ev("theme_changed", { user: "lea" }, "2026-12-02T10:00:00Z"),
    ev("theme_changed", { user: "ben" }, "2026-12-08T10:00:00Z"),
    ev("text_size_changed", { user: "lea" }, "2026-12-08T11:00:00Z"),
    ev("reply_language_changed", { user: "ben" }, "2026-12-09T12:00:00Z"),
    ev("theme_changed", { user: "staff" }, "2026-12-08T10:00:00Z"),
    // After the range's last day: not counted.
    ev("theme_changed", { user: "lea" }, "2026-12-12T10:00:00Z"),
  ],
  nudges: [],
  bodyChecks: [],
  withResult: new Set(),
};

function page(data: MiraData = DATA): MiraPayload {
  return buildMiraPage({
    data,
    filters: parseFilters({ period: "custom", from: "2026-12-05", to: "2026-12-11" }, TODAY),
    today: TODAY,
    now: new Date(`${TODAY}T12:00:00Z`),
  });
}

describe("AP › Mira › Settings", () => {
  it("shares today's accounts out by their choices, counting never-chosen as the default and leaving the team out", () => {
    const { settings } = page();
    expect(settings.accounts).toBe(3);
    const n = (rows: typeof settings.theme) => rows.map((r) => [r.label, r.n]);
    expect(n(settings.theme)).toEqual([
      ["System (the default)", 1],
      ["Light", 1],
      ["Dark", 1],
    ]);
    expect(n(settings.textSize)).toEqual([
      ["Default", 2],
      ["Small", 0],
      ["Large", 1],
    ]);
    // Only languages someone chose; Bosnian was the team's.
    expect(n(settings.replyLanguage)).toEqual([
      ["Match my messages (the default)", 1],
      ["German", 2],
    ]);
    expect(settings.theme[2]!.share).toBeCloseTo(1 / 3);
  });

  it("counts the changes in each of the 8 weeks to the range's end, none before Mira's first record", () => {
    const { weeks } = page().settings;
    // Her first record here is 2 Dec: a week that ends before it is no week of zeros.
    expect(weeks.map((w) => w.week)).toEqual(["2026-11-30", "2026-12-07"]);
    expect(weeks.at(-2)).toEqual({ week: "2026-11-30", theme: 1, textSize: 0, replyLanguage: 0 });
    expect(weeks.at(-1)).toEqual({ week: "2026-12-07", theme: 1, textSize: 1, replyLanguage: 1 });
    // A first record after Settings' first week starts the weeks at its own (8 Dec here).
    const later = page({
      ...DATA,
      events: DATA.events.filter((e) => e.at >= Date.parse("2026-12-07")),
    });
    expect(later.settings.weeks.map((w) => w.week)).toEqual(["2026-12-07"]);
  });

  it("shows the card on the page", () => {
    view.payload = page();
    render(<ApMira />);
    const card = screen.getByRole("heading", { name: "Settings" }).closest("section")!;
    expect(within(card).getByText("German")).toBeInTheDocument();
    expect(within(card).getByText("Match my messages (the default)")).toBeInTheDocument();
    const week = within(card).getAllByRole("row").at(-1)!;
    expect(
      within(week)
        .getAllByRole("cell")
        .map((c) => c.textContent)
    ).toEqual(["1", "1", "1"]);
    expect(card).toHaveTextContent("today’s 3 signed-up accounts");
  });
});
