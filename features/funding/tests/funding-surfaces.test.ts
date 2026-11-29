import { describe, expect, it } from "vitest";

import { reconcileHuman } from "@features/funding/logic/human";
import {
  fillIfEmpty,
  readHumanProps,
  radarProperties,
  type NotionPage,
} from "@features/funding/logic/notion-map";
import {
  berlinTime,
  colLetter,
  daysLeft,
  HEADERS,
  radarValues,
  readHumanColumns,
  sortForSheet,
  viewFormulas,
} from "@features/funding/logic/sheet";
import type { HumanFields, OpportunityRow } from "@features/funding/logic/types";

const NOW = new Date("2026-11-29T09:00:00Z");

function row(over: Partial<OpportunityRow> = {}): OpportunityRow {
  return {
    id: "aws-activate-founders",
    name: "AWS Activate Founders",
    funder: "Amazon Web Services",
    category: "cloud_ai_credits",
    level: "international",
    what_we_get: "AWS credits",
    value_text: "$1,000 in credits",
    value_eur_max: 920,
    funding_rate: null,
    deadline_at: null,
    deadline_kind: "rolling",
    deadline_note: null,
    radar_status: "open",
    eligibility: "clear",
    eligibility_reason: "Not funded by an institution",
    unlocked_by: null,
    fit_score: 6,
    fit_reason: null,
    effort: "low",
    what_we_need: null,
    apply_url: "https://aws.amazon.com/activate/",
    source_url: "https://aws.amazon.com/startups/credits",
    evidence: null,
    checked_on: "2026-11-28",
    discovered_via: "seed",
    ajna_status: "New",
    owner: null,
    notes: null,
    our_deadline: null,
    applied_on: null,
    human_updated_at: null,
    human_source: null,
    notion_page_id: null,
    published_human: {
      ajna_status: "New",
      owner: null,
      notes: null,
      our_deadline: null,
      applied_on: null,
    },
    published_at: null,
    change_log: [],
    first_seen_at: "2026-11-28T22:00:00Z",
    last_checked_at: "2026-11-28T22:00:00Z",
    last_changed_at: null,
    alerted_new_at: null,
    deadline_alert_for: null,
    deadline_bucket_sent: null,
    deadline_alert_at: null,
    active: true,
    ...over,
  };
}

const human = (over: Partial<HumanFields> = {}): HumanFields => ({
  ajna_status: "New",
  owner: null,
  notes: null,
  our_deadline: null,
  applied_on: null,
  ...over,
});

describe("Ajna's edits in the Sheet and in Notion", () => {
  it("takes an edit from either surface", () => {
    expect(
      reconcileHuman(row(), human({ ajna_status: "Drafting" }), human()).human.ajna_status
    ).toBe("Drafting");
    const fromNotion = reconcileHuman(row(), human(), human({ notes: "call them" }));
    expect(fromNotion).toMatchObject({ edited: true, source: "notion" });
    expect(fromNotion.human.notes).toBe("call them");
  });

  it("keeps the Sheet when both changed the same column differently, and says so", () => {
    const r = reconcileHuman(
      row(),
      human({ ajna_status: "Submitted" }),
      human({ ajna_status: "Drafting" })
    );
    expect(r.human.ajna_status).toBe("Submitted");
    expect(r.conflicts).toHaveLength(1);
  });

  it("sees no edit when nothing differs from what was published, dates in any spelling", () => {
    const published = row({
      our_deadline: "2027-01-31",
      published_human: { ajna_status: "New", our_deadline: "2027-01-31" },
    });
    const r = reconcileHuman(
      published,
      human({ our_deadline: "2027-01-31T00:00:00.000Z" }),
      human({ our_deadline: "2027-01-31" })
    );
    expect(r.edited).toBe(false);
  });

  it("treats a surface that does not hold the row yet as unchanged", () => {
    expect(reconcileHuman(row(), undefined, undefined).edited).toBe(false);
  });
});

describe("the Sheet", () => {
  it("writes the header and one row per opportunity, the ID last", () => {
    const values = radarValues([row()], NOW);
    expect(values[0]).toEqual(HEADERS);
    expect(values[1]![values[1]!.length - 1]).toBe("aws-activate-founders");
    expect(values[1]![HEADERS.indexOf("Type")]).toBe("AI / cloud credits");
    expect(values[1]![HEADERS.indexOf("Apply until (Berlin time)")]).toBe("Rolling");
  });

  it("reads Ajna's columns back by ID, wherever the columns are", () => {
    const values = [
      ["ID", "Your notes", "Your status", "Something she added"],
      ["aws-activate-founders", "applied via the portal", "Submitted", "x"],
      ["", "a row she typed", "", ""],
    ];
    const got = readHumanColumns(values);
    expect(got.size).toBe(1);
    expect(got.get("aws-activate-founders")).toMatchObject({
      ajna_status: "Submitted",
      notes: "applied via the portal",
      owner: null,
    });
  });

  it("puts what has a deadline first, soonest first, and what we can't get last", () => {
    const sorted = sortForSheet(
      [
        row({ id: "rolling-high", fit_score: 9 }),
        row({ id: "later", deadline_at: "2027-03-01T10:00:00Z", deadline_kind: "fixed" }),
        row({ id: "sooner", deadline_at: "2026-12-10T10:00:00Z", deadline_kind: "fixed" }),
        // Hers (a status of her own): kept, last. The radar's own "not eligible": Ruled out tab.
        row({ id: "no", eligibility: "not_eligible", fit_score: 10, ajna_status: "Researching" }),
        row({ id: "ruled-out", eligibility: "not_eligible", fit_score: 10 }),
      ],
      NOW
    );
    expect(sorted.map((r) => r.id)).toEqual(["sooner", "later", "rolling-high", "no"]);
  });

  it("shows deadlines in Berlin time and whole days left", () => {
    expect(berlinTime("2027-01-31T22:59:00Z")).toBe("Sun 31 Jan 2027, 23:59");
    expect(daysLeft("2026-11-30T08:59:00Z", NOW)).toBe(0);
    expect(daysLeft("2026-12-06T09:00:00Z", NOW)).toBe(7);
    expect(daysLeft("2026-11-28T09:00:00Z", NOW)).toBeNull();
  });

  it("builds each view tab as a FILTER over the Radar tab's real columns", () => {
    expect(colLetter(0)).toBe("A");
    expect(colLetter(26)).toBe("AA");
    for (const v of viewFormulas()) {
      expect(v.formula.startsWith("=")).toBe(true);
      for (const ref of v.formula.match(/Radar!([A-Z]+)2:/g) ?? []) {
        const letters = ref.slice("Radar!".length, -2);
        expect(letters.length).toBeLessThanOrEqual(2);
      }
    }
  });
});

describe("Notion", () => {
  const page: NotionPage = {
    id: "p1",
    properties: {
      Instrument: { type: "title", title: [{ plain_text: "AWS Activate" }] },
      Status: { type: "select", select: { name: "Drafting" } },
      Notes: { type: "rich_text", rich_text: [{ plain_text: "ask Marcus" }] },
      Owner: { type: "rich_text", rich_text: [] },
      "Our deadline": { type: "date", date: { start: "2026-12-15" } },
      Amount: { type: "rich_text", rich_text: [{ plain_text: "$1k (Ajna checked)" }] },
      Source: { type: "url", url: null },
    },
  };

  it("reads Ajna's columns from the page", () => {
    expect(readHumanProps(page)).toEqual({
      ajna_status: "Drafting",
      owner: null,
      notes: "ask Marcus",
      our_deadline: "2026-12-15",
      applied_on: null,
    });
  });

  it("fills her factual columns only where they are empty", () => {
    const fill = fillIfEmpty(row(), page);
    expect(fill).not.toHaveProperty("Amount");
    expect(fill).toHaveProperty("Source");
    expect(fillIfEmpty(row(), null)).toHaveProperty("Amount");
  });

  it("writes the radar's own columns, and none of hers", () => {
    const props = radarProperties(row(), NOW);
    for (const hers of [
      "Instrument",
      "Status",
      "Owner",
      "Notes",
      "Our deadline",
      "Score",
      "Eligibility",
    ]) {
      expect(props).not.toHaveProperty(hers);
    }
    expect(props["Radar ID"]).toEqual({
      rich_text: [{ type: "text", text: { content: "aws-activate-founders" } }],
    });
    expect(props["Can we apply?"]).toEqual({ select: { name: "We qualify" } });
  });
});
