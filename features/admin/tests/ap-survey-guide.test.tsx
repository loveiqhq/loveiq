// @vitest-environment jsdom
/**
 * The short guide in AP-Analytics: three cards and its consent, read by their own function
 * (ap_guide_facts) as ap_facts reads the intro, and taken out of the intro's consent row, which
 * ap_facts counts for every visitor. Its four headline figures sit beside the intro's, and the
 * section says since when every run sees it (survey_guide_all, Mark 8 Dec 2026).
 */
import { readFileSync } from "node:fs";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Table } from "@features/admin/server/ap/common";
import type { IntroFact } from "@features/admin/server/ap/facts";
import { parseFilters } from "@features/admin/server/ap/filters";
import { fmt } from "@features/admin/server/ap/format";
import { parseGuideFacts } from "@features/admin/server/ap/guide";
import { buildSurveyPage, guideCompareRange } from "@features/admin/server/ap/survey-page";
import { FIELDS } from "@features/admin/ui/ap/fields";

import { factsFixture } from "./ap-fixtures";

const MIGRATION = "supabase/migrations/20261123140000_ap_guide_facts.sql";
const ROLLBACK = "supabase/rollbacks/20261123140000_ap_guide_facts_down.sql";
const DAY = "2026-11-24";

const fact = (step: string, over: Partial<IntroFact> = {}): IntroFact => ({
  day: DAY,
  step,
  n: 0,
  ms: [],
  skipped: 0,
  wentOn: 0,
  left: 0,
  direct: 0,
  ...over,
});

// A day with both: 10 visitors saw the intro, 8 of them reached the consent; 20 saw the guide,
// 12 of them reached the consent; 3 came straight from the landing card.
const intro: IntroFact[] = [
  fact("intro_view", { n: 10, wentOn: 9, left: 1, ms: [4000] }),
  fact("intro_slide_1", { n: 9, wentOn: 9, ms: [5000] }),
  fact("intro_slide_2", { n: 9, wentOn: 9, ms: [5000] }),
  fact("intro_slide_3", { n: 9, wentOn: 8, left: 1, ms: [5000] }),
  fact("intro_slide_4", { n: 8, wentOn: 8, ms: [6000] }),
  // ap_facts: every consent viewer, the guide's 12 and the landing card's 3 counted as direct.
  fact("consent_view", {
    n: 23,
    wentOn: 19,
    left: 4,
    direct: 15,
    ms: [1000, 2000, 3000, 9000, 9000, 9000],
  }),
  fact("consent_back", { n: 2 }),
  fact("survey_engine_mount", { n: 22 }),
];
const guide: IntroFact[] = [
  fact("guide_card_1", { n: 20, wentOn: 16, left: 2, ms: [7000, 9000] }),
  fact("guide_skip_1", { n: 2 }),
  fact("guide_card_2", { n: 16, wentOn: 13, left: 2, ms: [6000] }),
  fact("guide_back_2", { n: 1 }),
  fact("guide_card_3", { n: 14, wentOn: 12, left: 1, ms: [5000] }),
  fact("guide_skip_2", { n: 1 }),
  fact("consent_view", { n: 12, wentOn: 10, left: 2, ms: [9000, 9000, 9000] }),
  fact("consent_back", { n: 1 }),
  fact("survey_engine_mount", { n: 10 }),
];

const page = (
  g: IntroFact[] | null,
  opts: {
    prev?: IntroFact[] | null;
    allSince?: string | null;
    beforeAll?: { intro: IntroFact[]; guide: IntroFact[] | null } | null;
    /** The range's first day; it always ends on DAY. */
    from?: string;
  } = {}
) =>
  buildSurveyPage({
    facts: factsFixture({ from: opts.from ?? DAY, to: DAY, intro }),
    previous: null,
    benchmark: factsFixture(),
    benchmarkKind: "all",
    filters: parseFilters({ period: "custom", from: opts.from ?? DAY, to: DAY }, "2026-11-25"),
    today: "2026-11-25",
    now: new Date("2026-11-25T10:00:00Z"),
    questions: null,
    questionsError: null,
    introClicks: null,
    guide: g,
    prevGuide: opts.prev ?? null,
    guideAllSince: opts.allSince ?? null,
    beforeAll: opts.beforeAll ?? null,
  });

describe("ap_guide_facts, the guide's reader", () => {
  const sql = readFileSync(MIGRATION, "utf8");

  it("is the service role's alone, and reads only the guide's visitors", () => {
    expect(sql).toMatch(
      /CREATE OR REPLACE FUNCTION public\.ap_guide_facts\(p_from date, p_to date\)/
    );
    expect(sql).toMatch(/STABLE SECURITY DEFINER/);
    expect(sql).toMatch(/SET search_path TO 'public', 'pg_temp'/);
    expect(sql).toMatch(
      /REVOKE ALL ON FUNCTION public\.ap_guide_facts\(date, date\) FROM PUBLIC, anon, authenticated;/
    );
    expect(sql).toMatch(
      /GRANT EXECUTE ON FUNCTION public\.ap_guide_facts\(date, date\) TO service_role;/
    );
    expect(sql).toMatch(/event_type IN \('guide_card_1', 'guide_card_2', 'guide_card_3'\)/);
  });

  it("follows the intro's rules: Skip on the last card is no going on, a Back counts before question 1", () => {
    expect(sql).toMatch(/s3\.event_type = 'guide_skip_3'/);
    expect(sql).toMatch(
      /f\.event_type IN \('guide_back_2', 'guide_back_3', 'consent_back'\)[\s\S]*qb\.event_type = 'survey_engine_mount'/
    );
    expect(readFileSync(ROLLBACK, "utf8")).toMatch(
      /DROP FUNCTION IF EXISTS public\.ap_guide_facts\(date, date\);/
    );
  });

  it("is parsed into the intro's rows", () => {
    expect(
      parseGuideFacts([
        { day: DAY, step: "guide_card_1", n: 20, ms: [7000, "9000"], wentOn: 16, left: 2 },
        { day: DAY, step: "guide_skip_1", n: 2, ms: [], wentOn: 0, left: 0 },
      ])
    ).toEqual([
      fact("guide_card_1", { n: 20, ms: [7000, 9000], wentOn: 16, left: 2 }),
      fact("guide_skip_1", { n: 2 }),
    ]);
    expect(parseGuideFacts(null)).toEqual([]);
  });
});

describe("the short guide on the Survey page", () => {
  it("is a table of its own: three cards and its consent", () => {
    const cards = page(guide).guide!.cards;
    expect(cards.map((c) => c.step)).toEqual([
      "guide_card_1",
      "guide_card_2",
      "guide_card_3",
      "consent_view",
    ]);
    expect(cards[0]).toMatchObject({
      name: "Card 1 · Three rules to increase your report quality",
      reached: 20,
      reachedShare: 1,
      cont: 16 / 20,
      skip: 2 / 20,
      back: null,
      exit: 2 / 20,
      medianMs: 8000,
    });
    expect(cards[1]).toMatchObject({ reached: 16, back: 1 / 16, skip: 1 / 16, cont: 13 / 16 });
    expect(cards[3]).toMatchObject({
      name: "Consent · Before we begin",
      reached: 12,
      reachedShare: 12 / 20,
      cont: 10 / 12,
      back: 1 / 12,
      exit: 2 / 12,
    });
  });

  it("has the intro's four figures of its own, each beside the intro's for the same range", () => {
    const tiles = page(guide).guide!.tiles;
    expect(tiles.map((t) => [t.key, t.label])).toEqual([
      ["guide-saw", "Saw the guide"],
      ["guide-agreed", "Agreed to consent"],
      ["guide-skipped", "Skipped cards"],
      ["guide-left", "Left before Q1"],
    ]);
    // 20 on card 1; 10 went on from the consent to question 1; 3 Skip intro presses (2 on card 1,
    // 1 on card 2); 7 left on a card or the consent.
    expect(tiles.map((t) => t.value)).toEqual([20, 10 / 20, 3 / 20, 7 / 20]);
    // The intro's, its guide visitors taken out: 10 on the intro and 3 from the landing card
    // began, 9 reached question 1, none skipped, 4 left.
    expect(tiles.map((t) => t.foot)).toEqual([
      `Intro wizard, same dates: ${fmt("count", 10)}`,
      `Intro wizard, same dates: ${fmt("pct", 9 / 13)}`,
      `Intro wizard, same dates: ${fmt("pct", 0)}`,
      `Intro wizard, same dates: ${fmt("pct", 4 / 13)}`,
    ]);
    expect(tiles.map((t) => t.goodWhen)).toEqual(["up", "up", "down", "down"]);
    expect(tiles.every((t) => t.blocked === null)).toBe(true);
    expect(tiles[0]!.spark).toEqual([20]);
  });

  it("compares them with the period before's guide, when it had one", () => {
    const PREV = "2026-11-23";
    const before = [
      fact("guide_card_1", { day: PREV, n: 40, wentOn: 30, left: 10 }),
      fact("guide_skip_1", { day: PREV, n: 4 }),
      fact("consent_view", { day: PREV, n: 24, wentOn: 16, left: 0 }),
    ];
    const compared = page(guide, { prev: before }).guide!.tiles;
    expect(compared.map((t) => t.prev)).toEqual([40, 16 / 40, 4 / 40, 10 / 40]);
    // The change is the guide's own against the period before, not against the intro beside it
    // ("149 · +40.6% · Intro wizard … 141" read as a gap between the two): its line says so.
    expect(compared[0]!.foot).toBe(
      `vs the period before · Intro wizard, same dates: ${fmt("count", 10)}`
    );
    // A period before the guide: no comparison, never a change from nothing.
    expect(page(guide, { prev: [] }).guide!.tiles.map((t) => t.prev)).toEqual([
      null,
      null,
      null,
      null,
    ]);
  });

  it("once every run sees it, sets it beside the intro wizard's for as many days just before", () => {
    // Mark, 8 Dec 2026: "We can compare with the previous wizard that was live in the last weeks".
    const B = "2026-11-23";
    const before = {
      // The intro's 30 that day; the 2.0 half's 4 guide visitors on the consent come out of it.
      intro: [
        fact("intro_view", { day: B, n: 30, wentOn: 27, left: 3 }),
        fact("intro_skip_1", { day: B, n: 3 }),
        fact("consent_view", { day: B, n: 24, wentOn: 21, left: 3 }),
      ],
      guide: [fact("consent_view", { day: B, n: 4, wentOn: 3, left: 1 })],
    };
    // On for every run since 24 Nov (Berlin), the range's one day: the day before is the intro's.
    const tiles = page(guide, { allSince: "2026-11-24T08:00:00Z", beforeAll: before }).guide!.tiles;
    // 30 began, 18 went on to question 1, 3 skipped, 5 left (3 on the intro, 2 on the consent).
    expect(tiles.map((t) => t.foot)).toEqual([
      `Intro wizard, the day before 24 Nov 2026: ${fmt("count", 30)}`,
      `Intro wizard, the day before 24 Nov 2026: ${fmt("pct", 18 / 30)}`,
      `Intro wizard, the day before 24 Nov 2026: ${fmt("pct", 3 / 30)}`,
      `Intro wizard, the day before 24 Nov 2026: ${fmt("pct", 5 / 30)}`,
    ]);
  });

  it("names those days but gives no figure when they can't be read", () => {
    const tiles = page(guide, { allSince: "2026-11-24T08:00:00Z", beforeAll: null }).guide!.tiles;
    expect(tiles.map((t) => t.foot)).toEqual([
      `Intro wizard, the day before 24 Nov 2026: ${fmt("count", null)}`,
      `Intro wizard, the day before 24 Nov 2026: ${fmt("pct", null)}`,
      `Intro wizard, the day before 24 Nov 2026: ${fmt("pct", null)}`,
      `Intro wizard, the day before 24 Nov 2026: ${fmt("pct", null)}`,
    ]);
  });

  it("counts those days in the line under each figure", () => {
    // A week up to the switch-on's day: the week before it.
    const tiles = page(guide, {
      from: "2026-11-18",
      allSince: "2026-11-24T08:00:00Z",
      beforeAll: null,
    }).guide!.tiles;
    expect(tiles[0]!.foot).toBe(
      `Intro wizard, the 7 days before 24 Nov 2026: ${fmt("count", null)}`
    );
  });

  it("says since when every run sees it, while its switch is on", () => {
    // The switch's last change, as a Berlin day: 23:30 UTC on 24 Nov is 25 Nov in Berlin.
    expect(page(guide, { allSince: "2026-11-24T23:30:00Z" }).guide!.allSince).toBe("25 Nov 2026");
    expect(page(guide).guide!.allSince).toBeNull();
  });

  it("tells the intro wizard since when every run sees the guide in its place, once the range reaches it", () => {
    // On since 24 Nov (Berlin): the range's one day reaches it.
    expect(page(guide, { allSince: "2026-11-24T08:00:00Z" }).intro.replacedOn).toBe("24 Nov 2026");
    // On from 25 Nov in Berlin: after the range's last day.
    expect(page(guide, { allSince: "2026-11-24T23:30:00Z" }).intro.replacedOn).toBeNull();
    expect(page(guide).intro.replacedOn).toBeNull();
    // The intro's opening card no longer shares the guide's name.
    expect(page(guide).intro.cards[0]!.purpose).toBe(
      "Opening card; start with Continue or a tap on the silhouette"
    );
  });

  it("is not there for a range without the guide", () => {
    expect(page(null).guide).toBeNull();
    expect(page([]).guide).toBeNull();
  });

  it("leaves the intro's consent row to the intro's and the landing card's visitors", () => {
    const consent = page(guide).intro.cards.find((c) => c.step === "consent_view")!;
    // 23 consent viewers less the guide's 12; of them 3 came from the landing card.
    expect(consent.reached).toBe(11);
    expect(consent.reachedShare).toBe(8 / 10);
    expect(consent.cont).toBe(9 / 11);
    expect(consent.exit).toBe(2 / 11);
    expect(consent.back).toBe(1 / 11);
    expect(consent.medianMs).toBe(2000);
    // Without the guide's rows, ap_facts' row stands as it is.
    expect(page(null).intro.cards.find((c) => c.step === "consent_view")!.reached).toBe(23);
  });
});

describe("the days the guide's tiles read the intro wizard from", () => {
  // On for every run from 12 Dec in Berlin.
  const S = "2026-12-12T09:00:00Z";

  it("are the same dates while the switch is off, or before it went on", () => {
    expect(guideCompareRange({ from: "2026-12-01", to: "2026-12-07" }, null)).toBeNull();
    expect(guideCompareRange({ from: "2026-12-01", to: "2026-12-11" }, S)).toBeNull();
  });

  it("are as many days just before the switch-on, once the range reaches it", () => {
    expect(guideCompareRange({ from: "2026-12-12", to: "2026-12-18" }, S)).toEqual({
      from: "2026-12-05",
      to: "2026-12-11",
    });
    // A range across the switch-on: as many days as it has, all before the switch-on.
    expect(guideCompareRange({ from: "2026-12-09", to: "2026-12-15" }, S)).toEqual({
      from: "2026-12-05",
      to: "2026-12-11",
    });
  });

  it("count the switch-on in Berlin days", () => {
    // 23:30 UTC on 11 Dec is 12 Dec in Berlin.
    expect(
      guideCompareRange({ from: "2026-12-12", to: "2026-12-12" }, "2026-12-11T23:30:00Z")
    ).toEqual({ from: "2026-12-11", to: "2026-12-11" });
  });

  it("start no earlier than the intro's own records (17 Oct 2026)", () => {
    expect(guideCompareRange({ from: "2026-10-20", to: "2026-12-18" }, S)).toEqual({
      from: "2026-10-17",
      to: "2026-12-11",
    });
  });
});

let payload = page(guide);
vi.mock("@features/admin/ui/hooks/useAdminFetch", () => ({
  useAdminFetch: (url: string) => ({
    data: url === "/api/admin/ap/survey" ? payload : null,
    loading: false,
    error: null,
    refetch: () => {},
  }),
}));
vi.mock("@features/admin/ui/ap/useApFilters", () => ({ useApFilters: () => ({ params: {} }) }));
vi.mock("@features/admin/ui/ap/ApFilterBar", () => ({ default: () => null }));
const exported = vi.hoisted(() => ({ sections: [] as Array<{ name: string; table: Table }> }));
vi.mock("@features/admin/ui/ap/csv", () => ({
  exportTables: (_file: string, sections: Array<{ name: string; table: Table }>) => {
    exported.sections = sections;
  },
}));

import ApSurvey from "@features/admin/ui/ap/ApSurvey";

Element.prototype.scrollIntoView = vi.fn();
afterEach(cleanup);

describe("the Survey page's short guide section", () => {
  it("shows the guide's four figures under its own heading, no longer Survey 2.0's alone", () => {
    render(<ApSurvey />);
    const section = screen.getByRole("region", { name: "Short guide" });
    for (const label of ["Saw the guide", "Agreed to consent", "Skipped cards", "Left before Q1"]) {
      expect(within(section).getByText(label)).toBeInTheDocument();
    }
    expect(
      within(section).getByText(`Intro wizard, same dates: ${fmt("count", 10)}`)
    ).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Short guide (Survey 2.0)" })).toBeNull();
  });

  it("comes after the intro wizard while only Survey 2.0's runs see it", () => {
    render(<ApSurvey />);
    const guideSection = screen.getByRole("region", { name: "Short guide" });
    const introSection = screen.getByRole("region", { name: "Intro wizard" });
    expect(
      introSection.compareDocumentPosition(guideSection) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
  });

  it("comes first once every run sees it, with the intro wizard's days before the switch-on", () => {
    payload = page(guide, { allSince: "2026-11-24T08:00:00Z", beforeAll: null });
    try {
      render(<ApSurvey />);
      const guideSection = screen.getByRole("region", { name: "Short guide" });
      const introSection = screen.getByRole("region", { name: "Intro wizard" });
      expect(
        guideSection.compareDocumentPosition(introSection) & Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy();
      expect(
        within(guideSection).getAllByText(/^Intro wizard, the day before 24 Nov 2026: /).length
      ).toBeGreaterThan(0);
    } finally {
      payload = page(guide);
    }
  });

  it("says the intro wizard was replaced, once the range reaches the day every run saw the guide", () => {
    payload = page(guide, { allSince: "2026-11-24T08:00:00Z", beforeAll: null });
    try {
      render(<ApSurvey />);
      const intro = within(screen.getByRole("region", { name: "Intro wizard" }));
      expect(intro.getByText("Replaced by the short guide on 24 Nov 2026")).toBeInTheDocument();
      expect(
        intro.getByText(/^Every run sees the short guide \(above\) in its place since 24 Nov 2026/)
      ).toBeInTheDocument();
    } finally {
      payload = page(guide);
      cleanup();
    }
    // Before that day, nothing replaced it yet.
    render(<ApSurvey />);
    const intro = within(screen.getByRole("region", { name: "Intro wizard" }));
    expect(intro.queryByText(/^Replaced by the short guide/)).toBeNull();
  });

  it("says up to when the engagement column's clicks are read", () => {
    const base = page(guide);
    const clicks = {
      ...{ opened: 10, skipped: 1, agreed: 8, returned: 1, trust: 1, terms: 1 },
      ...{ answered: 7, reachedQ1: 7, silhouette: 2, until: "28 Nov 2026, 18:01" },
    };
    payload = { ...base, intro: { ...base.intro, clicks: { ok: true, value: clicks } } };
    try {
      render(<ApSurvey />);
      expect(
        screen.getByText(/^Engagement on card is PostHog's clicks to 28 Nov 2026, 18:01, when/)
      ).toBeInTheDocument();
    } finally {
      payload = page(guide);
    }
  });

  it("lists the guide's cards in a table of their own, with no engagement column to fill", () => {
    render(<ApSurvey />);
    const table = screen.getByRole("table", { name: "Short guide cards" });
    const head = within(table).getAllByRole("row")[0]!;
    expect(within(head).queryByText("Engagement on card")).toBeNull();
    expect(
      within(
        within(screen.getByRole("table", { name: "Intro wizard cards" })).getAllByRole("row")[0]!
      ).getByText("Engagement on card")
    ).toBeInTheDocument();
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows.every((r) => within(r).getAllByRole("cell").length === 7)).toBe(true);
    expect(rows.map((r) => within(r).getByRole("rowheader").textContent)).toEqual([
      expect.stringContaining("Card 1 · Three rules to increase your report quality"),
      expect.stringContaining("Card 2 · Answer from the perspective of today"),
      expect.stringContaining("Card 3 · Your Privacy Matters"),
      expect.stringContaining("Consent · Before we begin"),
    ]);
  });

  it("exports the guide's cards", () => {
    render(<ApSurvey />);
    fireEvent.click(screen.getByRole("button", { name: "Export CSV" }));
    const section = exported.sections.find((s) => s.name === "Short guide");
    expect(section?.table.rows.map((r) => r.label)).toEqual([
      "1 · Card 1 · Three rules to increase your report quality",
      "2 · Card 2 · Answer from the perspective of today",
      "3 · Card 3 · Your Privacy Matters",
      "4 · Consent · Before we begin",
    ]);
  });
});

// Round 4's numbers check (13 Dec 2026): the intro tiles' card dropped every visitor who saw the
// intro and a guide card that day (card 804 / 78.9% / 6.5% / 21.2%); the page keeps their intro
// cards and gives their consent and question 1 to the guide (withoutGuide). Run read-only for
// 13 Nov - 12 Dec 2026, the card below gives the page's 810 / 78.7% / 6.4% / 21.4%.
describe("the intro wizard tiles' card", () => {
  it("counts a visitor on the intro and a guide card that day as withoutGuide does", () => {
    for (const k of [
      "survey.introSaw",
      "survey.introAgreed",
      "survey.introSkipped",
      "survey.introLeft",
    ]) {
      const sql = FIELDS[k]!.query.text.replace(/\s+/g, " ");
      expect(sql, k).not.toContain("HAVING NOT bool_or(f.event_type IN ('guide_card_1'");
      expect(sql, k).toContain(
        "greatest(0, count(*) FILTER (WHERE consent AND NOT saw AND NOT guided) - count(*) FILTER (WHERE consent AND saw AND guided)) AS direct"
      );
      expect(sql, k).toContain("count(*) FILTER (WHERE agreed AND NOT guided) AS agreed");
      expect(sql, k).toContain(
        "count(*) FILTER (WHERE furthest <= 5 OR (furthest = 6 AND NOT guided)) AS left_q1"
      );
    }
  });
});
