import { describe, expect, it } from "vitest";

import { fields } from "@features/admin/ui/ap/fields/focus";

/**
 * The Dashboard's info cards (AP's audit, Eman, 12 Dec 2026): what each says is true today, and
 * the funnel comparison's queries give the free survey's row that ran.
 */
const card = (k: string) => fields[k]!;
const words = (k: string) => {
  const f = card(k);
  return [f.label, f.what, f.caveat ?? "", ...f.tables.map((t) => t.watch ?? "")].join(" ");
};

describe("the Dashboard's cards (12 Dec 2026)", () => {
  it("give both free survey rows in the funnel comparison's queries", () => {
    for (const k of ["focus.fc-visitors", "focus.fc-paying", "focus.fc-v2p", "focus.fc-refund"]) {
      expect(card(k).query.text, k).toContain("'Pre-unlock page after the survey'");
      expect(card(k).query.text, k).toContain("'Pay after the report'");
    }
    expect(words("focus.fc-visitors")).not.toContain("Pay to start page");
  });

  it("count a €0 choice on its own, never as a pre-unlock sale", () => {
    expect(card("focus.pre-rate").label).toBe("Paid pre-unlock rate");
    const free = card("focus.pre-free");
    expect(free.label).toBe("Chose €0");
    expect(free.query.text).toContain("p.metadata->>'priceOption' = 'free'");
    expect(free.query.text).toContain("p.metadata->>'gifted' IS NULL");
    expect(card("focus.chart-pre-unlock").query.text).toContain("AS chose_free_pct");
    // The report's pre-unlock page is on since 27 Oct 2026: never "switched off".
    for (const k of ["focus.chart-pre-unlock", "focus.pre-rate", "focus.rev-per-pre"])
      expect(words(k), k).not.toMatch(/switched off|€1\.99, unless a code/);
  });

  it("write what the page shows: one decimal, the visit log's every public page, no running price test", () => {
    for (const k of ["focus.start-cvr", "focus.pre-rate", "focus.pre-free"])
      expect(words(k), k).toContain("Written with one decimal");
    for (const [k] of Object.entries(fields)) expect(words(k), k).not.toContain("2 decimals");
    expect(words("focus.start-cvr")).not.toContain("the landing page turns");
    expect(words("focus.fc-visitors")).toContain("every public page");
    expect(words("focus.rev-per-full")).not.toContain("price test, so");
    expect(words("focus.fc-spend")).toContain("but not to the cent");
    for (const k of ["focus.fc-spend", "focus.fc-cpp"])
      expect(words(k), k).not.toMatch(/adds up to [^.]* to the cent/);
  });

  // The Revenue tile adds the body confidence guide's sales (11 Dec 2026); revenue per
  // submission, on its chart and the Assessments table, is the reports' alone.
  it("say revenue per submission leaves the guide's sales out, as its buyers take no survey", () => {
    expect(fields["focus.rev-per-sub"]!.caveat).toContain(
      "Report sales only: the body confidence guide's (from 11 Dec 2026) are in the Revenue tile but not here, as its buyers take no survey."
    );
  });
});
