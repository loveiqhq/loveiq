import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { buildCatalog, isListed } from "@features/admin/server/ap/catalog";
import { LIBIDO_PRIVATE_TABLES } from "@features/libido-blueprint/server/store";
import { visitSource } from "@features/admin/server/ap/facts";
import { fillRange } from "@features/admin/ui/ap/field-info";
import { FIELDS } from "@features/admin/ui/ap/fields";
import { fields as PTS_FIELDS } from "@features/admin/ui/ap/fields/pay-to-start";

const ROOT = join(__dirname, "..");
const files = (dir: string): string[] =>
  readdirSync(join(ROOT, dir))
    .filter((f) => /\.tsx?$/.test(f))
    .map((f) => join(ROOT, dir, f));

/** Every field key written out in AP's pages and builders. */
function keysInSource(): Set<string> {
  const keys = new Set<string>();
  const pattern =
    /(?:\bk=|\binfo=|\binfo:\s*|\binfoKey:\s*|\bk:\s*)["'`]([a-z]+\.[A-Za-z0-9_.-]+)["'`]/g;
  for (const f of [...files("ui/ap"), ...files("server/ap")]) {
    const src = readFileSync(f, "utf8");
    for (const m of src.matchAll(pattern)) keys.add(m[1]!);
  }
  return keys;
}

describe("the field info cards", () => {
  it("define every field a page names", () => {
    const missing = [...keysInSource()].filter((k) => !FIELDS[k]);
    expect(missing).toEqual([]);
  });

  it("leave the team out as the pages do: its accounts from ap_team_user, never by address alone", () => {
    // An @loveiq.org address or the team's 100% test code (Eman, 24 Oct 2026); a buyer's own
    // address (customer_email) is all a checkout without an account has.
    const byAddress = Object.entries(FIELDS)
      .filter(
        ([, d]) => d.query.lang === "SQL" && /(?<!customer_)email ~\* '@loveiq/.test(d.query.text)
      )
      .map(([k]) => k);
    expect(byAddress).toEqual([]);
    const team = Object.values(FIELDS).filter((d) => /\bap_team_user\b/.test(d.query.text));
    expect(team.length).toBeGreaterThan(40);
  });

  it("say what each field means, how it is counted, its formula, its tables and its query", () => {
    for (const [k, d] of Object.entries(FIELDS)) {
      const where = `${k}: `;
      expect(where + d.label.trim()).not.toBe(where);
      expect(d.what.length, where + "what").toBeGreaterThan(20);
      expect(d.stat.trim(), where + "stat").not.toBe("");
      expect(d.per.trim(), where + "per").not.toBe("");
      expect(d.formula.num.trim(), where + "formula").not.toBe("");
      expect(d.tables.length, where + "tables").toBeGreaterThan(0);
      for (const t of d.tables) {
        expect(t.columns.trim(), where + t.table).not.toBe("");
        expect(t.filters.trim(), where + t.table).not.toBe("");
      }
      expect(d.query.text.trim().length, where + "query").toBeGreaterThan(20);
      for (const r of d.related ?? []) expect(FIELDS[r], `${k} → ${r}`).toBeDefined();
    }
  });

  // AP audit, 12 Dec 2026: 14 cards named Google Ads' landing_page_view, which neither the catalog
  // nor the explorer has, so their "Open in catalog" and "Run in explorer" went nowhere. Every
  // table a card names outside the production database is one the catalog lists.
  it("name only tables the catalog lists, outside the production database too", () => {
    const listed = new Set(buildCatalog([], []).map((t) => `${t.source}.${t.name}`));
    const unlisted = Object.entries(FIELDS).flatMap(([k, d]) =>
      d.tables
        .filter((t) => t.source !== "production" && !listed.has(`${t.source}.${t.table}`))
        .map((t) => `${k}: ${t.source}.${t.table}`)
    );
    expect(unlisted).toEqual([]);
  });

  // Round 4, 13 Dec 2026: the survey's "Sheets in the survey" card named system_flags, which the
  // catalog leaves out; its links opened other tables without a word. A
  // production table a card names is one the catalog lists, or the card says it isn't.
  it("name only production tables the catalog lists, or say a table isn't there", () => {
    const unlisted = Object.entries(FIELDS).flatMap(([k, d]) =>
      d.tables
        .filter((t) => t.source === "production" && !isListed(t.table) && !t.unlisted)
        .map((t) => `${k}: ${t.table}`)
    );
    expect(unlisted).toEqual([]);
    // The switches are the one table the catalog leaves out: a card may say only it isn't there.
    const said = Object.values(FIELDS).flatMap((d) => d.tables.filter((t) => t.unlisted));
    expect([...new Set(said.map((t) => t.table))]).toEqual(["system_flags"]);
  });

  // What the copies leave out (LIBIDO_PRIVATE_TABLES) isn't shown here by that alone.
  it("lists a private table of the Libido Blueprint only by name", () => {
    const kept = LIBIDO_PRIVATE_TABLES as Set<string>;
    expect([...kept].filter(isListed)).toEqual([
      "libido_blueprint_response",
      "libido_blueprint_contact",
      "libido_blueprint_request",
      "libido_blueprint_step",
    ]);
    kept.add("libido_blueprint_new");
    const listed = isListed("libido_blueprint_new");
    kept.delete("libido_blueprint_new");
    expect(listed).toBe(false);
  });

  it("name each table once", () => {
    for (const [k, d] of Object.entries(FIELDS)) {
      const names = d.tables.map((t) => `${t.source}.${t.table}`);
      expect(names.length, k).toBe(new Set(names).size);
    }
  });

  it("write the range into a query as its language takes a day", () => {
    const fill = (text: string, lang: "SQL" | "HogQL" | "GAQL") =>
      fillRange(text, "2026-09-21", "2026-10-20", lang, ["a1", "b2"]);
    expect(fill("day between :from and :to and (date :to) + 1", "SQL")).toBe(
      "day between DATE '2026-09-21' and DATE '2026-10-20' and (date '2026-10-20') + 1"
    );
    expect(
      fill("toDateTime(:from, 'Europe/Berlin') AND $session_id IN :team_visits", "HogQL")
    ).toBe("toDateTime('2026-09-21', 'Europe/Berlin') AND $session_id IN ('a1', 'b2')");
    expect(fill("segments.date BETWEEN :from AND :to", "GAQL")).toBe(
      "segments.date BETWEEN '2026-09-21' AND '2026-10-20'"
    );
    expect(fill("toDateTime(':from 00:00:00', 'Europe/Berlin')", "HogQL")).toBe(
      "toDateTime('2026-09-21 00:00:00', 'Europe/Berlin')"
    );
    // The question the page shows; an id that isn't one is never written into a query.
    const ask = (q: string) =>
      fillRange("sq.frontend_qid = :question", "2026-09-21", "2026-10-20", "SQL", [], undefined, q);
    expect(ask("01002")).toBe("sq.frontend_qid = '01002'");
    expect(ask("16016a")).toBe("sq.frontend_qid = '16016a'");
    expect(ask("1' or '1")).toBe("sq.frontend_qid = :question");
    // A query in parts fills each in its own language; no team visits is an empty list.
    expect(
      fillRange(
        "-- Part 1, production (SQL): a\nday = :from;\n-- Part 2, PostHog (HogQL): b\nd = :from AND s IN :team_visits",
        "2026-09-21",
        "2026-10-20"
      )
    ).toBe(
      "-- Part 1, production (SQL): a\nday = DATE '2026-09-21';\n-- Part 2, PostHog (HogQL): b\nd = '2026-09-21' AND s IN ('')"
    );
  });

  it("leave nothing in a query for the reader to fill in, but part 1's result", () => {
    for (const [k, d] of Object.entries(FIELDS)) {
      // A card that counts the question the page shows is opened with it (Info's question).
      const left = fillRange(
        d.query.text,
        "2026-09-21",
        "2026-10-20",
        d.query.lang,
        [],
        undefined,
        "01002"
      ).match(/(?<![:\w]):[a-z_]{2,}\b/g);
      // Its part 2 reads the visits part 1 returns (production's, which PostHog can't read).
      expect([...new Set(left)], k).toEqual(k === "assessment.nr-per-visit" ? [":visits"] : []);
    }
  });

  it("never print a person's address or a secret in a query", () => {
    for (const [k, d] of Object.entries(FIELDS)) {
      expect(d.query.text, k).not.toMatch(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[a-z]{2,}/);
      expect(d.query.text, k).not.toMatch(/sk_live|sk_test|whsec_|eyJhbGci/);
    }
  });
});

// Marcus, 9 Dec 2026: a picker's exit page has "Unlock for €0" (place exit_zero), released with
// the own-amount box on 11 Dec 2026 at 22:24 (its first press 22:50). The page counts it on the
// exit page (any exit_ place); the card's query must say the same.
describe("Pressed Unlock's card, with the exit page's €0 button", () => {
  it("counts “Unlock for €0” on the exit page's line, as the page does, and says so", () => {
    const card = FIELDS["pts.step-pressed"]!;
    expect(card.query.text).toContain(
      "a.metadata->>'place' IN ('exit_card', 'exit_sticky', 'exit_zero')) AS on_the_exit_page"
    );
    expect(card.what).toContain("“Unlock for €0”");
    expect(card.what).toContain("since its release on 11 Dec 2026, 22:24");
    expect(card.what).not.toContain("9 Dec 2026");
  });
});

describe("Funnel and paywall's cards (review, 23 Nov 2026)", () => {
  it("map the queries' four funnels to the two the page shows, on every card", () => {
    const cards = Object.entries(PTS_FIELDS);
    expect(cards.length).toBeGreaterThan(20);
    for (const [key, card] of cards) {
      expect(card.caveat, key).toContain(
        "Where the query names Pay after the report, that is Before the paywall here"
      );
      // The week chart draws the range's own weeks: its card never claims 1–22 Oct.
      if (key === "pts.weeks") expect(card.caveat).not.toContain("1–22 Oct");
      else expect(card.caveat, key).toContain("read over 1–22 Oct 2026 whatever the range");
    }
  });
});

// Round 4's numbers check (13 Dec 2026): the card filed utm_source=loveiq_email under Referral.
describe("Visitors per source's card (assessment.src-visitors)", () => {
  it("sorts each tagged visit as the page's visitSource does, loveiq_email under Email", () => {
    const text = FIELDS["assessment.src-visitors"]!.query.text;
    const tagged = /tagged as \(([\s\S]*?)\n\),/.exec(text)![1]!;
    const lists = [...tagged.matchAll(/in \(([^)]*)\) then '([^']+)'/g)].map(
      ([, names, label]) => ({
        label: label!,
        names: names!.split(",").map((s) => s.trim().replace(/^'|'$/g, "")),
      })
    );
    const want: Record<string, string> = {
      "AI assistants": "ai",
      Email: "email",
      Social: "social",
    };
    expect(lists.map((l) => l.label)).toEqual(["AI assistants", "Email", "Social"]);
    for (const { label, names } of lists)
      for (const n of names) expect(visitSource(n), `${label}: ${n}`).toBe(want[label]);
    expect(lists.find((l) => l.label === "Email")!.names).toContain("loveiq_email");
  });
});
