import { afterEach, describe, expect, it, vi } from "vitest";

import {
  checkDigest,
  type DigestFacts,
  digestAuditMessage,
  LABEL_GRACE_MS,
  type PrState,
  threadExists,
} from "@features/ux-review/server/digest-audit";
import { buildDigestMessage } from "@features/ux-review/server/review";

/**
 * Each check must be able to say no. The four false claims that motivated this
 * (2026-09-24) are the first cases: a closed-as-wrong PR still "confirmed", "no
 * survey entry" for readers who had one, and "not lost" for readers no survey
 * scanner ever opened.
 */
const AT = Date.parse("2026-09-25T07:18:26Z");
const PR = "https://github.com/loveiqhq/loveiq/pull/282";

const facts = (over: Partial<DigestFacts> = {}): DigestFacts => ({
  at: AT,
  verification: {
    reproduced: 0,
    reproducedItems: [],
    clear: 0,
    inconclusive: 0,
    gap: 0,
    contradicted: 0,
    duplicate: 0,
    undelivered: 0,
    undeliveredSessions: [],
    overturned: 0,
    total: 0,
  },
  coverage: { submissions: 17, observed: 17, unrecorded: 0 },
  finishers: 17,
  threads: new Map(),
  prs: new Map(),
  labelled: [],
  stillUnwatched: [],
  ...over,
});
const item = (over: Record<string, unknown> = {}) => ({
  criterion: "D1",
  urlPath: "/survey",
  delivered: true,
  fromOwnRecords: true,
  heldForAPerson: false,
  sessionId: "a",
  prUrl: null,
  ...over,
});
const failed = (f: DigestFacts) => checkDigest(f).filter((c) => !c.ok);
const pr = (state: PrState["state"], closedMsAgo = 0): PrState => ({
  state,
  closedAt: state === "open" ? null : new Date(AT - closedMsAgo).toISOString(),
});

describe("the digest audit", () => {
  it("passes a digest whose every claim holds", () => {
    expect(
      failed(
        facts({
          verification: {
            ...facts().verification,
            reproduced: 1,
            reproducedItems: [item()],
            undelivered: 1,
            undeliveredSessions: ["b"],
          },
          threads: new Map([
            ["a", true],
            ["b", false],
          ]),
        })
      )
    ).toEqual([]);
  });

  it("catches 'no survey entry' said of a reader who has one", () => {
    const f = facts({
      verification: { ...facts().verification, undelivered: 2, undeliveredSessions: ["b", "c"] },
      threads: new Map([
        ["b", true],
        ["c", false],
      ]),
    });
    expect(failed(f).map((c) => c.detail)).toEqual(["1 of them do have one (b)"]);
  });

  it("holds each confirmed line to the thread it describes", () => {
    const run = (over: Record<string, unknown>, thread: boolean) =>
      failed(
        facts({
          verification: { ...facts().verification, reproducedItems: [item(over)] },
          threads: new Map([["a", thread]]),
        })
      ).length;
    expect(run({ delivered: true }, false)).toBe(1); // "posted", but no thread
    expect(run({ delivered: false }, true)).toBe(1); // "no survey entry", but there is one
    expect(run({ heldForAPerson: true, delivered: true }, true)).toBe(1); // held, yet posted
    expect(run({ heldForAPerson: true, delivered: false }, true)).toBe(0);
  });

  /**
   * The audit re-asks what the digest SAID. Reworded on one side only, it would audit a
   * sentence nobody received while the one people read went unchecked. One problem per
   * digest, capitals kept: the digest's footer also says "posted in #prod-alerts", so a
   * lower-case check over the whole message passed whatever each problem's line said.
   */
  const digestSays = (verification: DigestFacts["verification"]) => {
    const { text, blocks } = buildDigestMessage(
      [{ scanner: "LoveIQ report UX", observed: 9, yes: 3 }],
      verification,
      facts().coverage
    );
    return `${text} ${JSON.stringify(blocks)}`;
  };
  const quoted = (claim: string) => /"([^"]+)"/.exec(claim)?.[1] ?? claim;

  it.each([
    { name: "posted", items: [item({ sessionId: "a", delivered: true })] },
    { name: "not posted, no survey entry", items: [item({ sessionId: "b", delivered: false })] },
    {
      name: "posted for one reader, not for the other",
      items: [
        item({ sessionId: "c", delivered: true }),
        item({ sessionId: "d", delivered: false }),
      ],
    },
    {
      name: "held for a person",
      items: [item({ sessionId: "e", delivered: false, heldForAPerson: true })],
    },
  ])("quotes the digest's own words for a confirmed problem: $name", ({ items }) => {
    const verification = {
      ...facts().verification,
      reproduced: items.length,
      reproducedItems: items,
      total: items.length,
    };
    const said = digestSays(verification);
    const quotes = checkDigest(facts({ verification }))
      .filter((c) => c.claim.startsWith("Confirmed for"))
      .map((c) => quoted(c.claim));
    expect(quotes).toHaveLength(items.length);
    for (const q of quotes) expect(said, q).toContain(q);
  });

  it("quotes the digest's own words for verdicts whose readers had no survey entry", () => {
    // `undelivered` counts only what was going to be posted: a "could not check" and a
    // named gap, here one each.
    const verification = {
      ...facts().verification,
      inconclusive: 1,
      gap: 1,
      undelivered: 2,
      undeliveredSessions: ["d", "e"],
      total: 2,
    };
    const claim = checkDigest(facts({ verification }))[0]!.claim;
    expect(claim).toMatch(/no survey entry/);
    expect(digestSays(verification)).toContain(quoted(claim));
  });

  it("will not let a closed-as-wrong pull request count as confirmed", () => {
    const f = facts({
      verification: { ...facts().verification, reproducedItems: [item({ prUrl: PR })] },
      threads: new Map([["a", true]]),
      prs: new Map([[PR, pr("closed", LABEL_GRACE_MS * 2)]]),
    });
    expect(failed(f).map((c) => c.detail)).toEqual([`its pull request was closed unmerged: ${PR}`]);
  });

  it("checks every label against GitHub, allowing the label job its three hours", () => {
    const label = (state: PrState["state"], label: string | null, ago = LABEL_GRACE_MS * 2) =>
      failed(facts({ labelled: [{ prUrl: PR, label }], prs: new Map([[PR, pr(state, ago)]]) }))
        .length;
    expect(label("closed", "disagree")).toBe(0);
    expect(label("merged", "agree")).toBe(0);
    expect(label("closed", "agree")).toBe(1);
    expect(label("closed", null)).toBe(1);
    expect(label("closed", null, LABEL_GRACE_MS / 2)).toBe(0); // not late yet
    expect(label("open", "agree")).toBe(1);
  });

  it("counts the finishers the coverage line speaks for", () => {
    expect(failed(facts({ finishers: 18 }))).toHaveLength(1);
    // One with no recording, said out loud, is not a discrepancy.
    expect(
      failed(facts({ finishers: 18, coverage: { submissions: 17, observed: 17, unrecorded: 1 } }))
    ).toEqual([]);
  });

  it("holds 'queued' to the readers PostHog was never asked to watch", () => {
    const f = facts({ stillUnwatched: [{ submissionId: 2183, sessionId: "x", posthog: null }] });
    expect(failed(f).map((c) => c.detail)).toEqual([
      "1 who finished a day or more ago, with a recording, were never sent to the survey " +
        "scanner (submissions 2183)",
    ]);
  });

  // 7-18 Oct 2026: PostHog gave up on 2428 (it could not render the recording) and 2481
  // (the answer carried personal data), and the audit was red for twelve days on a
  // "not lost" the re-queue could never keep. Queued, and named, is the promise.
  it("passes readers PostHog gave up on, and names them with the reason", () => {
    const f = facts({
      stillUnwatched: [
        {
          submissionId: 2428,
          sessionId: "a",
          posthog: {
            status: "failed",
            reason: "rasterization_failed:capture stopped unexpectedly",
          },
        },
        {
          submissionId: 2481,
          sessionId: "b",
          posthog: { status: "failed", reason: "pii_detected:The answer included personal data" },
        },
      ],
    });
    expect(failed(f)).toEqual([]);
    const check = checkDigest(f).find((c) => c.claim.startsWith("Unwatched readers"));
    expect(check?.detail).toBe(
      "every unwatched finisher was sent; PostHog could not watch " +
        "2428 (rasterization_failed), 2481 (pii_detected)"
    );
  });
});

describe("whether a reader had a survey entry for their verdict", () => {
  afterEach(() => vi.unstubAllGlobals());

  // Submission 4307's verdict, 2026-12-28. Their entry came six minutes later.
  it.each([
    { entry: "2026-12-28T02:30:00+00:00", had: true },
    { entry: "2026-12-28T02:48:18+00:00", had: false },
    { entry: null, had: false },
  ])("is $had for an entry from $entry", async ({ entry, had }) => {
    vi.stubGlobal("fetch", async (url: string) => {
      if (url.includes("/survey_submission?")) return Response.json([{ id: 4307 }]);
      if (url.includes("/slack_journey_message?"))
        return Response.json(entry ? [{ created_at: entry }] : []);
      return Response.json([{ created_at: "2026-12-28T02:42:39+00:00" }]);
    });
    const reader = "01a2ba68-7e44-77a3-98ba-922f867f7767";
    expect(await threadExists({ url: "https://db.invalid", key: "x" }, reader)).toBe(had);
  });
});

describe("the message when a claim was false", () => {
  it("names the digest in Berlin time and each false claim", () => {
    const [bad] = failed(facts({ finishers: 18 }));
    const text = digestAuditMessage(AT, [bad], "https://github.com/run/1");
    // 07:18 UTC in September is 09:18 in Berlin; h23 so midnight is 00, not 24.
    // "Sept" or "Sep": en-GB's abbreviation changed between ICU versions.
    expect(text).toMatch(/The UX digest sent 25 Sept?, 09:18 said something/);
    expect(text).toContain(`• "of the 17 people who finished the survey": 18 finished, not 17.`);
    expect(text).toContain("<https://github.com/run/1|The full check>");
  });
});

describe("the not-lost check's population", () => {
  /**
   * The digest counts every finisher; this check only looked at those whose
   * finishing visit fired survey_started, so a reader who resumed in a new
   * session (submission 2222, 2026-09-25) was promised "not lost" and never
   * checked. Comments stripped so the explanation above cannot satisfy it.
   */
  it("is every finisher with a recording, not only visits that fired survey_started", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync("features/ux-review/server/digest-audit.ts", "utf8");
    const start = src.indexOf("async function stillUnwatched(");
    expect(start, "stillUnwatched must exist").toBeGreaterThan(-1);
    const body = src
      .slice(start, src.indexOf("\n}\n", start))
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\/\/.*$/gm, "");
    expect(body).toContain("raw_session_replay_events");
    expect(body).not.toContain("survey_started");
  });
});
