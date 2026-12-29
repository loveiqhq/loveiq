import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mockVerifyAdminSession = vi.fn();
vi.mock("@features/admin/server/auth", () => ({
  verifyAdminSession: (...args: unknown[]) => mockVerifyAdminSession(...(args as [])),
}));
vi.mock("@shared/http/ratelimit", () => ({
  checkRateLimit: vi.fn().mockResolvedValue({ allowed: true, remaining: 29, resetAt: new Date() }),
  getClientIp: vi.fn().mockReturnValue("127.0.0.1"),
}));
vi.mock("@shared/http/csrf", () => ({ verifyCsrfToken: vi.fn().mockResolvedValue(true) }));
vi.mock("@features/admin/server/audit", () => ({
  logAdminAction: vi.fn().mockResolvedValue(undefined),
}));
const mockSupabaseFetch = vi.fn();
vi.mock("@features/admin/server/supabase", () => ({
  supabaseFetch: (...args: unknown[]) => mockSupabaseFetch(...args),
}));
vi.mock("@shared/observability/slack", () => ({
  notifySlack: vi.fn().mockResolvedValue(undefined),
  escapeSlack: (value: string) => value,
  maskEmail: (value: string) => value,
}));
vi.mock("@shared/observability/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { notifySlack } from "@shared/observability/slack";
import { PATCH } from "@/app/api/admin/system-flags/route";

const toggle = (key: string, enabled?: boolean) =>
  PATCH(
    new Request("http://localhost/api/admin/system-flags", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ key, enabled }),
    })
  );

beforeEach(() => {
  vi.clearAllMocks();
  mockVerifyAdminSession.mockResolvedValue({ email: "admin@loveiq.org", role: "admin" });
  mockSupabaseFetch.mockImplementation(async (path: string) => ({
    ok: true,
    json: async () => [{ key: decodeURIComponent(path.split("key=eq.")[1] ?? ""), enabled: false }],
  }));
});

describe("the pre-unlock switches in the admin panel", () => {
  it.each(["report_initial_unlock_gate", "initial_unlock_gift_email"])(
    "%s can be switched off (and on) by an admin",
    async (key) => {
      const off = await toggle(key, false);
      expect(off.status).toBe(200);
      expect(await off.json()).toMatchObject({ ok: true, flag: { key } });
      const on = await toggle(key, true);
      expect(on.status).toBe(200);
    }
  );

  it("still refuses a flag it doesn't know", async () => {
    const response = await toggle("made_up_flag", true);
    expect(response.status).toBe(400);
  });
});

/**
 * The two tests LoveIQ Sync cleared on 26 Nov 2026: Survey 2.0 and Choose your price. Each
 * changes what readers see, so each can be switched off with an admin session, not only by SQL.
 */
describe("the switches of the tests that went live on 26 Nov", () => {
  it.each(["survey_2", "report_gate_choose_price"])(
    "%s can be switched off (and on) by an admin",
    async (key) => {
      const off = await toggle(key, false);
      expect(off.status).toBe(200);
      expect(await off.json()).toMatchObject({ ok: true, flag: { key } });
      const on = await toggle(key, true);
      expect(on.status).toBe(200);
    }
  );
});

/**
 * The short guide for every survey run (Mark, 8 Dec 2026): it changes what every survey taker sees
 * first, so it is turned on and off with an admin session once its row exists (20261208150000).
 */
describe("the short guide's switch", () => {
  it("survey_guide_all can be switched on (and off) by an admin", async () => {
    const on = await toggle("survey_guide_all", true);
    expect(on.status).toBe(200);
    expect(await on.json()).toMatchObject({ ok: true, flag: { key: "survey_guide_all" } });
    const off = await toggle("survey_guide_all", false);
    expect(off.status).toBe(200);
  });
});

/**
 * The premium survey upsell at question 31 (Mark's card, 9 Dec 2026): it changes what every
 * survey taker sees halfway, so it is turned on and off with an admin session once its row exists
 * (20261213010000).
 */
describe("the premium survey upsell's switch", () => {
  it("survey_sheet_upsell can be switched on (and off) by an admin", async () => {
    const on = await toggle("survey_sheet_upsell", true);
    expect(on.status).toBe(200);
    expect(await on.json()).toMatchObject({ ok: true, flag: { key: "survey_sheet_upsell" } });
    const off = await toggle("survey_sheet_upsell", false);
    expect(off.status).toBe(200);
  });
});

/** AP's "Leave now" (Eman, 24 Dec 2026): the switch stays as it is, only its time moves. */
describe("asking the Meet bot to leave", () => {
  it("moves the switch's time and not its value, and tells ops what was asked", async () => {
    const res = await toggle("meet_bot");
    expect(res.status).toBe(200);
    const patch = mockSupabaseFetch.mock.calls.find(([, init]) => init?.method === "PATCH");
    const row = JSON.parse(String(patch?.[1]?.body));
    expect(row).toMatchObject({ updated_by: "admin@loveiq.org" });
    expect(row).toHaveProperty("updated_at");
    expect(row).not.toHaveProperty("enabled");
    expect(vi.mocked(notifySlack).mock.calls[0]?.[0].text).toMatch(/asked to leave/);
  });

  it("still needs a value for every other switch", async () => {
    expect((await toggle("survey_2")).status).toBe(400);
  });
});

/**
 * Mark's A/B test of Survey 2.0's last questions (card "New Survey 2.0 iteration"): it changes
 * what every new Survey 2.0 run asks last, so it is turned on and off with an admin session once
 * its row exists (20261218120000). Eman turns it on from the admin page, so AP starts the test's
 * count at that minute.
 */
describe("the switch of the test of Survey 2.0's last questions", () => {
  it("survey_2_details can be switched on (and off) by an admin", async () => {
    const on = await toggle("survey_2_details", true);
    expect(on.status).toBe(200);
    expect(await on.json()).toMatchObject({ ok: true, flag: { key: "survey_2_details" } });
    const off = await toggle("survey_2_details", false);
    expect(off.status).toBe(200);
  });
});

/**
 * Mark's six micro-rewards in Survey 2.0 (card "Six micro-rewards in survey"): they change what
 * half of every new Survey 2.0 run sees, so they are turned on and off with an admin session once
 * their row exists (20261219120000). Eman turns the switch on from the admin page, so AP starts
 * the test's count at that minute.
 */
describe("the micro-rewards switch", () => {
  it("survey_2_micro_rewards can be switched on (and off) by an admin", async () => {
    const on = await toggle("survey_2_micro_rewards", true);
    expect(on.status).toBe(200);
    expect(await on.json()).toMatchObject({ ok: true, flag: { key: "survey_2_micro_rewards" } });
    const off = await toggle("survey_2_micro_rewards", false);
    expect(off.status).toBe(200);
  });
});

/**
 * Mark's card "Skip the Landing Page": half of the people who arrive go straight to the survey, so
 * the switch starts and stops the test with no deploy. The admin only turns a switch that has a
 * row, so the migration that seeds it (off) is part of the switch.
 */
describe("the skip-the-landing-page switch", () => {
  it("landing_skip_test can be switched on (and off) by an admin", async () => {
    const on = await toggle("landing_skip_test", true);
    expect(on.status).toBe(200);
    expect(await on.json()).toMatchObject({ ok: true, flag: { key: "landing_skip_test" } });
    const off = await toggle("landing_skip_test", false);
    expect(off.status).toBe(200);
  });

  it("is seeded off, under the name the code reads", () => {
    const sql = readFileSync("supabase/migrations/20261230120000_landing_skip_test.sql", "utf8");
    expect(sql).toMatch(/\('landing_skip_test', false,/);
  });
});
