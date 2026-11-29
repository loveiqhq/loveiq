import { describe, expect, it } from "vitest";

import { bucketFor, dailyEmail, dueBucket, lastCalls } from "@features/funding/logic/alerts";
import {
  effectiveStatus,
  matchExisting,
  mergeFinding,
  nameKey,
  urlKey,
} from "@features/funding/logic/merge";
import {
  parseFindings,
  slugId,
  type Finding,
  type OpportunityRow,
} from "@features/funding/logic/types";

const NOW = new Date("2026-11-29T09:00:00Z");
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const at = (ms: number) => new Date(NOW.getTime() + ms).toISOString();

function finding(over: Partial<Finding> = {}): Finding {
  const { findings } = parseFindings([
    {
      id: "ibb-gruendungsbonus-plus",
      name: "GründungsBONUS Plus",
      funder: "IBB",
      category: "grant",
      level: "berlin",
      value_text: "up to €50,000",
      value_eur_max: 50000,
      deadline_at: "2027-07-12T23:59:00+02:00",
      deadline_kind: "fixed",
      status: "open",
      eligibility_for_us: "gated",
      fit_score: 8,
      source_url: "https://www.ibb-business-team.de/gruendungsbonus-plus",
      ...over,
    },
  ]);
  return findings[0]!;
}

function row(over: Partial<OpportunityRow> = {}): OpportunityRow {
  return {
    id: "ibb-gruendungsbonus-plus",
    name: "GründungsBONUS Plus",
    funder: "IBB",
    category: "grant",
    level: "berlin",
    what_we_get: null,
    value_text: "up to €50,000",
    value_eur_max: 50000,
    funding_rate: null,
    deadline_at: "2027-07-12T21:59:00.000Z",
    deadline_kind: "fixed",
    deadline_note: null,
    radar_status: "open",
    eligibility: "gated",
    eligibility_reason: null,
    unlocked_by: null,
    fit_score: 8,
    fit_reason: null,
    effort: null,
    what_we_need: null,
    apply_url: null,
    source_url: "https://www.ibb-business-team.de/gruendungsbonus-plus",
    evidence: null,
    checked_on: null,
    discovered_via: "seed",
    ajna_status: "Gate pending",
    owner: "Ajna",
    notes: "Ask IBB about the holding",
    our_deadline: "2027-01-31",
    applied_on: null,
    human_updated_at: null,
    human_source: null,
    notion_page_id: null,
    published_human: {},
    published_at: null,
    change_log: [],
    first_seen_at: "2026-10-05T00:00:00Z",
    last_checked_at: null,
    last_changed_at: null,
    alerted_new_at: "2026-10-05T00:00:00Z",
    deadline_alert_for: null,
    deadline_bucket_sent: null,
    deadline_alert_at: null,
    active: true,
    ...over,
  };
}

describe("a research run's findings", () => {
  it("keeps the good items and says why the others were refused", () => {
    const { findings, rejected } = parseFindings([
      {
        id: "A B",
        name: "Ok one",
        category: "Grant",
        source_url: "https://x.example/p",
        fit_score: "7.6",
        eligibility_for_us: "Not eligible",
      },
      { id: "no-source", name: "No page", category: "grant" },
      { id: "bad-cat", name: "Bad", category: "lottery", source_url: "https://x.example/q" },
    ]);
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      id: "a-b",
      category: "grant",
      fit_score: 8,
      eligibility_for_us: "not_eligible",
    });
    expect(rejected.map((r) => r.index)).toEqual([1, 2]);
    expect(rejected[0]!.reason).toContain("source_url");
  });

  it("reads a deadline in any ISO spelling as one instant, and an unreadable one as unknown", () => {
    expect(finding({ deadline_at: "2027-01-31T23:59+01:00" }).deadline_at).toBe(
      "2027-01-31T22:59:00.000Z"
    );
    expect(finding({ deadline_at: "sometime in spring" }).deadline_at).toBeNull();
  });

  it("makes a stable id from a German name", () => {
    expect(slugId("GründungsBONUS Plus – Berlin")).toBe("grundungsbonus-plus-berlin");
    expect(slugId("Straße & Förderung")).toBe("strasse-forderung");
  });
});

describe("merging a finding into a row", () => {
  it("never touches Ajna's own columns", () => {
    const { patch } = mergeFinding(row(), finding({ value_text: "up to €60,000" }), NOW, "scout");
    for (const k of ["ajna_status", "owner", "notes", "our_deadline", "applied_on"])
      expect(patch).not.toHaveProperty(k);
    expect(patch.value_text).toBe("up to €60,000");
  });

  it("logs the changes that matter, and keeps what a partial check did not report", () => {
    const { patch, changes } = mergeFinding(
      row({ what_we_need: "CVs, business plan" }),
      finding({ deadline_at: "2027-03-31T23:59:00+02:00", what_we_need: null }),
      NOW,
      "scout"
    );
    expect(changes.map((c) => c.field)).toEqual(["deadline_at"]);
    expect(patch).not.toHaveProperty("what_we_need");
    expect(patch.last_changed_at).toBe(NOW.toISOString());
    expect(patch.change_log).toHaveLength(1);
  });

  it("treats the same instant in another spelling as no change", () => {
    const { changes } = mergeFinding(
      row(),
      finding({ deadline_at: "2027-07-12T23:59:00+02:00" }),
      NOW,
      "scout"
    );
    expect(changes).toEqual([]);
  });

  it("never lets 'unknown' overwrite a known status", () => {
    const { patch } = mergeFinding(
      row(),
      finding({ status: "unknown", eligibility_for_us: "unknown" }),
      NOW,
      "scout"
    );
    expect(patch).not.toHaveProperty("radar_status");
    expect(patch).not.toHaveProperty("eligibility");
  });

  it("starts a new find as New for Ajna, first seen now", () => {
    const { patch, isNew } = mergeFinding(undefined, finding({ id: "new-one" }), NOW, "scout");
    expect(isNew).toBe(true);
    expect(patch).toMatchObject({
      id: "new-one",
      ajna_status: "New",
      first_seen_at: NOW.toISOString(),
      discovered_via: "scout",
    });
  });

  it("finds the row a second id is about: by its page, then by its name", () => {
    const rows = [row()];
    expect(matchExisting(finding({ id: "gruendungsbonus-plus-berlin" }), rows)?.id).toBe(
      "ibb-gruendungsbonus-plus"
    );
    expect(
      matchExisting(finding({ id: "other-id", source_url: "https://ibb.example/other" }), rows)?.id
    ).toBe("ibb-gruendungsbonus-plus");
    expect(
      matchExisting(
        finding({ id: "x-y", name: "Something else", source_url: "https://other.example/x" }),
        rows
      )
    ).toBeUndefined();
  });

  it("never matches two programmes only because they share a funder's home page", () => {
    expect(urlKey("https://www.ibb.de/")).toBeNull();
    expect(urlKey("https://www.IBB.de/foo/?x=1#y")).toBe("ibb.de/foo");
    expect(nameKey("The GründungsBONUS Plus programme")).toBe(nameKey("Gründungsbonus plus"));
  });

  it("shows a passed fixed deadline as closed, but not a rolling one", () => {
    expect(effectiveStatus(row({ deadline_at: at(-HOUR) }), NOW)).toBe("closed");
    expect(effectiveStatus(row({ deadline_at: at(-HOUR), deadline_kind: "rolling" }), NOW)).toBe(
      "open"
    );
  });
});

describe("Ajna's emails", () => {
  it("steps a deadline through 14, 7, 3 days and the 24-hour last call", () => {
    expect(bucketFor(at(20 * DAY), NOW)).toBeNull();
    expect(bucketFor(at(13 * DAY), NOW)).toBe(14);
    expect(bucketFor(at(6 * DAY), NOW)).toBe(7);
    expect(bucketFor(at(2 * DAY), NOW)).toBe(3);
    expect(bucketFor(at(23 * HOUR), NOW)).toBe(1);
    expect(bucketFor(at(-HOUR), NOW)).toBeNull();
  });

  it("announces each step once, and again after the deadline moves", () => {
    const deadline = at(6 * DAY);
    expect(
      dueBucket(
        row({ deadline_at: deadline, deadline_alert_for: deadline, deadline_bucket_sent: 14 }),
        NOW
      )
    ).toBe(7);
    expect(
      dueBucket(
        row({ deadline_at: deadline, deadline_alert_for: deadline, deadline_bucket_sent: 7 }),
        NOW
      )
    ).toBeNull();
    expect(
      dueBucket(
        row({ deadline_at: deadline, deadline_alert_for: at(30 * DAY), deadline_bucket_sent: 3 }),
        NOW
      )
    ).toBe(7);
  });

  it("sends nothing for what Ajna is done with, what we can't get, or what has closed", () => {
    const soon = at(20 * HOUR);
    for (const over of [
      { ajna_status: "Submitted" },
      { ajna_status: "Ruled out" },
      { eligibility: "not_eligible" as const },
      { active: false },
    ]) {
      expect(lastCalls([row({ deadline_at: soon, ...over })], NOW)).toEqual([]);
    }
    expect(lastCalls([row({ deadline_at: soon })], NOW)).toHaveLength(1);
  });

  it("writes the daily email only on days with something to say", () => {
    // Nothing new, no deadline near, and its gate was nudged a moment ago.
    expect(dailyEmail([row({ nudged_at: NOW.toISOString() })], NOW)).toBeNull();
    const email = dailyEmail(
      [
        row({ id: "fresh", name: "Fresh", alerted_new_at: null, fit_score: 9 }),
        row({ id: "closing", name: "Closing", deadline_at: at(5 * DAY) }),
        row({ id: "last-call", name: "Last call", deadline_at: at(5 * HOUR) }),
        row({ id: "gone", name: "Gone", alerted_new_at: null, eligibility: "not_eligible" }),
      ],
      NOW
    );
    expect(email?.newItems.map((r) => r.id)).toEqual(["fresh"]);
    expect(email?.closing.map((c) => [c.row.id, c.bucket])).toEqual([["closing", 7]]);
  });
});
