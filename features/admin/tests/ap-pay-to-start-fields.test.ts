import { describe, expect, it } from "vitest";

import { fields } from "@features/admin/ui/ap/fields/pay-to-start";

/**
 * The Funnel and paywall page's info cards (AP's audit, Eman, 12 Dec 2026): their queries give the
 * two free funnels the page shows, the pre-unlock page's steps included, never pay to start's
 * retired rows; and their words say what is true today.
 */
const card = (k: string) => fields[k]!;
const GATE = "'Pre-unlock page after the survey'";

describe("Funnel and paywall's cards (12 Dec 2026)", () => {
  it("give the pre-unlock page's own steps and weeks, as the page counts them", () => {
    const steps = card("pts.step-opened").query.text;
    for (const step of ["Visits", "Survey finished", "Paid", "Unlocked for €0", "Report opened"])
      expect(steps, step).toContain(`${GATE}, '${step}'`);
    expect(steps).toContain(
      `${GATE}, 'Bought the full report', count(*) FILTER (WHERE bought_full)`
    );
    // The page opens the report only after paying or unlocking for €0: a session, nothing else.
    expect(steps).toContain("count(*) FILTER (WHERE session) FROM free_steps WHERE gate");
    expect(card("pts.weeks").query.text).toContain(GATE);
    expect(card("pts.completions").query.text).toContain(GATE);
    // The starts are split day by day as the page splits them.
    const started = card("pts.step-started").query.text;
    expect(started).toContain("AS before_the_paywall");
    expect(started).toContain("* coalesce(g.gate, 0))) AS pre_unlock_page");
    expect(card("pts.step-free").query.text).toBe(steps);
  });

  it("keep pay to start's retired rows out of the queries, and never call it paused", () => {
    for (const [k, f] of Object.entries(fields)) {
      expect(f.query.text, k).not.toContain("Pay to start · €29.99");
      expect(f.query.text, k).not.toContain("pts_visits");
      expect([f.what, f.caveat ?? ""].join(" "), k).not.toMatch(/paused/i);
    }
  });

  it("say what the visit log and Google's landing pages give, and the market's latest figures", () => {
    const cards = Object.values(fields)
      .map((f) => [f.what, f.caveat ?? ""].join(" "))
      .join(" ");
    const all = [
      cards,
      ...Object.values(fields).flatMap((f) => f.tables.map((t) => t.watch ?? "")),
    ].join(" ");
    // Google's cost by landing page is €1.68 short of the account's over 12 Nov – 11 Dec 2026.
    expect(cards).not.toMatch(/adds up to [^.]* to the cent/);
    expect(card("pts.spend").caveat).toContain("but not to the cent");
    expect(all).not.toMatch(/landing pages'? visitors|every other landing page/);
    expect(card("pts.visits").what).toContain("every public page but pay to start's");
    // Littledata's page moved and published December's medians (12 Dec 2026).
    expect(card("pts.step-paid").caveat).toContain("46% of checkouts and 1.4% of visits");
    expect(card("pts.step-paid").caveat).toContain("7 Sep – 5 Dec 2026");
    expect(all).not.toContain("433 Shopify stores");
  });
});
