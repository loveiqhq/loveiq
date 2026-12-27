/**
 * Eman's desk (2 Dec 2026): AI, cloud and software credits and perks leave Ajna's Sheet, Notion
 * and emails for his own Sheet and emails. The sync is driven end to end here with its I/O
 * replaced, so the split itself is what is tested, not just the helpers.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fundingCalendar } from "@features/funding/logic/calendar";
import { DRAFT_HEADING } from "@features/funding/logic/draft";
import { composeDaily, composeLastCall, EMAN } from "@features/funding/logic/emails";
import { mergeFinding } from "@features/funding/logic/merge";
import { HEADERS, viewFormulas } from "@features/funding/logic/sheet";
import {
  addedByPerson,
  isTech,
  untouchedByAjna,
  type OpportunityRow,
} from "@features/funding/logic/types";
import { alertRecipients } from "@features/funding/server/email";

const io = vi.hoisted(() => ({
  rows: [] as unknown[],
  sheets: new Map<string, string[][]>(),
  written: [] as { id: string; tab: string; values: string[][] }[],
  sent: [] as { to: string[]; subject: string; text: string }[],
  archived: [] as string[],
  created: [] as string[],
  inserted: [] as Record<string, unknown>[],
  patched: [] as { id: string; patch: Record<string, unknown> }[],
  pages: [] as unknown[],
  techId: "EMAN-SHEET" as string | null,
  appended: [] as unknown[][],
  notionDown: false,
}));

vi.mock("@features/brain/server/act/notion", () => ({
  appendBlocksOnce: vi.fn(async (...args: unknown[]) => {
    if (io.notionDown) throw new Error("notion 503");
    io.appended.push(args);
  }),
  archiveNotionPage: vi.fn(async (id: string) => void io.archived.push(id)),
  createDatabaseRow: vi.fn(
    async (_db: string, props: { Instrument: { title: { text: { content: string } }[] } }) => {
      io.created.push(props.Instrument.title[0]!.text.content);
      return `page-${io.created.length}`;
    }
  ),
  getNotionPage: vi.fn(async (id: string) => io.pages.find((p) => (p as { id: string }).id === id)),
  notionPageHasBlocks: vi.fn(async () => false),
  notionPageHasComments: vi.fn(async () => false),
  notionSelfId: vi.fn(async () => "radar-bot"),
  queryNotionDatabase: vi.fn(async () => io.pages),
  updateNotionPage: vi.fn(async () => undefined),
  withNotionDeadline: vi.fn(async (_deadline: number, run: () => Promise<void>) => run()),
}));
vi.mock("@features/brain/server/notice", () => ({ recordNotice: vi.fn(async () => undefined) }));
vi.mock("@shared/emails/site-url", async (original) => ({
  ...(await original<typeof import("@shared/emails/site-url")>()),
  getEmailSiteUrl: () => "https://www.loveiq.org",
}));
vi.mock("@features/funding/server/email", async (original) => ({
  ...(await original<typeof import("@features/funding/server/email")>()),
  sendFundingEmail: vi.fn(async (e: { subject: string; text: string }, to: string[]) => {
    io.sent.push({ to, subject: e.subject, text: e.text });
    return "sent";
  }),
}));
vi.mock("@features/funding/server/sheet-api", () => ({
  sheetId: () => "AJNA-SHEET",
  techSheetId: () => io.techId,
  sheetToken: async () => "token",
  sheetUrl: (id: string) => `https://docs.google.com/spreadsheets/d/${id}/edit`,
  readRadar: async (id: string) => io.sheets.get(id) ?? [],
  readTab: async () => [],
  ensureTab: async () => undefined,
  writeRadar: async (id: string, _t: string, values: string[][]) =>
    void io.written.push({ id, tab: "Radar", values }),
  writeTab: async (id: string, _t: string, tab: string, values: string[][]) =>
    void io.written.push({ id, tab, values }),
}));
vi.mock("@features/funding/server/store", () => ({
  startRun: async () => 1,
  finishRun: async () => undefined,
  loadRows: async () => io.rows,
  loadSources: async () => [],
  loadWatch: async () => [],
  loadManual: async () => [],
  saveManual: async () => undefined,
  insertRow: async (r: Record<string, unknown>) => void io.inserted.push(r),
  patchRow: async (id: string, patch: Record<string, unknown>) =>
    void io.patched.push({ id, patch }),
  dailyEmailSent: async () => false,
}));

const NOW = new Date("2026-12-03T09:00:00Z"); // 10:00 in Berlin, a Thursday

function row(over: Partial<OpportunityRow> = {}): OpportunityRow {
  return {
    id: "nvidia-inception",
    name: "NVIDIA Inception",
    funder: "NVIDIA",
    category: "cloud_ai_credits",
    level: "international",
    what_we_get: "GPU credits and partner offers",
    value_text: null,
    value_eur_max: null,
    funding_rate: null,
    deadline_at: null,
    deadline_kind: "rolling",
    deadline_note: null,
    radar_status: "open",
    eligibility: "clear",
    eligibility_reason: null,
    unlocked_by: null,
    fit_score: 7,
    fit_reason: null,
    effort: "low",
    what_we_need: null,
    apply_url: "https://www.nvidia.com/en-us/startups/",
    source_url: "https://www.nvidia.com/en-us/startups/",
    evidence: null,
    checked_on: "2026-12-02",
    discovered_via: "scout",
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
    first_seen_at: "2026-12-02T22:00:00Z",
    last_checked_at: "2026-12-02T22:00:00Z",
    last_changed_at: null,
    alerted_new_at: null,
    deadline_alert_for: null,
    deadline_bucket_sent: null,
    deadline_alert_at: null,
    active: true,
    ...over,
  };
}

describe("which rows are Eman's", () => {
  it("AI, cloud and software credits and perks are tech; everything else stays Ajna's", () => {
    expect(isTech({ category: "cloud_ai_credits" })).toBe(true);
    expect(isTech({ category: "software_perks" })).toBe(true);
    expect(isTech({ category: "grant" })).toBe(false);
    expect(isTech({ category: "other" })).toBe(false);
  });

  it("so are tech companies' own startup programmes, but never a grant", () => {
    const t = (category: string, funder: string) => isTech({ category, funder });
    expect(t("accelerator_non_dilutive", "NVIDIA")).toBe(true);
    expect(t("accelerator_non_dilutive", "Microsoft")).toBe(true);
    expect(t("other", "Google Play")).toBe(true);
    expect(t("accelerator_non_dilutive", "Berlin Startup Stipendium")).toBe(false);
    expect(t("grant", "Anthropic")).toBe(false);
    // Austria's funding agency is "aws" too; it is not Amazon.
    expect(t("accelerator_non_dilutive", "Austria Wirtschaftsservice (aws)")).toBe(false);
    expect(t("other", "Metallbau Berlin")).toBe(false);
  });

  it("a row Eman typed in counts as a person's, like Ajna's", () => {
    expect(addedByPerson({ discovered_via: "eman (sheet)" })).toBe(true);
    expect(addedByPerson({ discovered_via: "ajna (notion)" })).toBe(true);
    expect(addedByPerson({ discovered_via: "scout" })).toBe(false);
    expect(addedByPerson({ discovered_via: "emanation" })).toBe(false);
    expect(untouchedByAjna(row({ discovered_via: "eman (sheet)" }))).toBe(false);
  });

  it("a re-read never moves a typed-in row to the other person's Sheet", () => {
    const finding = { id: "x", name: "NVIDIA Inception", category: "grant" } as never;
    const his = mergeFinding(row({ discovered_via: "eman (sheet)" }), finding, NOW);
    expect(his.patch.category).toBeUndefined();
    // Nor one somebody works on: an edit in the old Sheet that hour would be lost.
    const worked = mergeFinding(row({ ajna_status: "Researching" }), finding, NOW);
    expect(worked.patch.category).toBeUndefined();
    // The radar's own rows still follow the facts.
    const radar = mergeFinding(row(), finding, NOW);
    expect(radar.patch.category).toBe("grant");
  });
});

describe("Eman's emails and calendar", () => {
  it("greet him and say Tech credits", () => {
    const links = { sheetUrl: "https://sheet", notionUrl: null, siteUrl: "https://www.loveiq.org" };
    const daily = composeDaily({ newItems: [row()], closing: [] }, links, NOW, EMAN);
    expect(daily.subject).toMatch(/^Tech credits: /);
    expect(daily.text).toMatch(/^Hi Eman,/);
    expect(daily.text).not.toMatch(/Notion/);
    const last = composeLastCall([row({ deadline_at: "2026-12-03T20:00:00Z" })], links, NOW, EMAN);
    expect(last.text).toMatch(/^Hi Eman,/);
  });

  it("go only to the people in his own setting, never to Ajna's", () => {
    const saved = { a: process.env.FUNDING_ALERT_TO, t: process.env.FUNDING_TECH_ALERT_TO };
    try {
      process.env.FUNDING_ALERT_TO = "ad@loveiq.org";
      delete process.env.FUNDING_TECH_ALERT_TO;
      expect(alertRecipients("FUNDING_TECH_ALERT_TO")).toEqual([]);
      process.env.FUNDING_TECH_ALERT_TO = "ec@loveiq.org, nonsense";
      expect(alertRecipients("FUNDING_TECH_ALERT_TO")).toEqual(["ec@loveiq.org"]);
      expect(alertRecipients()).toEqual(["ad@loveiq.org"]);
    } finally {
      if (saved.a === undefined) delete process.env.FUNDING_ALERT_TO;
      else process.env.FUNDING_ALERT_TO = saved.a;
      if (saved.t === undefined) delete process.env.FUNDING_TECH_ALERT_TO;
      else process.env.FUNDING_TECH_ALERT_TO = saved.t;
    }
  });

  it("his Sheet has no Credits & perks view (it is all credits and perks)", () => {
    expect(viewFormulas(true).map((v) => v.tab)).not.toContain("Credits & perks");
    expect(viewFormulas().map((v) => v.tab)).toContain("Credits & perks");
  });

  it("his calendar has its own name", () => {
    expect(fundingCalendar([], NOW, "Tech credit deadlines")).toContain(
      "X-WR-CALNAME:Tech credit deadlines"
    );
  });
});

describe("the hourly sync splits the radar between the two desks", () => {
  const env = { ...process.env };
  beforeEach(() => {
    process.env.NOTION_TOKEN = "test";
    process.env.FUNDING_ALERT_TO = "ad@loveiq.org";
    process.env.FUNDING_TECH_ALERT_TO = "ec@loveiq.org";
    io.written = [];
    io.sent = [];
    io.archived = [];
    io.created = [];
    io.inserted = [];
    io.patched = [];
    io.appended = [];
    io.notionDown = false;
    io.techId = "EMAN-SHEET";
    io.sheets = new Map();
    // A tech row whose page in Ajna's Notion only the radar ever wrote, and one of her grants.
    io.rows = [
      row({ notion_page_id: "page-tech" }),
      row({ id: "berlin-grant", name: "Berlin Innovative", funder: "IBB", category: "grant" }),
    ];
    io.pages = [
      {
        id: "page-tech",
        created_by: { id: "radar-bot" },
        last_edited_by: { id: "radar-bot" },
        properties: {},
      },
    ];
    // Eman typed one in by hand, without an ID.
    const typed = HEADERS.map((h) =>
      h === "Name"
        ? "Claude for Startups"
        : h === "Official page"
          ? "https://www.anthropic.com/startups"
          : ""
    );
    // And a stale line of Ajna's grant in his Sheet, with a status of his: not his row, not read.
    const stale = HEADERS.map((h) =>
      h === "Name"
        ? "Berlin Innovative"
        : h === "ID"
          ? "berlin-grant"
          : h === "Your status"
            ? "Drafting"
            : ""
    );
    io.sheets.set("EMAN-SHEET", [HEADERS, typed, stale]);
    // And an old line of his tech row left in Ajna's Sheet (a write of hers that failed): not read.
    const leftover = HEADERS.map((h) =>
      h === "Name"
        ? "NVIDIA Inception"
        : h === "ID"
          ? "nvidia-inception"
          : h === "Your status"
            ? "Not started"
            : ""
    );
    io.sheets.set("AJNA-SHEET", [HEADERS, leftover]);
  });
  afterEach(() => {
    process.env = { ...env };
  });

  it("writes each Sheet, Notion and email for its own desk only", async () => {
    const { runSync } = await import("@features/funding/server/sync");
    const result = await runSync({ now: NOW, deadline: Date.now() + 60_000 });
    expect(result.errors).toEqual([]);

    const radar = (id: string) =>
      io.written.find((w) => w.id === id && w.tab === "Radar")!.values.map((v) => v[0]);
    expect(radar("AJNA-SHEET")).toContain("Berlin Innovative");
    expect(radar("AJNA-SHEET")).not.toContain("NVIDIA Inception");
    expect(radar("EMAN-SHEET")).toContain("NVIDIA Inception");
    expect(radar("EMAN-SHEET")).not.toContain("Berlin Innovative");

    // His typed-in row joins his desk.
    expect(io.inserted).toEqual([
      expect.objectContaining({
        name: "Claude for Startups",
        category: "cloud_ai_credits",
        discovered_via: "eman (sheet)",
      }),
    ]);
    expect(radar("EMAN-SHEET")).toContain("Claude for Startups");

    // Ajna's tracker: her grant gets a page; the radar-only tech page goes to the trash.
    expect(io.created).toEqual(["Berlin Innovative"]);
    expect(io.archived).toEqual(["page-tech"]);

    const toAjna = io.sent.filter((s) => s.to.join() === "ad@loveiq.org");
    const toEman = io.sent.filter((s) => s.to.join() === "ec@loveiq.org");
    expect(toAjna).toHaveLength(1);
    expect(toAjna[0]!.subject).toMatch(/^Funding radar: /);
    expect(toAjna[0]!.text).toContain("Berlin Innovative");
    expect(toAjna[0]!.text).not.toContain("NVIDIA Inception");
    expect(toEman).toHaveLength(1);
    expect(toEman[0]!.subject).toMatch(/^Tech credits: /);
    expect(toEman[0]!.text).toContain("NVIDIA Inception");
    expect(toEman[0]!.text).not.toContain("Berlin Innovative");

    // Each desk reads only its own rows' columns from its Sheet.
    const statusPatches = (id: string) =>
      io.patched.filter((p) => p.id === id && "ajna_status" in p.patch);
    expect(statusPatches("berlin-grant")).toEqual([]);
    expect(statusPatches("nvidia-inception")).toEqual([]);

    expect(result.counts.daily_email).toBe("2026-12-03");
    expect(result.counts.tech_daily_email).toBe("2026-12-03");
  });

  it("without his Sheet nothing moves: the tech rows stay Ajna's, as before", async () => {
    io.techId = null;
    const { runSync } = await import("@features/funding/server/sync");
    const result = await runSync({ now: NOW, deadline: Date.now() + 60_000 });
    expect(result.errors).toEqual([]);
    const ajna = io.written.find((w) => w.id === "AJNA-SHEET" && w.tab === "Radar")!;
    expect(ajna.values.map((v) => v[0])).toContain("NVIDIA Inception");
    expect(io.written.some((w) => w.id === "EMAN-SHEET")).toBe(false);
    expect(io.archived).toEqual([]);
    expect(io.sent.map((x) => x.to.join())).toEqual(["ad@loveiq.org"]);
    expect(io.sent[0]!.text).toContain("NVIDIA Inception");
    expect(result.counts.tech).toBeUndefined();
  });

  it("with his Sheet set but no address of his, nobody gets his emails", async () => {
    delete process.env.FUNDING_TECH_ALERT_TO;
    const { runSync } = await import("@features/funding/server/sync");
    const result = await runSync({ now: NOW, deadline: Date.now() + 60_000 });
    expect(result.errors).toEqual([]);
    expect(io.sent.map((x) => x.to.join())).toEqual(["ad@loveiq.org"]);
    expect(io.sent.some((x) => /^Tech credits/.test(x.subject))).toBe(false);
    expect(result.counts.tech_daily_email).toBeUndefined();
  });

  describe("a grant's first draft", () => {
    const sync = async () => {
      const { runSync } = await import("@features/funding/server/sync");
      return runSync({ now: NOW, deadline: Date.now() + 60_000 });
    };
    const draftPatches = () => io.patched.filter((p) => "draft" in p.patch);
    beforeEach(() => {
      const grant = { category: "grant", ajna_status: "Drafting" } as const;
      io.rows = [
        row({ ...grant, id: "a", notion_page_id: "page-a", draft: '[{"type":"heading_2"}]' }),
        // Marked in the Sheet though the radar thinks we can't apply, so it has no page yet: the
        // page is made now, the draft goes on it next hour.
        row({ ...grant, id: "b", name: "Second Grant", draft: "[]", eligibility: "not_eligible" }),
        row({ ...grant, id: "c", name: "Third Grant", notion_page_id: "page-c" }),
      ];
      io.pages = ["page-a", "page-c"].map((id) => ({ id, properties: {} }));
    });

    it("goes on its own page once, and is a person's from then on", async () => {
      const result = await sync();
      expect(result.errors).toEqual([]);
      expect(io.appended).toEqual([["page-a", DRAFT_HEADING, [{ type: "heading_2" }]]]);
      expect(draftPatches()).toEqual([
        { id: "a", patch: { draft: null, draft_published_at: NOW.toISOString() } },
      ]);
      expect(result.counts).toMatchObject({ drafts_published: 1, drafts_waiting: 1 });
      expect(io.created).toEqual(["Second Grant"]);
      await sync();
      expect(io.appended).toHaveLength(1);
    });

    it("waits for the next hour when Notion fails, and the run says so", async () => {
      io.notionDown = true;
      const result = await sync();
      expect(result.errors).toEqual(["notion a: Error: notion 503"]);
      expect(draftPatches()).toEqual([]);
      io.notionDown = false;
      expect((await sync()).errors).toEqual([]);
      expect(io.appended).toHaveLength(1);
    });
  });
});
