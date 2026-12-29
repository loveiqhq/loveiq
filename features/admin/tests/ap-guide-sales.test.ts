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

// The guides (guide_purchase), sold from 11 Dec 2026: their buyers take no survey, so AP reads
// them apart from ap_facts.
describe("AP · the guides' sales", () => {
  it("reads each sale on the Berlin day it was paid, the refunds apart, and the checkouts opened", async () => {
    mockFetchAllRows.mockResolvedValue([
      // Paid at 00:30 Berlin on 12 Dec, opened at 00:20.
      {
        guide: "body_confidence",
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
        guide: "body_confidence",
        status: "paid",
        amount_cents: 200,
        paid_at: "2026-12-12T09:00:00Z",
        created_at: "2026-12-10T09:00:00Z",
      },
      // Paid in the range, refunded since: out of the sales, one refund.
      {
        guide: "body_confidence",
        status: "refunded",
        amount_cents: 399,
        paid_at: "2026-12-12T10:00:00Z",
        created_at: "2026-12-12T09:55:00Z",
      },
      // Refunded before anything confirmed it: never paid.
      {
        guide: "body_confidence",
        status: "refunded",
        amount_cents: null,
        paid_at: null,
        created_at: "2026-12-12T11:00:00Z",
      },
      // A code that took it to €0: no sale.
      {
        guide: "body_confidence",
        status: "paid",
        amount_cents: 0,
        paid_at: "2026-12-12T12:00:00Z",
        created_at: "2026-12-12T11:59:00Z",
      },
      {
        guide: "body_confidence",
        status: "expired",
        amount_cents: null,
        paid_at: null,
        created_at: "2026-12-12T13:00:00Z",
      },
      {
        guide: "body_confidence",
        status: "pending",
        amount_cents: null,
        paid_at: null,
        created_at: "2026-12-12T14:00:00Z",
      },
      // Paid and opened at 22:30 Berlin on 11 Dec: the day before the range.
      {
        guide: "body_confidence",
        status: "paid",
        amount_cents: 399,
        paid_at: "2026-12-11T21:30:00Z",
        created_at: "2026-12-11T21:29:00Z",
      },
    ]);
    expect(await readGuideSales("2026-12-12", "2026-12-12")).toEqual({
      sales: [
        { guide: "body_confidence", day: "2026-12-12", amount: 3.99 },
        { guide: "body_confidence", day: "2026-12-12", amount: 2 },
      ],
      refunds: [{ guide: "body_confidence", day: "2026-12-12", amount: 3.99 }],
      guides: {
        body_confidence: {
          checkouts: 6,
          // Each sale by its own tracker: one from email 4, one with none.
          sources: [
            { source: "Direct / untagged", sales: 1 },
            { source: "Email 4 · Body Confidence Guide", sales: 1 },
          ],
        },
      },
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
    expect(path).toContain("select=guide,");
    expect(GUIDE_ON_SALE_FROM).toBe("2026-12-11");
  });

  it("keeps the guides apart, a later one from its first checkout on", async () => {
    const row = (guide: string, status: string, at: string) => ({
      guide,
      status,
      amount_cents: status === "paid" ? 399 : null,
      paid_at: status === "paid" ? at : null,
      created_at: at,
      utm_tracker: null,
    });
    const rows = [row("body_confidence", "paid", "2027-01-04T09:00:00Z")];
    mockFetchAllRows.mockResolvedValue(rows);
    // Nobody has opened a checkout of the second guide yet: there is nothing of it to show.
    expect(Object.keys((await readGuideSales("2027-01-04", "2027-01-05"))!.guides)).toEqual([
      "body_confidence",
    ]);
    // One opened the day before the range: on sale, with none in the range itself.
    rows.push(row("novelty_play", "expired", "2027-01-03T09:00:00Z"));
    expect((await readGuideSales("2027-01-04", "2027-01-05"))!.guides.novelty_play).toEqual({
      checkouts: 0,
      sources: [],
    });
    rows.push(row("novelty_play", "paid", "2027-01-05T09:00:00Z"));
    expect(await readGuideSales("2027-01-04", "2027-01-05")).toEqual({
      sales: [
        { guide: "body_confidence", day: "2027-01-04", amount: 3.99 },
        { guide: "novelty_play", day: "2027-01-05", amount: 3.99 },
      ],
      refunds: [],
      guides: {
        body_confidence: { checkouts: 1, sources: [{ source: "Direct / untagged", sales: 1 }] },
        novelty_play: { checkouts: 1, sources: [{ source: "Direct / untagged", sales: 1 }] },
      },
    });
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
    // Sold in the Libido Blueprint's report, whatever brought the reader to that test. Another
    // button names no source.
    expect(guideSource(t({ utm_source: "google", gclid: "abc", place: "libido-report" }))).toBe(
      "Libido Blueprint report"
    );
    expect(guideSource(t({ place: "landing-card" }))).toBe("Direct / untagged");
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
