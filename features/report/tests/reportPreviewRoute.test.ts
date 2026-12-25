import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const recorded = vi.hoisted(() => ({}) as Record<string, { seconds: number; sha256: string }>);
vi.mock("@/data/report3-audio/manifest.json", () => ({ default: recorded }));

import { GET } from "@/app/api/report/preview/route";
import { getReport2Section } from "@/data/report2";
import { KNOWN_ARCHETYPES } from "@features/report/server/archetypeSlug";
import { recordingFile, spokenWords, wordsHash } from "@features/report/server/chapterAudio";

/**
 * `/api/report/preview` — the report with no database behind it (`?preview=1`),
 * staging and local only. It must gate every section exactly as the real route
 * does, so a locked preview is an honest picture of a locked report.
 */

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL;
/** Drawn blurred for a locked reader: sent as written (lockedBlurCopy.ts). */
const AB_BLURRED = [
  "Low-energy, passive encounters",
  "Spontaneity and controlled unpredictability",
  "Respect brakes that are protecting something real.",
];
/** Common challenges past its sample: not drawn for a locked reader, so never sent (16.10). */
const AB_PAST_WALL = ["common brakes is sex that feels predictable"];
const AB_PROBES = [...AB_BLURRED, ...AB_PAST_WALL];

const get = async (query: string) => {
  const res = await GET(new Request(`http://localhost:3000/api/report/preview?${query}`));
  return { status: res.status, json: await res.json() };
};

beforeEach(() => {
  process.env.NEXT_PUBLIC_SITE_URL = "http://localhost:3000";
});

afterEach(() => {
  if (SITE_URL === undefined) delete process.env.NEXT_PUBLIC_SITE_URL;
  else process.env.NEXT_PUBLIC_SITE_URL = SITE_URL;
});

// Leave the variable exactly as the file found it. Assigning `undefined` to
// process.env stores the STRING "undefined", which every later file in the worker
// would then read as a site URL.
afterAll(() => {
  expect(process.env.NEXT_PUBLIC_SITE_URL).toBe(SITE_URL);
  expect("NEXT_PUBLIC_SITE_URL" in process.env).toBe(SITE_URL !== undefined);
});

describe("GET /api/report/preview — no reader behind it", () => {
  // Marcus (04.10): Refer a friend opened with "Preview" as the sender's name. A preview
  // has no reader, so it sends no name and the form starts empty for the person to fill.
  it("sends no reader's name", async () => {
    const { status, json } = await get("archetype=Spark%20Seeker&plan=&v4=1");
    expect(status).toBe(200);
    expect(json.userName).toBeNull();
  });
});

/** `?gate=1`: the EUR 1.99 gate as a gated reader meets it (features/report/logic/initialUnlockGate.ts). */
describe("GET /api/report/preview — the EUR 1.99 gate", () => {
  it("sends the gate alone, as the real route sends a gated owner", async () => {
    const { status, json } = await get("archetype=Spark%20Seeker&v4=1&gate=1");
    expect(status).toBe(200);
    expect(json).toEqual({
      gate: "initial_unlock",
      priceCents: 199,
      currency: "EUR",
      creditCents: 1000,
      guaranteeDays: 14,
      reportToken: null,
      submissionId: null,
      viewMode: "owner",
      surveyMinutes: 14,
    });
  });

  // `?gate=tour`: the gate's first open since 30.10, the report under the tour with who the
  // reader is left out, and the gate beside it (features/report/server/tourFirstReport.ts).
  it("sends the report to tour first with gate=tour, naming no archetype, the gate beside it", async () => {
    const { status, json } = await get("archetype=Explorer%20of%20Edges&v4=1&gate=tour");
    expect(status).toBe(200);
    const body = json as Record<string, unknown> & { initialGate?: { gate: string } };
    expect(body.initialGate?.gate).toBe("initial_unlock");
    expect(body.primaryArchetype).toBe("");
    expect(body.percentages).toEqual({});
    for (const name of KNOWN_ARCHETYPES) expect(JSON.stringify(body)).not.toContain(name);
  });

  it("is not found on production", async () => {
    process.env.NEXT_PUBLIC_SITE_URL = "https://www.loveiq.org";
    const { status } = await get("archetype=Spark%20Seeker&v4=1&gate=1");
    expect(status).toBe(404);
  });
});

/** `&reveal=1`: Mark's redesigned EUR 1.99 page, the archetype on the gate (logic/gateReveal.ts). */
describe("GET /api/report/preview — the gate with the archetype on it", () => {
  it("sends the requested archetype, its match and five cards with gate=1&reveal=1", async () => {
    const { json } = await get("archetype=Explorer%20of%20Edges&v4=1&gate=1&reveal=1");
    const reveal = (
      json as { reveal?: { archetype: string; matchStrength: number; aspects: unknown[] } }
    ).reveal;
    expect(reveal?.archetype).toBe("Explorer of Edges");
    expect(reveal?.matchStrength).toBeGreaterThan(0);
    expect(reveal?.aspects).toHaveLength(5);
  });

  it("keeps the tour's report anonymous, the archetype only in the gate beside it", async () => {
    const { json } = await get("archetype=Explorer%20of%20Edges&v4=1&gate=tour&reveal=1");
    const body = json as Record<string, unknown> & {
      initialGate?: { reveal?: { archetype: string } };
    };
    expect(body.initialGate?.reveal?.archetype).toBe("Explorer of Edges");
    const { initialGate: _gate, ...report } = body;
    expect(report.primaryArchetype).toBe("");
    for (const name of KNOWN_ARCHETYPES) expect(JSON.stringify(report)).not.toContain(name);
  });

  it("sends no reveal without the param", async () => {
    const { json } = await get("archetype=Spark%20Seeker&v4=1&gate=1");
    expect(json).not.toHaveProperty("reveal");
  });

  // Mark's 50/50 (16 Nov): the tour's menu tells the reader's half its offer, so a preview
  // names the half it shows: reveal=1 the new page's, reveal=0 today's page's.
  it("names the half of Mark's 50/50 it shows, and none without the param", async () => {
    const half = async (query: string) =>
      ((await get(query)).json as { initialGate?: { revealArm?: string } }).initialGate?.revealArm;
    expect(await half("archetype=Spark%20Seeker&v4=1&gate=tour&reveal=1")).toBe("reveal");
    expect(await half("archetype=Spark%20Seeker&v4=1&gate=tour&reveal=0")).toBe("control");
    expect(await half("archetype=Spark%20Seeker&v4=1&gate=tour")).toBeUndefined();
    const gate = await get("archetype=Spark%20Seeker&v4=1&gate=1&reveal=0");
    expect((gate.json as { revealArm?: string }).revealArm).toBe("control");
  });
});

/**
 * `&price=1` / `&price=2`: the picker test's halves (7 Dec 2026), today's picker and Marcus's
 * EUR 3.99 one; `&price=0` (or none): the EUR 1.99 page, as with Choose your price switched off.
 */
describe("GET /api/report/preview — the gate in the picker test", () => {
  type Gate = { priceArm?: string; revealArm?: string; reveal?: unknown };

  it("shows today's picker with price=1, and no reveal, as Choose your price's switch does", async () => {
    const gate = (await get("archetype=Spark%20Seeker&v4=1&gate=1&price=1&reveal=1")).json as Gate;
    expect(gate.priceArm).toBe("choose_199");
    expect(gate.reveal).toBeUndefined();
    expect(gate.revealArm).toBeUndefined();
  });

  it("shows Marcus's EUR 3.99 picker with price=2, and the same in the tour's gate", async () => {
    const gate = (await get("archetype=Spark%20Seeker&v4=1&gate=1&price=2&reveal=1")).json as Gate;
    expect(gate.priceArm).toBe("choose_399");
    expect(gate.reveal).toBeUndefined();
    const tour = (await get("archetype=Spark%20Seeker&v4=1&gate=tour&price=2")).json as {
      initialGate?: Gate;
    };
    expect(tour.initialGate?.priceArm).toBe("choose_399");
  });

  it("shows the EUR 1.99 page with price=0, as without the param", async () => {
    for (const query of ["&price=0", ""]) {
      expect(
        ((await get(`archetype=Spark%20Seeker&v4=1&gate=1${query}`)).json as Gate).priceArm
      ).toBeUndefined();
    }
  });
});

/** `?plan=initial`: the report the EUR 1.99 journey lands in (features/report/logic/initialUnlock.ts). */
describe("GET /api/report/preview — the initial unlock", () => {
  it("opens the Core Archetype card and the Summary in full, and nothing else", async () => {
    const { json } = await get("archetype=Spark%20Seeker&plan=initial&v4=1");
    expect(json.initialUnlock).toBe(true);
    expect(json.accessPlan).toBeNull();
    expect(json.archetypeCard.locked).toBe(false);
    expect(json.summaryChapter.locked).toBe(false);
    expect(json.accelerators.lockedFrom).toBe(2);
    expect(json.fantasy.locked).toBe(true);
  });

  it("prices the full report with its EUR 10 credit, and All 14 less the EUR 1.99 paid", async () => {
    const { json } = await get("archetype=Spark%20Seeker&plan=initial&v4=1");
    expect(json.pricingQuotes.full_report).toMatchObject({
      chargedPriceCents: 1999,
      upgradeCreditCents: 1000,
      creditKind: "initial",
    });
    // As checkout charges it: All 14 credits whatever was paid on the report.
    expect(json.pricingQuotes.all_reports).toMatchObject({
      chargedPriceCents: 3800,
      upgradeCreditCents: 199,
      upgradePaidCents: 199,
    });
    expect(json.pricingQuotes.all_reports.creditKind).toBeUndefined();
  });

  it("leaves the card and the Summary locked, at list price, without it", async () => {
    const { json } = await get("archetype=Spark%20Seeker&plan=&v4=1");
    expect(json.initialUnlock).toBe(false);
    expect(json.archetypeCard.locked).toBe(true);
    expect(json.summaryChapter.locked).toBe(true);
    expect(json.pricingQuotes.full_report.chargedPriceCents).toBe(2999);
    expect(json.pricingQuotes.full_report.creditKind).toBeUndefined();
  });
});

/** "Listen to your report" (server/chapterAudio.ts), as its switch will give it. */
describe("GET /api/report/preview — a recorded chapter", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("is offered to a reader the chapter is open to, while the switch is on", async () => {
    const sha256 = wordsHash(spokenWords("Spark Seeker", "summary")!);
    recorded[recordingFile("Spark Seeker", "summary")] = { seconds: 131, sha256 };
    const offered = async (query: string) =>
      (await get(`archetype=spark-seeker&${query}`)).json.chapterAudio;
    vi.stubEnv("SYSTEM_FLAG_report_listen", "true");
    expect(await offered("plan=full_report&v4=1")).toEqual({ summary: 131 });
    expect(await offered("plan=initial&v4=1")).toEqual({ summary: 131 });
    expect(await offered("plan=&v4=1")).toBeUndefined();
    expect(await offered("plan=full_report")).toBeUndefined();
    vi.stubEnv("SYSTEM_FLAG_report_listen", "false");
    expect(await offered("plan=full_report&v4=1")).toBeUndefined();
  });
});

/** `&gift=1` with it: E07's gift, which the full report's exit page words as theirs (28.10). */
describe("GET /api/report/preview — how the initial unlock is held", () => {
  it("is bought, unless the preview asks for the gift", async () => {
    expect((await get("archetype=Spark%20Seeker&plan=initial&v4=1")).json.initialUnlockSource).toBe(
      "paid"
    );
    expect(
      (await get("archetype=Spark%20Seeker&plan=initial&gift=1&v4=1")).json.initialUnlockSource
    ).toBe("gift");
  });

  it("is nothing without the initial unlock, gift or not", async () => {
    expect((await get("archetype=Spark%20Seeker&gift=1&v4=1")).json.initialUnlockSource).toBeNull();
    expect(
      (await get("archetype=Spark%20Seeker&plan=full_report&v4=1")).json.initialUnlockSource
    ).toBeNull();
  });
});

describe("GET /api/report/preview — Accelerator & Brakes", () => {
  // Review 26.09 (lockedBlurCopy.ts): a locked reader's page carries the copy it
  // draws blurred — "the unlocked content but blurred" — still marked locked.
  it("locks the chapter for a reader with no plan, the blurred copy as written", async () => {
    const { status, json } = await get("archetype=Spark%20Seeker&plan=&v4=1");
    expect(status).toBe(200);
    expect(json.accelerators.lockedFrom).toBe(2);
    expect(json.acceleratorsArticle.locked).toBe(true);
    const body = JSON.stringify(json);
    for (const probe of AB_BLURRED) expect(body, probe).toContain(probe);
    for (const probe of AB_PAST_WALL) expect(body, probe).not.toContain(probe);
  });

  it("opens every word for a full-report preview", async () => {
    const { json } = await get("archetype=Spark%20Seeker&plan=full_report&v4=1");
    expect(json.accelerators.lockedFrom).toBeNull();
    expect(json.acceleratorsArticle.locked).toBe(false);
    const body = JSON.stringify(json);
    for (const probe of AB_PROBES) expect(body, probe).toContain(probe);
  });

  it("sends V2's section copy too, so the chapter is no longer an empty head in the preview", async () => {
    const { json } = await get("archetype=Spark%20Seeker&plan=&v4=1");
    expect(json.accelCopy).toMatchObject({ locked: true, takeaway: null });
    expect(json.accelCopy["edu.eyebrow"]).toEqual(expect.any(String));
  });

  // Every archetype has its own chapter since 02.10 (Sanjin's docs, data/report3-copy).
  it("draws another archetype's own chapter, locked, V2's copy beside it", async () => {
    const { json } = await get("archetype=emotional-voyeur&plan=&v4=1");
    expect(json.accelerators).not.toBeNull();
    expect(json.accelerators.lockedFrom).not.toBeNull();
    expect(json.acceleratorsArticle).toMatchObject({ locked: true });
    expect(json.accelCopy).not.toBeNull();
  });

  it("is not found on production", async () => {
    process.env.NEXT_PUBLIC_SITE_URL = "https://www.loveiq.org";
    const { status } = await get("archetype=Spark%20Seeker&plan=full_report&v4=1");
    expect(status).toBe(404);
  });
});

// Review 24.09: "The other Archetypes should not be the constellation, but the larger
// list of other archetypes of the Report V2". 2.0's list ranks all fourteen, each with
// its motto; the preview sent only the frame's three percentages and no mottos, so on
// staging V4's Other Archetypes drew three bare rows — a repeat of the top-three card.
describe("GET /api/report/preview — the V4 chapters only reach the V4 page", () => {
  // Final review 26.09: as on the real route, a request that is not V4's (the
  // default report, V2, V3) carries none of V4's chapters or their articles.
  it("sends a preview that is not V4 none of them", async () => {
    const { json } = await get("archetype=Spark%20Seeker&plan=");
    for (const key of [
      "typicalBeliefs",
      "typicalBeliefsArticle",
      "accelerators",
      "acceleratorsArticle",
      "partnership",
      "fantasy",
      "fantasyArticle",
    ]) {
      expect(json[key], key).toBeNull();
    }
    for (const probe of AB_PROBES) expect(JSON.stringify(json), probe).not.toContain(probe);
    // V2's own sections are there as before.
    expect(json.accelCopy).not.toBeNull();
  });
});

describe("GET /api/report/preview — Other Archetypes", () => {
  const ranked = (json: { percentages: Record<string, number> }) =>
    Object.entries(json.percentages).sort(([, a], [, b]) => b - a);

  it("ranks all fourteen archetypes, keeping the frame's top three", async () => {
    const { json } = await get("archetype=Spark%20Seeker");
    const rows = ranked(json);
    expect(rows).toHaveLength(14);
    expect(new Set(rows.map(([name]) => name))).toEqual(new Set(KNOWN_ARCHETYPES));
    expect(rows.slice(0, 3)).toEqual([
      ["Spark Seeker", 43.4],
      ["Explorer of Edges", 39.5],
      ["Emotional Voyeur", 36.2],
    ]);
    // Strictly descending, so the order is the ranking and never a tie.
    expect(new Set(rows.map(([, pct]) => pct)).size).toBe(14);
  });

  it("puts the requested archetype first, rather than tying it with Spark Seeker", async () => {
    const { json } = await get("archetype=quiet-withdrawer");
    const rows = ranked(json);
    expect(rows[0]).toEqual(["Quiet Withdrawer", 43.4]);
    expect(rows).toHaveLength(14);
  });

  it("sends every archetype's motto, built as the real route builds them", async () => {
    const { json } = await get("archetype=Spark%20Seeker");
    for (const name of KNOWN_ARCHETYPES) {
      expect(json.constellationMottos[name], name).toBe(
        getReport2Section(name, "constellation").motto ?? null
      );
    }
  });
});

// The Challenges in Partnerships chapter (Figma 38:1672, 305:350 locked) and V2's
// section it replaces. The preview sent neither, so on staging the V2 section — and
// V4's fallback for the thirteen archetypes still on it — was an empty head.
describe("GET /api/report/preview — Challenges in Partnerships", () => {
  /** The loop and the practice past its ramp: drawn blurred for a locked reader. */
  const CIP_BLURRED = [
    "Intensity is my evidence that love is real",
    "keep the commitment clear while leaving parts of the experience open",
  ];
  /** "Common Challenges", drawn locked with no body for a locked reader (16.10). */
  const CIP_PAST_WALL = [
    "Routine can feel different to each partner.",
    "They do not really want me the way they used to.",
  ];
  const CIP_PROBES = [...CIP_BLURRED, ...CIP_PAST_WALL];

  it("locks the V4 chapter for a reader with no plan, the blurred copy as written", async () => {
    const { json } = await get("archetype=Spark%20Seeker&plan=&v4=1");
    expect(json.partnership.locked).toBe(true);
    expect(json.partnership.practice.locked).toBe(true);
    expect(json.partnership.challenges).toBeNull();
    const body = JSON.stringify(json);
    for (const probe of CIP_BLURRED) expect(body, probe).toContain(probe);
    for (const probe of CIP_PAST_WALL) expect(body, probe).not.toContain(probe);
  });

  it("keeps it locked on essentials — it is a full-report chapter, Libido's gate", async () => {
    const { json } = await get("archetype=Spark%20Seeker&plan=essentials&v4=1");
    expect(json.partnership.locked).toBe(true);
    expect(json.partnershipCopy.locked).toBe(true);
  });

  it("opens every word for a full-report preview", async () => {
    const { json } = await get("archetype=Spark%20Seeker&plan=full_report&v4=1");
    expect(json.partnership.locked).toBe(false);
    const body = JSON.stringify(json);
    for (const probe of CIP_PROBES) expect(body, probe).toContain(probe);
  });

  it("sends V2's section copy and loop, gated and edu-stripped as the real route does", async () => {
    const locked = (await get("archetype=Spark%20Seeker&plan=&v4=1")).json;
    expect(locked.partnershipCopy).toMatchObject({
      locked: true,
      result: null,
      "row1.value": null,
    });
    expect(locked.partnershipCopy["edu.eyebrow"]).toEqual(expect.any(String));
    // stripLockedEduBodyFromPayload clips p1 and drops p2/p3 for a locked reader.
    expect(locked.partnershipCopy["edu.body.p2"]).toBeNull();
    expect(locked.partnershipLoop).toBeNull();
    const open = (await get("archetype=Spark%20Seeker&plan=full_report&v4=1")).json;
    expect(open.partnershipCopy.locked).toBe(false);
    expect(open.partnershipCopy.result).toEqual(expect.any(String));
    expect(open.partnershipLoop.steps).toHaveLength(3);
  });

  it("draws another archetype's own chapter, open, V2's copy beside it", async () => {
    const { json } = await get("archetype=emotional-voyeur&plan=full_report&v4=1");
    expect(json.partnership).toMatchObject({ locked: false });
    expect(json.partnershipCopy.locked).toBe(false);
    expect(json.partnershipLoop).not.toBeNull();
  });
});

describe("GET /api/report/preview — Fantasy vs. Reality", () => {
  const FVR_PROBES = [
    "Imagine being watched. In fantasy, the attention is flattering",
    "Finally, think in terms of translation rather than reproduction.",
  ];

  it("locks the V4 chapter and its article for a reader with no plan, the blurred copy as written", async () => {
    const { json } = await get("archetype=Spark%20Seeker&plan=&v4=1");
    expect(json.fantasy.locked).toBe(true);
    expect(json.fantasy.table.locked).toBe(true);
    expect(json.fantasyArticle.locked).toBe(true);
    const body = JSON.stringify(json);
    for (const probe of FVR_PROBES) expect(body, probe).toContain(probe);
  });

  it("keeps it locked on essentials — it is a full-report chapter", async () => {
    const { json } = await get("archetype=Spark%20Seeker&plan=essentials&v4=1");
    expect(json.fantasy.locked).toBe(true);
    expect(json.fantasyCopy.locked).toBe(true);
  });

  it("opens every word for a full-report preview", async () => {
    const { json } = await get("archetype=Spark%20Seeker&plan=full_report&v4=1");
    expect(json.fantasy.locked).toBe(false);
    expect(json.fantasyArticle.locked).toBe(false);
    const body = JSON.stringify(json);
    for (const probe of FVR_PROBES) expect(body, probe).toContain(probe);
  });

  it("sends V2's section copy and map dots, gated and edu-stripped as the real route does", async () => {
    const locked = (await get("archetype=Spark%20Seeker&plan=&v4=1")).json;
    expect(locked.fantasyCopy.locked).toBe(true);
    expect(locked.fantasyCopy["edu.eyebrow"]).toEqual(expect.any(String));
    // stripLockedEduBodyFromPayload clips p1 and drops the rest for a locked reader.
    expect(locked.fantasyCopy["edu.body.p2"]).toBeNull();
    expect(locked.fantasyDots).toBeNull();
    const open = (await get("archetype=Spark%20Seeker&plan=full_report&v4=1")).json;
    expect(open.fantasyCopy.locked).toBe(false);
    expect(open.fantasyDots).not.toBeNull();
  });

  it("draws another archetype's own chapter, open, V2's copy beside it", async () => {
    const { json } = await get("archetype=emotional-voyeur&plan=full_report&v4=1");
    expect(json.fantasy).toMatchObject({ locked: false });
    expect(json.fantasyArticle).toMatchObject({ locked: false });
    expect(json.fantasyCopy.locked).toBe(false);
  });
});

// Review 27.09: Mark reviews through the preview, where every Report 2.0 chapter but
// four opened onto an empty body — the route sent copy for Beliefs, A&B, Partnership
// and Fantasy alone — which is where "show the report 2.0 version in the other
// chapters" began. The preview now builds them through the real route's own builder.
describe("GET /api/report/preview — every Report 2.0 chapter, as the real route sends it", () => {
  const COPIES = [
    "attachmentCopy",
    "insecuritiesCopy",
    "rewardCopy",
    "energyCopy",
    "arousalCopy",
    "initiationCopy",
    "libidoCopy",
    "enjoyCopy",
    "growthCopy",
    "readingCopy",
    "powerCopy",
    "curiosityCopy",
    "lovelangCopy",
    "confidenceCopy",
  ] as const;
  const CONFIGS = [
    "attachmentPlane",
    "energyConfig",
    "arousalConfig",
    "initiationConfig",
    "libidoConfig",
    "relationshipFit",
    "loveLanguageOrder",
  ] as const;
  /**
   * The three chapters the slimmed report took out of V4 (16.10): a V4 page is sent none of
   * their copy or charts (forV4Page); every other version keeps them.
   */
  const NOT_IN_V4 = [
    "insecuritiesCopy",
    "insecurityCueFamily",
    "insecurityGraph",
    "arousalCopy",
    "arousalConfig",
    "confidenceCopy",
    "confidenceStrip",
  ] as const;
  const inV4 = (key: string) => !(NOT_IN_V4 as readonly string[]).includes(key);

  it("sends a full-report preview every chapter's copy and chart, unlocked", async () => {
    const { json } = await get("archetype=Spark%20Seeker&plan=full_report&v4=1");
    for (const key of COPIES.filter(inV4)) {
      expect(json[key], key).toBeTruthy();
      expect(json[key].locked, key).toBe(false);
    }
    for (const key of CONFIGS.filter(inV4)) expect(json[key], key).toBeTruthy();
    const power = getReport2Section("Spark Seeker", "power");
    expect(json.powerCopy["edu.body.p2"]).toBe(power["edu.body.p2"]);
    expect(json.powerCopy.takeaway).toBe(power.takeaway);
    expect(json.libidoCopy["practical.line1"]).toBeTruthy();
  });

  it("sends a V4 page none of the three chapters it no longer draws; older pages keep them", async () => {
    for (const plan of ["", "essentials", "full_report"]) {
      const v4 = (await get(`archetype=Spark%20Seeker&plan=${plan}&v4=1`)).json;
      for (const key of NOT_IN_V4) expect(v4[key], `${plan} ${key}`).toBeNull();
      const older = (await get(`archetype=Spark%20Seeker&plan=${plan}&v2=1`)).json;
      for (const key of ["insecuritiesCopy", "arousalCopy", "confidenceCopy"]) {
        expect(older[key], `${plan} ${key}`).toBeTruthy();
      }
    }
    const full = (await get("archetype=Spark%20Seeker&plan=full_report")).json;
    expect(full.insecuritiesCopy["practical.line1"]).toBeTruthy();
    expect(full.arousalConfig).toBeTruthy();
  });

  it("gates them for a preview with no plan, exactly as a locked report", async () => {
    const { json } = await get("archetype=Spark%20Seeker&plan=&v4=1");
    for (const key of COPIES.filter(inV4)) expect(json[key].locked, key).toBe(true);
    for (const key of CONFIGS) expect(json[key], key).toBeNull();
    // The "Learn:" bodies come off the wire for a locked section, as on the real route.
    expect(json.powerCopy["edu.body.p2"]).toBeNull();
    expect(json.powerCopy.takeaway).toBeNull();
    expect(json.libidoCopy["practical.line1"]).toBeNull();
    // A report that still draws Insecurities gets its practical withheld as before.
    const older = (await get("archetype=Spark%20Seeker&plan=")).json;
    expect(older.insecuritiesCopy.locked).toBe(true);
    expect(older.insecuritiesCopy["practical.line1"]).toBeNull();
  });

  it("opens only the Essentials chapters for an Essentials preview", async () => {
    const { json } = await get("archetype=Spark%20Seeker&plan=essentials&v4=1");
    expect(json.attachmentCopy.locked).toBe(false);
    expect(json.powerCopy.locked).toBe(true);
    expect(json.rewardCopy.locked).toBe(true);
    // Insecurities and Confidence, Essentials chapters V4 no longer draws, open elsewhere.
    const older = (await get("archetype=Spark%20Seeker&plan=essentials")).json;
    expect(older.insecuritiesCopy.locked).toBe(false);
    expect(older.confidenceCopy.locked).toBe(false);
  });

  it("builds the chapters for every archetype", async () => {
    for (const archetype of KNOWN_ARCHETYPES) {
      const { json } = await get(`archetype=${encodeURIComponent(archetype)}&plan=full_report`);
      for (const key of COPIES) expect(json[key]?.locked, `${archetype} ${key}`).toBe(false);
      expect(json.growthCopy.takeaway, archetype).toBe(
        getReport2Section(archetype, "growth").takeaway ?? null
      );
    }
  });
});
