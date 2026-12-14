import { beforeEach, describe, expect, it, vi } from "vitest";

const mockFetchAllRows = vi.fn();
vi.mock("@features/admin/server/supabase", () => ({
  supabaseFetch: vi.fn(),
  fetchAllRows: (...args: unknown[]) => mockFetchAllRows(...args),
  countRows: vi.fn(),
  POSTGREST_MAX_ROWS: 1000,
}));

import {
  GUIDE_ON_SALE_FROM,
  guideSource,
  readGuideSales,
} from "@features/admin/server/ap/guide-sales";

beforeEach(() => mockFetchAllRows.mockReset());

// The body confidence guide (guide_purchase), sold from 11 Dec 2026: its buyers take no survey,
// so AP reads it apart from ap_facts.
describe("AP · the body confidence guide's sales", () => {
  it("reads each sale on the Berlin day it was paid, the refunds apart, and the checkouts opened", async () => {
    mockFetchAllRows.mockResolvedValue([
      // Paid at 00:30 Berlin on 12 Dec, opened at 00:20.
      {
        status: "paid",
        amount_cents: 399,
        paid_at: "2026-12-11T23:30:00Z",
        created_at: "2026-12-11T23:20:00Z",
        // From newsletter email 4's button.
        utm_tracker:
          '{"utm_source":"email","utm_medium":"newsletter","utm_campaign":"nl_loveiq_4","utm_content":"main"}',
      },
      // Opened two days before, paid on a new session in the range: a sale, no checkout of it.
      {
        status: "paid",
        amount_cents: 200,
        paid_at: "2026-12-12T09:00:00Z",
        created_at: "2026-12-10T09:00:00Z",
      },
      // Paid in the range, refunded since: out of the sales, one refund.
      {
        status: "refunded",
        amount_cents: 399,
        paid_at: "2026-12-12T10:00:00Z",
        created_at: "2026-12-12T09:55:00Z",
      },
      // Refunded before anything confirmed it: never paid.
      { status: "refunded", amount_cents: null, paid_at: null, created_at: "2026-12-12T11:00:00Z" },
      // A code that took it to €0: no sale.
      {
        status: "paid",
        amount_cents: 0,
        paid_at: "2026-12-12T12:00:00Z",
        created_at: "2026-12-12T11:59:00Z",
      },
      { status: "expired", amount_cents: null, paid_at: null, created_at: "2026-12-12T13:00:00Z" },
      { status: "pending", amount_cents: null, paid_at: null, created_at: "2026-12-12T14:00:00Z" },
      // Paid and opened at 22:30 Berlin on 11 Dec: the day before the range.
      {
        status: "paid",
        amount_cents: 399,
        paid_at: "2026-12-11T21:30:00Z",
        created_at: "2026-12-11T21:29:00Z",
      },
    ]);
    expect(await readGuideSales("2026-12-12", "2026-12-12")).toEqual({
      sales: [
        { day: "2026-12-12", amount: 3.99 },
        { day: "2026-12-12", amount: 2 },
      ],
      refunds: [{ day: "2026-12-12", amount: 3.99 }],
      checkouts: 6,
      // Each sale by its own tracker: one from email 4, one with none.
      sources: [
        { source: "Direct / untagged", sales: 1 },
        { source: "Email 4 · Body Confidence Guide", sales: 1 },
      ],
    });
    const path = decodeURIComponent(mockFetchAllRows.mock.calls[0]![0] as string);
    expect(path).toMatch(/^\/rest\/v1\/guide_purchase\?/);
    // A staff address's paid test and a click that never reached Stripe stay out.
    expect(path).toContain("is_test=is.false");
    expect(path).toContain("stripe_session_id=not.is.null");
    // Every checkout opened before the range ends (Berlin midnight after 12 Dec).
    expect(path).toContain("created_at=lt.2026-12-12T23:00:00.000Z");
    expect(path).toContain("order=id.asc");
    expect(path).toContain("utm_tracker");
    expect(GUIDE_ON_SALE_FROM).toBe("2026-12-11");
  });

  it("names where each buyer came from: a newsletter issue by its name, else the source AP reads", () => {
    const t = (o: Record<string, string>) => JSON.stringify(o);
    expect(
      guideSource(
        t({
          utm_source: "email",
          utm_medium: "newsletter",
          utm_campaign: "nl_loveiq_4",
          utm_content: "main",
        })
      )
    ).toBe("Email 4 · Body Confidence Guide");
    // Another email's link, an ad click, a search engine's referral.
    expect(
      guideSource(t({ utm_source: "email", utm_medium: "nurture", utm_campaign: "54h_no_unlock" }))
    ).toBe("Email");
    expect(guideSource(t({ utm_source: "google", utm_medium: "cpc", gclid: "abc" }))).toBe(
      "Google Ads"
    );
    expect(guideSource(t({ referrer_host: "www.google.com" }))).toBe("Organic search");
    // No tracker, or one that can't be read: untagged.
    expect(guideSource(null)).toBe("Direct / untagged");
    expect(guideSource("{not json")).toBe("Direct / untagged");
    // Our own probes are never a source.
    expect(guideSource(t({ utm_medium: "probe" }))).toBe("Not recorded");
  });

  it("is null when the read fails, never an empty range", async () => {
    mockFetchAllRows.mockResolvedValue(null);
    expect(await readGuideSales("2026-12-12", "2026-12-12")).toBeNull();
  });
});
