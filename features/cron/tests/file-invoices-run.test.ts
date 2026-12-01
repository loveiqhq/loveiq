/**
 * The filing as a whole run: a walk that cannot read every mailbox must not record
 * "success". Both an unreachable mailbox and running out of time used to, in silence, and
 * cost_watch trusts a successful run to have settled a month.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@shared/observability/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
// Drive and Sheets always work; a Gmail mailbox answers only when `gmailOpen` says so.
let gmailOpen: (mailbox: string) => boolean = () => false;
vi.mock("@shared/http/google-oauth", async (importOriginal) => {
  const real = await importOriginal<typeof import("@shared/http/google-oauth")>();
  return {
    ...real,
    getDelegatedToken: vi.fn(async (subject: string, scope: string) =>
      scope !== real.GMAIL_SCOPE ? "token" : gmailOpen(subject) ? `gmail:${subject}` : null
    ),
  };
});

// Row 1 as the real Costs tab has it (date serials from November 2025, column I, to
// February 2027, column X) and one vendor row holding -5 in every month.
const serial = (y: number, m: number) =>
  (Date.UTC(y, m - 1, 1) - Date.UTC(1899, 11, 30)) / 86_400_000;
const MONTHS = Array.from({ length: 16 }, (_, i) =>
  serial(2025 + Math.floor((10 + i) / 12), ((10 + i) % 12) + 1)
);
const HEADER = ["Costs in €", "", "", "", "", "", "", "", ...MONTHS];
const vercelRow = (header: unknown[]) =>
  header.map((c, i) => (i === 0 ? "Vercel" : i < 8 ? "" : -5));
let sheet: unknown[][] = [];

/** mailbox -> the ids its invoice search lists; "p2" pages the listing once. */
let inbox: Record<string, string[]> = {};
let paged = false;
/** What the one invoice email says; its PDF does not parse, so this is read instead. */
let invoiceText = "Total $11.70 USD";
/** A mailbox whose copy arrived relayed through a group, under another sender line. */
let relayedIn = "";
let ecbDown = false;
/** The Workspace accounts the directory lists (null: the directory is down). */
let directory: Array<{ primaryEmail: string; suspended?: boolean }> | null = null;
/** More Vercel invoices by message id, each with its own day, text and Message-ID. */
let more: Record<
  string,
  {
    day: number;
    text: string;
    subject?: string;
    files?: string[];
    from?: string;
    auth?: string | string[] | null;
    labels?: string[];
  }
> = {};
const PASS =
  "mx.google.com; dkim=pass header.i=@vercel.com header.s=s1; spf=pass; dmarc=pass (p=REJECT) header.from=vercel.com";
const invoiceOn = (
  id: string,
  day: number,
  text: string,
  subject = "Your receipt",
  files = [`${id}.pdf`],
  from = "Vercel Inc. <invoice@vercel.com>",
  auth: string | string[] | null = PASS,
  labels?: string[]
) => ({
  internalDate: String(day),
  ...(labels ? { labelIds: labels } : {}),
  payload: {
    headers: [
      { name: "From", value: from },
      { name: "Subject", value: subject },
      { name: "Message-Id", value: `<${id}@vercel.com>` },
      ...[auth ?? []].flat().map((value) => ({ name: "Authentication-Results", value })),
    ],
    parts: [
      ...files.map((filename) => ({ filename, body: { attachmentId: "a1" } })),
      { mimeType: "text/plain", body: { data: Buffer.from(text).toString("base64url") } },
    ],
  },
});
const invoice = (mailbox: string) => ({
  // Sunday 20 September 2026, so conversion walks back to Friday's rate.
  internalDate: String(Date.UTC(2026, 8, 20, 12)),
  payload: {
    headers: [
      {
        name: "From",
        value:
          mailbox === relayedIn
            ? "'Vercel Inc.' via Billing <billing@loveiq.org>"
            : "Vercel Inc. <invoice@vercel.com>",
      },
      { name: "Subject", value: "Your receipt" },
      { name: "Message-Id", value: "<receipt-1@vercel.com>" },
      { name: "Authentication-Results", value: PASS },
    ],
    parts: [
      { filename: "receipt.pdf", body: { attachmentId: "a1" } },
      { mimeType: "text/plain", body: { data: Buffer.from(invoiceText).toString("base64url") } },
    ],
  },
});
const ECB = `<Cube><Cube time='2026-09-18'><Cube currency='USD' rate='1.1700'/></Cube></Cube>`;

/** What the Google Ads API answers for the month's spend; null is the API down. */
let adsAnswer: unknown = null;
/** The API's answer: one row per month ("2026-09") with its spend in micros. */
const spendOf = (byMonth: Record<string, string>, currencyCode = "EUR") => ({
  results: Object.entries(byMonth).map(([month, costMicros]) => ({
    customer: { currencyCode },
    segments: { month: `${month}-01` },
    metrics: { costMicros },
  })),
});
const AUG_SEP = { "2026-08": "1252990172", "2026-09": "1217940961" };
/** The Adwords line: August (column R) and September (S) onward as given. */
const adwordsRow = (aug: number, sep: number) =>
  HEADER.map((c, i) => (i === 0 ? "Adwords" : i < 8 ? "" : i < 17 ? -1000 : i === 17 ? aug : sep));
const fetched: string[] = [];
const sheetWrites: Array<{ data: Array<{ range: string; values: number[][] }> }> = [];
vi.mock("@shared/http/fetch-with-timeout", () => ({
  fetchWithTimeout: vi.fn(async (url: string, init?: RequestInit) => {
    const u = String(url);
    fetched.push(u);
    const ok = (body: unknown, text = "") => ({
      ok: true,
      status: 200,
      json: async () => body,
      text: async () => text,
    });
    if (u.includes("admin.googleapis.com/admin/directory")) {
      if (!directory)
        return { ok: false, status: 403, json: async () => ({}), text: async () => "no" };
      return ok({ users: directory });
    }
    if (u.includes("googleads.googleapis.com")) {
      if (adsAnswer === null)
        return { ok: false, status: 503, json: async () => ({}), text: async () => "down" };
      return ok(adsAnswer);
    }
    if (u.includes(":batchUpdate")) {
      sheetWrites.push(JSON.parse(String(init?.body)));
      return ok({});
    }
    if (u.includes("sheets.googleapis.com")) return ok({ values: sheet });
    if (u.includes("ecb.europa.eu")) {
      if (ecbDown) return { ok: false, status: 503, json: async () => ({}), text: async () => "" };
      return ok({}, ECB);
    }
    const mailbox = String((init?.headers as Record<string, string>)?.Authorization ?? "").replace(
      "Bearer gmail:",
      ""
    );
    if (u.includes("/attachments/"))
      return ok({ data: Buffer.from("not a pdf").toString("base64url") });
    if (u.includes("format=full")) {
      const id = /messages\/([^/?]+)\?/.exec(u)?.[1] ?? "";
      const spec = more[id];
      return ok(
        spec
          ? invoiceOn(
              id,
              spec.day,
              spec.text,
              spec.subject,
              spec.files,
              spec.from,
              spec.auth,
              spec.labels
            )
          : invoice(mailbox)
      );
    }
    if (u.includes("gmail.googleapis.com")) {
      const ids = inbox[mailbox] ?? [];
      if (paged && !u.includes("pageToken=p2")) return ok({ messages: [], nextPageToken: "p2" });
      return ok({ messages: ids.map((id) => ({ id })) });
    }
    // Every folder exists and every PDF is already filed, so nothing is uploaded.
    if (u.includes("www.googleapis.com/drive/v3/files?q=")) return ok({ files: [{ id: "f" }] });
    return { ok: false, status: 503, json: async () => ({}), text: async () => "down" };
  }),
}));
const mockNotify = vi.fn();
vi.mock("@shared/observability/slack", () => ({
  notifySlack: (...a: unknown[]) => mockNotify(...a),
  escapeSlack: (s: string) => s,
}));
vi.mock("@shared/http/is-prod-cron-host", () => ({ isProdCronHost: () => true }));
const mockRecord = vi.fn();
vi.mock("@shared/observability/slack-alert-dedup", () => ({
  recordCronRun: (...a: unknown[]) => mockRecord(...a),
  startCronTimer: () => async () => undefined,
}));

import { GET, shouldWriteSheet } from "@/app/api/cron/file-invoices/route";
import { NEVER_ATTACHES } from "@features/brain/server/cost-sheet";

const run = () =>
  GET(
    new Request("https://www.loveiq.org/api/cron/file-invoices", {
      headers: { authorization: "Bearer s" },
    })
  );
const slackText = () => String((mockNotify.mock.calls.at(-1)?.[0] as { text: string }).text);

beforeEach(() => {
  vi.clearAllMocks();
  fetched.length = 0;
  sheetWrites.length = 0;
  inbox = {};
  paged = false;
  invoiceText = "Total $11.70 USD";
  relayedIn = "";
  ecbDown = false;
  more = {};
  directory = null;
  delete process.env.GOOGLE_WORKSPACE_ADMIN;
  adsAnswer = null;
  sheet = [HEADER, vercelRow(HEADER)];
  process.env.CRON_SECRET = "s";
  // The scheduled run on 3 October: September is wholly inside the 45-day window.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-03T06:40:00Z"));
});
afterEach(() => vi.useRealTimers());

describe("a filing run that could not read every mailbox", () => {
  beforeEach(() => {
    gmailOpen = (m) => m === "teamwork@loveiq.org";
  });

  it("records an error, not success, and says so in #ops", async () => {
    paged = true;
    await run();
    expect(mockRecord).toHaveBeenCalledWith(
      "file-invoices",
      expect.any(Number),
      "error",
      expect.stringContaining("no Gmail access to")
    );
    const text = slackText();
    expect(text).toContain("Incomplete run, so the cost sheet was NOT updated");
    // It saw only part of the mail, so it cannot say the sheet matched.
    expect(text).not.toContain("already matched");
    // Every page of a mailbox's invoice list is read, not just the first hundred.
    expect(
      fetched.some((u) => u.includes("gmail.googleapis.com") && u.includes("pageToken=p2"))
    ).toBe(true);
  });

  it("writes nothing to the sheet, and lists what would have changed", async () => {
    inbox = { "teamwork@loveiq.org": ["m1"] };
    await run();
    expect(sheetWrites).toEqual([]);
    expect(slackText()).toContain("Cost sheet NOT updated, these would have changed");
    expect(slackText()).toContain("Vercel 2026/09: -5.00 → -10.00");
  });

  it("writes reconciled figures only from a complete walk", () => {
    expect(shouldWriteSheet([{}], [])).toBe(true);
    expect(shouldWriteSheet([{}], ["no Gmail access to x@loveiq.org"])).toBe(false);
    expect(shouldWriteSheet([], [])).toBe(false);
  });
});

describe("a complete filing run", () => {
  beforeEach(() => {
    gmailOpen = () => true;
  });

  it("counts an email that reached two mailboxes once, converted at the ECB rate", async () => {
    inbox = { "ec@loveiq.org": ["m1"], "teamwork@loveiq.org": ["m1"] };
    await run();
    expect(mockRecord).toHaveBeenCalledWith(
      "file-invoices",
      expect.any(Number),
      "success",
      undefined
    );
    // USD 11.70 at Friday's 1.17 is EUR 10.00, written from September to the last column.
    expect(sheetWrites).toEqual([
      {
        valueInputOption: "USER_ENTERED",
        data: [{ range: "Costs!S2:X2", values: [[-10, -10, -10, -10, -10, -10]] }],
      },
    ]);
    expect(slackText()).toContain("converted to EUR at the ECB reference rate");
  });

  it("says nothing about converting when every invoice was already in euros", async () => {
    inbox = { "ec@loveiq.org": ["m1"] };
    invoiceText = "Total €10.00 EUR";
    await run();
    expect(sheetWrites).toHaveLength(1);
    expect(slackText()).not.toContain("converted to EUR");
  });

  it("counts the direct copy when a group-relayed copy of it was read first", async () => {
    // The relayed copy's sender line does not name the vendor. Marking it seen before that
    // check made the direct copy a duplicate, and the invoice was never counted.
    inbox = { "ec@loveiq.org": ["m1"], "mb@loveiq.org": ["m1"] };
    relayedIn = "ec@loveiq.org";
    await run();
    expect(sheetWrites[0]?.data).toEqual([
      { range: "Costs!S2:X2", values: [[-10, -10, -10, -10, -10, -10]] },
    ]);
  });

  it("stops the carried figure at the last month, sparing a total column after it", async () => {
    inbox = { "ec@loveiq.org": ["m1"] };
    const withTotal = [...HEADER.slice(0, 22), "Total 2026", ...HEADER.slice(22)];
    sheet = [withTotal, vercelRow(withTotal)];
    await run();
    // September (S) to December 2026 (V); the total in W and the months after it untouched.
    expect(sheetWrites[0]?.data).toEqual([
      { range: "Costs!S2:V2", values: [[-10, -10, -10, -10]] },
    ]);
  });

  it("reports a month the sheet has no column for, and records an error", async () => {
    inbox = { "ec@loveiq.org": ["m1"] };
    const noSeptember = HEADER.map((c, i) => (i === 18 ? "Sep" : c));
    sheet = [noSeptember, vercelRow(noSeptember)];
    await run();
    expect(sheetWrites).toEqual([]);
    expect(slackText()).toContain(
      "No month column in the cost sheet, so nothing written for:* Vercel 2026/09"
    );
    expect(slackText()).not.toContain("already matched");
    expect(mockRecord).toHaveBeenCalledWith(
      "file-invoices",
      expect.any(Number),
      "error",
      "no sheet column for Vercel 2026/09"
    );
  });

  it("leaves a dollar invoice it could not convert to a person, and says so", async () => {
    inbox = { "ec@loveiq.org": ["m1"] };
    ecbDown = true;
    await run();
    expect(sheetWrites).toEqual([]);
    const text = slackText();
    expect(text).toContain("could not be read or converted, enter by hand");
    // As it was charged, not as the "OTHER" that keeps it out of the sheet.
    expect(text).toContain("Vercel 2026/09: USD 11.70 on 2026-09-20, no ECB rate for it");
    expect(text).not.toContain("converted to EUR");
    expect(text).not.toContain("already matched");
    // September is closed, so the run did not settle it and must not say it did.
    expect(mockRecord).toHaveBeenCalledWith(
      "file-invoices",
      expect.any(Number),
      "error",
      "not written, needs a person: Vercel 2026/09"
    );
  });

  it("never drops an invoice whose total it cannot read", async () => {
    // Dropped, September was written as -450.78, the readable invoice alone.
    inbox = { "ec@loveiq.org": ["eur", "blank"] };
    more = {
      eur: { day: Date.UTC(2026, 8, 10, 12), text: "Total €450.78 EUR" },
      blank: { day: Date.UTC(2026, 8, 12, 12), text: "Thanks for your business!" },
    };
    await run();
    expect(sheetWrites).toEqual([]);
    expect(slackText()).toContain(
      "Vercel 2026/09: EUR 450.78 + a total that could not be read (2026-09-12)"
    );
    expect(mockRecord).toHaveBeenCalledWith(
      "file-invoices",
      expect.any(Number),
      "error",
      "not written, needs a person: Vercel 2026/09"
    );
  });

  it("reads a stated zero as nothing charged, and a PDF that is not a bill as no invoice", async () => {
    // Round-9 audit: both failed the run as "a total that could not be read", every month.
    const settled = () =>
      expect(mockRecord).toHaveBeenCalledWith(
        "file-invoices",
        expect.any(Number),
        "success",
        undefined
      );
    inbox = { "ec@loveiq.org": ["free"] };
    more = { free: { day: Date.UTC(2026, 8, 10, 12), text: "Total €0.00 EUR" } };
    await run();
    expect(slackText()).not.toContain("could not be read");
    expect(sheetWrites).toEqual([]);
    settled();

    mockRecord.mockClear();
    inbox = { "ec@loveiq.org": ["brochure"] };
    more = {
      brochure: {
        day: Date.UTC(2026, 8, 10, 12),
        text: "Thanks for being a customer.",
        subject: "What is new this autumn",
      },
    };
    await run();
    expect(slackText()).not.toContain("could not be read");
    settled();
  });

  it("fails a no-row vendor only for a month a run could write", async () => {
    // 25 August is only partly inside the window on 3 October: no run can ever write it.
    inbox = { "ec@loveiq.org": ["aug"] };
    more = { aug: { day: Date.UTC(2026, 7, 25, 12), text: "Total €5.00 EUR" } };
    sheet = [HEADER, ["Slack", ...HEADER.slice(1).map(() => -5)]];
    await run();
    expect(slackText()).toContain("No row in the cost sheet for:* Vercel");
    expect(mockRecord).toHaveBeenCalledWith(
      "file-invoices",
      expect.any(Number),
      "success",
      undefined
    );
  });

  it("does not claim every invoice matched when a month was only filed, or none was found", async () => {
    // August is only partly inside the window on 3 October, so it is filed, not compared.
    inbox = { "ec@loveiq.org": ["aug"] };
    more = { aug: { day: Date.UTC(2026, 7, 10, 12), text: "Total €5.00 EUR" } };
    await run();
    expect(slackText()).toContain("Filed but not reconciled");
    expect(slackText()).not.toContain("already matched");

    inbox = {};
    await run();
    expect(slackText()).toContain("No invoice total was found to compare with the cost sheet.");
  });

  it("calls an empty cell blank, not zero", async () => {
    inbox = { "ec@loveiq.org": ["m1"] };
    sheet = [HEADER, vercelRow(HEADER).map((c, i) => (i === 18 ? "" : c))];
    await run();
    expect(slackText()).toContain("Vercel 2026/09: (blank) → -10.00");
  });

  it("counts an invoice once when it comes in two emails", async () => {
    // Supabase's "New invoice" and "Payment received" both carry the invoice's PDF.
    inbox = { "ec@loveiq.org": ["issued", "paid"] };
    more = {
      issued: {
        day: Date.UTC(2026, 8, 30, 10),
        text: "Total €10.00 EUR",
        files: ["Invoice-CBNDLH-00012.pdf"],
      },
      paid: {
        day: Date.UTC(2026, 8, 30, 11),
        text: "Total €10.00 EUR",
        files: ["Invoice-CBNDLH-00012.pdf", "Receipt-CBNDLH-00012.pdf"],
      },
    };
    await run();
    expect(sheetWrites[0]?.data).toEqual([
      { range: "Costs!S2:X2", values: [[-10, -10, -10, -10, -10, -10]] },
    ]);
  });

  it("enters the closed month and carries it forward, and holds the month in progress", async () => {
    // September moves to EUR 12 (a 10 and a 2 proration). October's first invoice, dated the
    // 2nd, is the month in progress: filed, and entered next month once October is complete,
    // so the forecast comes from September's whole month rather than two days of October.
    inbox = { "ec@loveiq.org": ["sep10", "sep2", "oct2"] };
    more = {
      sep10: { day: Date.UTC(2026, 8, 10, 12), text: "Total €10.00 EUR" },
      sep2: { day: Date.UTC(2026, 8, 12, 12), text: "Total €2.00 EUR" },
      oct2: { day: Date.UTC(2026, 9, 2, 12), text: "Total €3.00 EUR" },
    };
    sheet = [HEADER, vercelRow(HEADER).map((c, i) => (i >= 18 ? -10 : c))];
    await run();
    expect(sheetWrites[0]?.data).toEqual([
      { range: "Costs!S2:X2", values: [[-12, -12, -12, -12, -12, -12]] },
    ]);
    expect(slackText()).toContain("entered next month once the month is complete: Vercel 2026/10");
    expect(slackText()).not.toContain("already matched");
  });

  it("holds the month in progress for the next run, even with no column yet, without failing", async () => {
    // On the 3rd the month holds the invoices of the 1st and 2nd. It is not entered at all
    // until it closes, so a missing column is next month's question, and failing the run for
    // it would tell cost_watch that the whole run had settled nothing.
    inbox = { "ec@loveiq.org": ["oct10"] };
    more = { oct10: { day: Date.UTC(2026, 9, 2, 12), text: "Total €10.00 EUR" } };
    const noOctober = HEADER.map((c, i) => (i === 19 ? "Oct" : c));
    sheet = [noOctober, vercelRow(noOctober)];
    await run();
    expect(sheetWrites).toEqual([]);
    expect(slackText()).toContain("entered next month once the month is complete: Vercel 2026/10");
    expect(slackText()).not.toContain("nothing written for");
    expect(mockRecord).toHaveBeenCalledWith(
      "file-invoices",
      expect.any(Number),
      "success",
      undefined
    );
  });

  it("lists every charge of a month it cannot write, not only the unconvertible one", async () => {
    // Typed in from a line naming only the 66.82, the month would be EUR 450.78 short.
    inbox = { "ec@loveiq.org": ["eur", "bare"] };
    more = {
      eur: { day: Date.UTC(2026, 8, 10, 12), text: "Total €450.78 EUR" },
      bare: { day: Date.UTC(2026, 8, 12, 12), text: "Total 66.82" },
    };
    await run();
    expect(sheetWrites).toEqual([]);
    expect(slackText()).toContain(
      "Vercel 2026/09: EUR 450.78 + 66.82 with no currency beside the total"
    );
  });

  it("says a vendor has no row, without calling that an update", async () => {
    inbox = { "ec@loveiq.org": ["m1"] };
    sheet = [HEADER, ["Slack", ...HEADER.slice(1).map(() => -5)]];
    await run();
    expect(slackText()).toContain("No row in the cost sheet for:* Vercel");
    expect(slackText()).not.toContain("Cost sheet updated");
    expect(mockRecord).toHaveBeenCalledWith(
      "file-invoices",
      expect.any(Number),
      "error",
      "not written, needs a person: Vercel 2026/09"
    );
  });
});

describe("Google Ads, which sends no invoice by email", () => {
  beforeEach(() => {
    gmailOpen = () => true;
  });

  it("puts the closed month's spend in while the line still carries the month before", async () => {
    // July's 1,129 typed once and carried: what August and September showed until 2026-10-04.
    sheet = [HEADER, vercelRow(HEADER), adwordsRow(-1129, -1129)];
    adsAnswer = spendOf(AUG_SEP);
    await run();
    expect(sheetWrites[0]?.data).toContainEqual({
      range: "Costs!S3:X3",
      values: [[-1217.94, -1217.94, -1217.94, -1217.94, -1217.94, -1217.94]],
    });
    expect(slackText()).toContain(
      "Adwords 2026/09: -1129.00 → -1217.94 (spend, until the invoice)"
    );
    expect(slackText()).toContain(
      "Google Ads 2026/09 is the month's spend, standing in for the invoice"
    );
    expect(mockRecord).toHaveBeenCalledWith(
      "file-invoices",
      expect.any(Number),
      "success",
      undefined
    );
  });

  it("replaces last month's carried spend after the month before was corrected by hand", async () => {
    // The last run carried August's spend (1,252.99) into September; then August's invoice
    // (1,254.91) was typed into August's cell alone. September still holds the spend.
    sheet = [HEADER, vercelRow(HEADER), adwordsRow(-1254.91, -1252.99)];
    adsAnswer = spendOf(AUG_SEP);
    await run();
    expect(sheetWrites[0]?.data).toContainEqual({
      range: "Costs!S3:X3",
      values: [[-1217.94, -1217.94, -1217.94, -1217.94, -1217.94, -1217.94]],
    });
  });

  it("never replaces a total entered from the invoice", async () => {
    sheet = [HEADER, vercelRow(HEADER), adwordsRow(-1254.91, -1219.31)];
    adsAnswer = spendOf(AUG_SEP);
    await run();
    expect(sheetWrites.flatMap((w) => w.data).some((d) => d.range.endsWith("3:X3"))).toBe(false);
    expect(slackText()).toContain(
      "Google Ads 2026/09: -1219.31 on the sheet, entered from the invoice"
    );
    expect(mockRecord).toHaveBeenCalledWith(
      "file-invoices",
      expect.any(Number),
      "success",
      undefined
    );
  });

  it("fails the run when the spend cannot be read, since the month is not settled", async () => {
    sheet = [HEADER, vercelRow(HEADER), adwordsRow(-1129, -1129)];
    await run();
    expect(sheetWrites.flatMap((w) => w.data).some((d) => d.range.endsWith("3:X3"))).toBe(false);
    expect(slackText()).toContain("Google Ads 2026/09 could not be read from the Google Ads API");
    expect(mockRecord).toHaveBeenCalledWith(
      "file-invoices",
      expect.any(Number),
      "error",
      "not written, needs a person: Adwords 2026/09"
    );
  });

  it("refuses a spend in another currency rather than converting it", async () => {
    sheet = [HEADER, vercelRow(HEADER), adwordsRow(-1129, -1129)];
    adsAnswer = spendOf({ "2026-08": "1400000000", "2026-09": "1400000000" }, "USD");
    await run();
    expect(sheetWrites.flatMap((w) => w.data).some((d) => d.range.endsWith("3:X3"))).toBe(false);
    expect(slackText()).toContain("could not be read from the Google Ads API");
  });
});

describe("which mailboxes are read", () => {
  it("reads every active Workspace account, the billing mailboxes first, and skips the suspended", async () => {
    const asked: string[] = [];
    gmailOpen = (m) => (asked.push(m), true);
    process.env.GOOGLE_WORKSPACE_ADMIN = "ec@loveiq.org";
    directory = [
      { primaryEmail: "hr@novutalent.com" },
      { primaryEmail: "left@loveiq.org", suspended: true },
      { primaryEmail: "mb@loveiq.org" },
      { primaryEmail: "ec@loveiq.org" },
    ];
    inbox = { "ec@loveiq.org": ["m1"] };
    await run();
    expect(asked).toEqual(["ec@loveiq.org", "mb@loveiq.org", "hr@novutalent.com"]);
    expect(sheetWrites[0]?.data).toEqual([
      { range: "Costs!S2:X2", values: [[-10, -10, -10, -10, -10, -10]] },
    ]);
    expect(slackText()).not.toContain("Could not list the Workspace accounts");
  });

  it("falls back to the four billing mailboxes and says so when the directory cannot be read", async () => {
    const asked: string[] = [];
    gmailOpen = (m) => (asked.push(m), true);
    process.env.GOOGLE_WORKSPACE_ADMIN = "ec@loveiq.org";
    directory = null;
    await run();
    expect(asked).toEqual([
      "ec@loveiq.org",
      "mb@loveiq.org",
      "mo@loveiq.org",
      "teamwork@loveiq.org",
    ]);
    expect(slackText()).toContain("Could not list the Workspace accounts");
  });

  it("makes the run incomplete, writing nothing, when an account has no Gmail access", async () => {
    gmailOpen = (m) => m === "ec@loveiq.org";
    process.env.GOOGLE_WORKSPACE_ADMIN = "ec@loveiq.org";
    directory = [{ primaryEmail: "ec@loveiq.org" }, { primaryEmail: "nomail@loveiq.org" }];
    inbox = { "ec@loveiq.org": ["m1"] };
    await run();
    expect(slackText()).toContain("no Gmail access to nomail@loveiq.org");
    expect(sheetWrites).toEqual([]);
  });

  it("lists, but never files, a verified vendor bill outside the four billing mailboxes", async () => {
    gmailOpen = () => true;
    process.env.GOOGLE_WORKSPACE_ADMIN = "ec@loveiq.org";
    directory = [{ primaryEmail: "ec@loveiq.org" }, { primaryEmail: "fh@loveiq.org" }];
    // Someone's own subscription billed to their work address looks exactly like ours.
    inbox = { "fh@loveiq.org": ["m1"] };
    await run();
    expect(sheetWrites).toEqual([]);
    expect(slackText()).toContain("Vendor bills in other inboxes");
    expect(slackText()).toContain("fh@loveiq.org");
  });
});

describe("a vendor on the sheet with no invoice for the closed month", () => {
  beforeEach(() => {
    gmailOpen = () => true;
  });
  const sheetWith = (...rows: unknown[][]) => (sheet = [HEADER, ...rows]);
  const named = (name: string, v: number) =>
    HEADER.map((c, i) => (i === 0 ? name : i < 8 ? "" : v));

  it("names the vendor, and writes no zero", async () => {
    sheetWith(named("Contentsquare", -58.31), named("Slack", 0));
    await run();
    expect(slackText()).toContain(
      "No invoice for September 2026 from: Contentsquare. Cancelled? If so, set its line to 0."
    );
    expect(slackText()).not.toContain("Slack.");
    expect(sheetWrites).toEqual([]);
  });

  it("says nothing for a vendor that did bill that month", async () => {
    inbox = { "ec@loveiq.org": ["m1"] };
    sheetWith(vercelRow(HEADER));
    await run();
    expect(slackText()).not.toContain("No invoice for");
  });

  it("says nothing from a walk that was not complete", async () => {
    gmailOpen = (m) => m === "teamwork@loveiq.org";
    sheetWith(named("Contentsquare", -58.31));
    await run();
    expect(slackText()).not.toContain("No invoice for");
  });
});

describe("bills from senders the filing does not know", () => {
  beforeEach(() => {
    gmailOpen = () => true;
  });
  const day = Date.UTC(2026, 8, 10, 12);

  it("lists an unknown bill, and leaves out CVs, our own receipts and vendors billed without a PDF", async () => {
    inbox = { "ec@loveiq.org": ["new", "cv", "ours", "figma"] };
    more = {
      new: {
        day,
        text: "x",
        subject: "Your invoice for September",
        from: "Billing <ar@newtool.io>",
      },
      cv: { day, text: "x", subject: "Application: recruiter", from: "Anna <anna@gmail.com>" },
      ours: {
        day,
        text: "x",
        subject: "Your receipt from Applied Psychometrics UG #1",
        from: "Applied Psychometrics UG <receipts@stripe.com>",
      },
      figma: { day, text: "x", subject: "Your Figma receipt", from: "Figma <billing@figma.com>" },
    };
    await run();
    const text = slackText();
    expect(text).toContain(
      "Bills from senders the filing doesn't know (not filed, not on the sheet)"
    );
    expect(text).toContain("ar@newtool.io");
    expect(text).toContain("Your invoice for September (ec@loveiq.org, 2026-09-10)");
    expect(text).not.toContain("anna@gmail.com");
    expect(text).not.toContain("stripe.com");
    expect(text).not.toContain("figma.com");
    // Not filed and not on the sheet.
    expect(sheetWrites).toEqual([]);
  });

  it("does not list a group-relayed copy of a vendor's mail that its direct copy accounts for", async () => {
    inbox = { "ec@loveiq.org": ["m1"], "mb@loveiq.org": ["m1"] };
    relayedIn = "ec@loveiq.org";
    await run();
    expect(slackText()).not.toContain("Bills from senders");
  });

  it("shows ten and counts the rest", async () => {
    const ids = Array.from({ length: 12 }, (_, i) => `u${i}`);
    inbox = { "ec@loveiq.org": ids };
    more = Object.fromEntries(
      ids.map((id) => [id, { day, text: "x", subject: "Invoice", from: `<${id}@x.io>` }])
    );
    await run();
    expect(slackText()).toContain("_and 2 more_");
    expect(slackText()).toContain("u9@x.io");
    expect(slackText()).not.toContain("u10@x.io");
  });
});

describe("Paddle, which bills DataForSEO to Mark personally", () => {
  it("is neither written to the sheet nor listed as an unknown sender", async () => {
    gmailOpen = () => true;
    inbox = { "ec@loveiq.org": ["p1"] };
    more = {
      p1: {
        day: Date.UTC(2026, 8, 10, 12),
        text: "Total €50.00 EUR",
        subject: "Payment confirmed",
        from: "Paddle <help@paddle.com>",
      },
    };
    sheet = [HEADER, HEADER.map((c, i) => (i === 0 ? "DataForSEO" : i < 8 ? "" : -1))];
    await run();
    expect(sheetWrites).toEqual([]);
    expect(slackText()).not.toContain("paddle.com");
    expect(slackText()).not.toContain("Bills from senders");
  });
});

describe("a vendor's name is not proof of who sent it", () => {
  const day = Date.UTC(2026, 8, 10, 12);
  const FAIL =
    "mx.google.com; dkim=fail header.i=@vercel.com; spf=fail; dmarc=fail header.from=vercel.com";
  const FORGED = "evil.example; dmarc=pass header.from=vercel.com";
  const ALIEN =
    "mx.google.com; dkim=pass header.i=@evil.example; dmarc=pass header.from=evil.example";
  beforeEach(() => {
    gmailOpen = () => true;
  });

  it("does not file or count a spoofed display name, and reports it as an unknown sender", async () => {
    inbox = { "ec@loveiq.org": ["s"] };
    more = {
      s: { day, text: "Total €999.00 EUR", from: "Vercel Inc. <x@evil.example>", auth: ALIEN },
    };
    await run();
    expect(sheetWrites).toEqual([]);
    expect(slackText()).toContain("x@evil.example");
    expect(slackText()).toContain("doesn't know");
  });

  it("does not file or count a lookalike domain", async () => {
    inbox = { "ec@loveiq.org": ["l"] };
    more = {
      l: { day, text: "Total €999.00 EUR", from: "<billing@vercel.com.evil.example>", auth: ALIEN },
    };
    await run();
    expect(sheetWrites).toEqual([]);
    expect(slackText()).toContain("billing@vercel.com.evil.example");
  });

  it("does not file or count a vendor mail with no, failing or forged authentication, and says so", async () => {
    inbox = { "ec@loveiq.org": ["none", "fail", "forged"] };
    more = {
      none: { day, text: "Total €999.00 EUR", auth: null },
      fail: { day, text: "Total €999.00 EUR", auth: FAIL },
      forged: { day, text: "Total €999.00 EUR", auth: FORGED },
    };
    await run();
    expect(sheetWrites).toEqual([]);
    expect(slackText()).toContain("sender could not be verified");
    expect(slackText()).toContain("invoice@vercel.com");
    expect(slackText()).not.toContain("999");
  });

  it("trusts only the topmost Authentication-Results: a forged one below a failing one is not filed", async () => {
    inbox = { "ec@loveiq.org": ["f"] };
    // Gmail's own header (failing) is on top; the sender wrote a passing "mx.google.com" one below.
    more = {
      f: {
        day,
        text: "Total €999.00 EUR",
        auth: [FAIL, "mx.google.com; dmarc=pass header.from=vercel.com"],
      },
    };
    await run();
    expect(sheetWrites).toEqual([]);
    expect(slackText()).toContain("sender could not be verified");
  });

  it("files a genuine, aligned message (DMARC on a subdomain, or DKIM alone)", async () => {
    inbox = { "ec@loveiq.org": ["a", "b"] };
    more = {
      a: {
        day,
        text: "Total €10.00 EUR",
        from: "Vercel <n@mail.vercel.com>",
        auth: "mx.google.com; dmarc=pass (p=NONE) header.from=mail.vercel.com",
      },
      b: {
        day: day + 1000,
        text: "Total €5.00 EUR",
        auth: "mx.google.com; dkim=pass header.d=vercel.com; spf=fail",
      },
    };
    await run();
    expect(sheetWrites[0]?.data[0]?.values[0]?.[0]).toBe(-15);
    expect(slackText()).not.toContain("could not be verified");
  });

  it("reads no method out of a comment or a quoted address the sender chose", async () => {
    inbox = { "ec@loveiq.org": ["c", "q"] };
    more = {
      // Google's comment quotes the envelope address, which the sender picks.
      c: {
        day,
        text: "Total €999.00 EUR",
        auth: "mx.google.com; spf=pass (google.com: domain of x; dkim=pass header.i=@vercel.com ) smtp.mailfrom=x@evil.example; dmarc=fail header.from=vercel.com",
      },
      q: {
        day: day + 1000,
        text: "Total €999.00 EUR",
        auth: 'mx.google.com; spf=pass smtp.mailfrom="x; dkim=pass header.i=@vercel.com ;"@evil.example',
      },
    };
    await run();
    expect(sheetWrites).toEqual([]);
    expect(slackText()).toContain("sender could not be verified");
  });

  it("files a bill whose genuine Gmail stamp quotes header.b, as real ones do", async () => {
    inbox = { "ec@loveiq.org": ["r"] };
    more = {
      r: {
        day,
        text: "Total €12.00 EUR",
        auth: 'mx.google.com; dkim=pass header.i=@vercel.com header.s=s1 header.b="F5TUXa/V"; dkim=pass header.i=@amazonses.com header.s=224i; spf=pass (google.com: domain of bounces+1-2=loveiq.org@em.vercel.com designates 1.2.3.4 as permitted sender) smtp.mailfrom=bounces+1-2=loveiq.org@em.vercel.com; dmarc=pass (p=REJECT sp=REJECT dis=NONE) header.from=vercel.com',
      },
    };
    await run();
    expect(sheetWrites[0]?.data[0]?.values[0]?.[0]).toBe(-12);
    expect(slackText()).not.toContain("could not be verified");
  });

  it("needs DMARC for exactly the From domain, not another one under the vendor", async () => {
    inbox = { "ec@loveiq.org": ["d"] };
    more = {
      d: {
        day,
        text: "Total €999.00 EUR",
        auth: "mx.google.com; dmarc=pass header.from=mail.vercel.com",
      },
    };
    await run();
    expect(sheetWrites).toEqual([]);
    expect(slackText()).toContain("sender could not be verified");
  });

  it("takes Google billing only from payments-noreply@google.com", async () => {
    inbox = { "ec@loveiq.org": ["g"] };
    more = {
      g: {
        day,
        text: "Total €999.00 EUR",
        subject: "Google Workspace invoice",
        from: "Google Calendar <calendar-notification@google.com>",
        auth: "mx.google.com; dkim=pass header.i=@google.com; dmarc=pass header.from=google.com",
      },
    };
    await run();
    expect(sheetWrites).toEqual([]);
    expect(slackText()).toContain("calendar-notification@google.com");
  });

  it("skips mail written inside a mailbox (sent or a draft), whatever its headers claim", async () => {
    inbox = { "ec@loveiq.org": ["s1", "d1"] };
    more = {
      s1: { day, text: "Total €999.00 EUR", labels: ["SENT"] },
      d1: { day: day + 1000, text: "Total €999.00 EUR", labels: ["DRAFT"] },
    };
    await run();
    expect(sheetWrites).toEqual([]);
    expect(slackText()).not.toContain("999");
  });
});

describe("the vendors billed without a PDF", () => {
  it("no longer lists Upwork, a one-time job", () => {
    expect(NEVER_ATTACHES.map((n) => n.sheetName)).toEqual([
      "Figma",
      "Adwords",
      "ChatGPT",
      "Domain - united-domains",
    ]);
  });
});
