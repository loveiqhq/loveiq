/**
 * The Libido Blueprint's tables: the private texts (libido_blueprint_text: the licensed questions, and
 * the report's Text Library under "report:" keys, both filled from local files, never from this public
 * repo), finished surveys with their private report link (libido_blueprint_response), and the details
 * screen kept apart from the answers (libido_blueprint_contact).
 */
import { createHash, createHmac, randomBytes } from "node:crypto";

import { supabaseFetch } from "@features/admin/server/supabase";
import { DESIRE_SHEET_COPY_VERSION } from "@features/survey/surveySheetsCopy";
import type { UnlockReason } from "@features/unlock-feedback/logic/reasons";
import { signingKey } from "@shared/auth/signing-key";
import { reportingDay } from "@shared/time/reporting-day";
import { sanitizeUtmSource } from "@shared/url/utm";

import type { Answers } from "../logic/items";
import type { EvidenceRow, RarityRow, ReportTexts, TextRow } from "../logic/report";
import type { LibidoResult } from "../logic/score";

/**
 * The tables the team's Drive copy and Jarvis leave out: answers about people's sex lives and mood,
 * their contacts and requests, how far they got, and the licensed questionnaire wording. The consent
 * names only the person's own report (DPIA §8). AP's raw data explorer lists all but the wording,
 * masked (Eman, as data protection officer, 27 Dec 2026). PostHog's copy of the database gets all but
 * the wording and the name (Eman, 27 Dec 2026; privacy policy §7.4). The sales,
 * `libido_blueprint_payment`, hold none of that.
 */
export const LIBIDO_PRIVATE_TABLES: ReadonlySet<string> = new Set([
  "libido_blueprint_response",
  "libido_blueprint_contact",
  "libido_blueprint_request",
  "libido_blueprint_step",
  "libido_blueprint_text",
]);

/** Staging only until launch: the page and the submit route answer 404 unless this is "true". */
export const libidoBlueprintEnabled = (): boolean =>
  process.env.LIBIDO_BLUEPRINT_ENABLED === "true";

/** Sanjin's "Survey Spec · Final", version 1.5 (17 Dec 2026). */
export const SPEC_VERSION = "1.5";
/**
 * The consent screen's wording, stored as `consent_version` with the time it was given (L14). Bump
 * when the words change (LibidoConsent). It covers the answers for the report only: the privacy policy
 * has the rest, research (Mark, 23 Dec 2026, M13) and PostHog's recording (Eman, 27 Dec 2026).
 */
export const CONSENT_VERSION = "libido-consent-2026-12-23";
/** The newsletter switch's wording (DET.OPTIN; offers and clicks named since 30 Dec 2026), kept with a yes. */
export const OPTIN_TERMS_VERSION = "libido-optin-2026-12-30";

export interface LicensedText {
  text: string;
  /** Answer labels in value order; for a 0 to 8 scale, its two ends. */
  labels: string[] | null;
}
export interface TextDbRow {
  key: string;
  text: string;
  labels: string[] | null;
}

const TTL_MS = 5 * 60_000;
/** The API's own cap: only at this size does supabaseFetch take a full page for paging, not a cut-short read. */
const PAGE = 1_000;
/** Far above the ~1,300 rows there are; an API that ignored the offset would otherwise page forever. */
const MAX_ROWS = 20_000;

/** Every matching row, page by page, so a row cap on the API can never cut the texts short. */
async function readTexts(filter: string): Promise<TextDbRow[]> {
  const out: TextDbRow[] = [];
  for (let offset = 0; ; offset += PAGE) {
    if (offset >= MAX_ROWS) throw new Error("libido_blueprint_text read did not end");
    const res = await supabaseFetch(
      `/rest/v1/libido_blueprint_text?select=key,text,labels&${filter}&order=key&limit=${PAGE}&offset=${offset}`
    );
    if (!res.ok) throw new Error(`libido_blueprint_text read failed: ${res.status}`);
    const rows = (await res.json()) as TextDbRow[];
    if (!rows.length) return out;
    out.push(...rows);
  }
}

let licensed: { at: number; rows: Map<string, LicensedText> } | null = null;

/** The licensed questions with their labels, by item id, and their guide lines (`guideKey`). */
export async function licensedText(): Promise<Map<string, LicensedText>> {
  if (licensed && Date.now() - licensed.at < TTL_MS) return licensed.rows;
  const rows = await readTexts("key=not.like.report%3A*");
  licensed = {
    at: Date.now(),
    rows: new Map(rows.map((r) => [r.key, { text: r.text, labels: r.labels }])),
  };
  return licensed.rows;
}

let report: { at: number; texts: ReportTexts & { version: string } } | null = null;

/**
 * The report's texts (Text Library · Final): "report:<block id>" holds the text, "report:<id>:men"
 * the men's version where it differs, "report:rarity|Women|18-39|<mix>" a Rarity table row with its
 * share as the label, and "report:_version" which library the rows came from.
 */
export async function reportTexts(): Promise<ReportTexts & { version: string }> {
  if (report && Date.now() - report.at < TTL_MS) return report.texts;
  const texts = reportTextsFromRows(await readTexts("key=like.report%3A*"));
  if (!texts.blocks.size) throw new Error("libido_blueprint_text holds no report texts");
  report = { at: Date.now(), texts };
  return report.texts;
}

/**
 * The "report:" rows as the engine reads them. The AI paragraph's material (Text Library, sheet "AI ·
 * Reason material") comes along as blocks "ai|<row id>" and "ai|<row id>:men" (logic/aiFacts.ts).
 */
export function reportTextsFromRows(rows: readonly TextDbRow[]): ReportTexts & { version: string } {
  const blocks = new Map<string, TextRow>();
  const rarity = new Map<string, RarityRow>();
  const evidence: [string, EvidenceRow][] = [];
  const mythEvidence = new Map<string, string>();
  let version = "unknown";
  for (const { key, text, labels } of rows) {
    if (!key.startsWith("report:")) continue;
    const k = key.slice("report:".length);
    if (k === "_version") version = text;
    else if (k.startsWith("rarity|"))
      rarity.set(k.slice("rarity|".length), { share: Number(labels?.[0]), text });
    // The Evidence sheet, "ev|<row order>|<id>" with "Used in" as its label, and the myths' evidence ids.
    else if (k.startsWith("ev|")) {
      const [, order = "", id = ""] = k.split("|");
      evidence.push([order, { id, source: text, usedIn: labels?.[0] ?? "" }]);
    } else if (k.startsWith("mythev|")) mythEvidence.set(k.slice("mythev|".length), text);
    else if (k.endsWith(":men")) {
      const id = k.slice(0, -":men".length);
      blocks.set(id, { ...blocks.get(id), w: blocks.get(id)?.w ?? "", m: text });
    } else if (k.endsWith(":people")) {
      const id = k.slice(0, -":people".length);
      blocks.set(id, { ...blocks.get(id), w: blocks.get(id)?.w ?? "", o: text });
    } else blocks.set(k, { m: null, ...blocks.get(k), w: text });
  }
  evidence.sort(([a], [b]) => a.localeCompare(b));
  return { blocks, rarity, version, evidence: evidence.map(([, row]) => row), mythEvidence };
}

export const hashToken = (token: string): string =>
  createHash("sha256").update(token).digest("hex");

/**
 * A private report link's token: a signature over the report's id, with a key only the server holds.
 * Without a secret to sign with it's random, so no later email can carry it again.
 */
const reportToken = (id: string): string =>
  createHmac("sha256", signingKey("libido-report-link/v1") ?? randomBytes(32))
    .update(id)
    .digest()
    .subarray(0, 24)
    .toString("base64url");

/** A report's private link (its path), and the hash of its token, which is all we keep of it. */
export function reportLink(id: string): { path: string; hash: string } {
  const token = reportToken(id);
  return { path: `/libido-blueprint/report/${token}`, hash: hashToken(token) };
}

/**
 * The same link for a later email, or null when it doesn't open the report any more: its hash went
 * when the survey was erased, or the server's secret has changed since (a link sent before still works).
 */
export function reportPathAgain(report: {
  id: string;
  report_token_hash: string | null;
}): string | null {
  const { path, hash } = reportLink(report.id);
  return hash === report.report_token_hash ? path : null;
}

/**
 * Who a report not paid for yet is in our own count of how far readers get (libido_blueprint_step,
 * logic/steps.ts): an id made from its link, which no table keeps, so that the row holds nothing that
 * names the reader or their answers, and its survey's day. Someone who comes back counts once, beside
 * the survey they finished. Null once paid.
 */
export function reportCounter(
  token: string,
  report: Pick<StoredResponse, "created_at" | "unlocked_at">
): { visitor_id: string; day: string } | null {
  if (report.unlocked_at) return null;
  return { visitor_id: stepsId(token), day: reportingDay(new Date(report.created_at)) };
}

/** The table's id is a UUID, so the hash is written as one (version 4). */
function stepsId(token: string): string {
  const h = hashToken(`steps|${token}`);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** The same id from the report's own, for an export or erasure (features/admin/server/data-subject.ts). */
export const reportStepsId = (id: string): string => stepsId(reportToken(id));

/** One finished survey: the answers, the server's result, when consent was given, the private link. */
export interface Survey {
  /** Made before it is saved, because its link is made from it (reportLink). */
  id: string;
  answers: Answers;
  result: LibidoResult;
  consentAt: string;
  tokenHash: string;
  reportVersion: string;
  previousResponseId: string | null;
  /** The ad, email or site that brought the visit, as its link names it. */
  cameFrom?: Partial<Record<"utm_source" | "utm_medium" | "utm_campaign", string>>;
}

export interface Contact {
  email: string;
  name: string | null;
  optin: boolean;
  /** The State of Desire box was ticked ("Email me a 5€ off code"). The code: server/stateOfDesire.ts. */
  stateOfDesire?: boolean;
}

/**
 * Stores a finished survey and, apart from its answers, the details screen. One call
 * writes both rows or neither (libido_blueprint_save): answers without their details could never be
 * found for the person who asks to see or erase them. The email is stored trimmed and in lower case.
 * A State of Desire tick is stamped with its time and the version of the box's words, which are the
 * main survey's sheet's.
 */
export async function saveSurvey(s: Survey, c: Contact): Promise<void> {
  const res = await supabaseFetch("/rest/v1/rpc/libido_blueprint_save", {
    method: "POST",
    body: JSON.stringify({
      p_response: {
        id: s.id,
        spec_version: SPEC_VERSION,
        consent_version: CONSENT_VERSION,
        consent_at: s.consentAt,
        answers: s.answers,
        result: s.result,
        report_token_hash: s.tokenHash,
        report_version: s.reportVersion,
        previous_response_id: s.previousResponseId,
        utm_source: sanitizeUtmSource(s.cameFrom?.utm_source) ?? null,
        utm_medium: sanitizeUtmSource(s.cameFrom?.utm_medium) ?? null,
        utm_campaign: sanitizeUtmSource(s.cameFrom?.utm_campaign) ?? null,
      },
      p_contact: {
        email: c.email.trim().toLowerCase(),
        name: c.name?.trim() || null,
        newsletter_optin: c.optin,
        optin_terms_version: c.optin ? OPTIN_TERMS_VERSION : null,
        ...(c.stateOfDesire && {
          state_of_desire_opt_in_at: new Date().toISOString(),
          state_of_desire_opt_in_version: DESIRE_SHEET_COPY_VERSION,
        }),
      },
    }),
  });
  if (!res.ok) throw new Error(`libido_blueprint_save failed: ${res.status}`);
}

/** The details screen's address, name and yes to hints for this report, or null. */
export async function contactFor(
  responseId: string
): Promise<{ email: string; name: string | null; newsletter_optin: boolean } | null> {
  const res = await supabaseFetch(
    `/rest/v1/libido_blueprint_contact?select=email,name,newsletter_optin&response_id=eq.${encodeURIComponent(responseId)}&limit=1`
  );
  if (!res.ok) return null;
  const [row] = (await res.json()) as {
    email: string;
    name: string | null;
    newsletter_optin: boolean;
  }[];
  return row ?? null;
}

/** `reportPathAgain` for one report, or null when it can't be looked up. */
export async function reportPathOf(responseId: string): Promise<string | null> {
  const res = await supabaseFetch(
    `/rest/v1/libido_blueprint_response?select=id,report_token_hash&id=eq.${encodeURIComponent(responseId)}&limit=1`
  );
  if (!res.ok) return null;
  const [row] = (await res.json()) as { id: string; report_token_hash: string | null }[];
  return row ? reportPathAgain(row) : null;
}

/**
 * A report's row in email_journey_send, one per email: what went to its reader, or the receipt's copy
 * to a buyer who isn't the reader.
 */
export const sendTarget = (id: string, to: "reader" | "payer" = "reader"): string =>
  `libido:${id}${to === "payer" ? "-payer" : ""}`;

/** The newest earlier report for this email, so a retake sits next to it (Fatih's table: Retake). */
export async function previousResponseId(email: string): Promise<string | null> {
  const e = encodeURIComponent(email.trim().toLowerCase());
  const res = await supabaseFetch(
    `/rest/v1/libido_blueprint_contact?select=response_id&email=eq.${e}&order=created_at.desc&limit=1`
  );
  if (!res.ok) return null;
  const [row] = (await res.json()) as { response_id: string }[];
  return row?.response_id ?? null;
}

/**
 * One reason page's paragraph once written (server/aiParagraphs.ts): the model's ("ai"), or our
 * stand-in sentences after three paragraphs failed the checks ("stand-in"), with the calls it took.
 */
export interface StoredParagraph {
  text: string;
  source: "ai" | "stand-in";
  attempts: number;
  model: string;
  at: string;
}
/** libido_blueprint_response.ai: the paragraphs by reason code ({ D1: { text, source, … } }). */
export type StoredAi = Partial<Record<string, StoredParagraph>>;

export interface StoredResponse {
  id: string;
  created_at: string;
  answers: Answers;
  result: LibidoResult;
  unlocked_at: string | null;
  ai: StoredAi | null;
  /** What the reader asked for on the report's last pages and hasn't taken back. */
  libido_blueprint_request?: HeldRequest[];
}

/**
 * What a reader can ask for on the report's last pages (libido_blueprint_request.kind). The table's one
 * other kind is held_back, the answer to our last email (saveHeldBack).
 */
export const REQUEST_KINDS = [
  "retake_reminder",
  "stress_guide",
  "therapist",
  "novelty_guide",
] as const;
export type RequestKind = (typeof REQUEST_KINDS)[number];
/** One that still stands: the reminder with its day, and when it was asked for. */
export interface HeldRequest {
  kind: RequestKind;
  remind_on: string | null;
  updated_at: string;
}

/**
 * A reader's reminder or notify-me request, one row per report and kind. Turning it off stamps
 * cancelled_at and leaves the day as it was. The table's price column is unused since 21 Dec 2026,
 * when the Novelty guide's card became a notify me (Mark, M2).
 */
export async function saveRequest(
  responseId: string,
  kind: RequestKind,
  on: boolean,
  remindOn: string | null
): Promise<void> {
  // Asked for again, it is due again, whether or not an earlier one went out.
  await writeRequest(
    responseId,
    kind,
    on
      ? { remind_on: remindOn, cancelled_at: null, sent_at: null }
      : { cancelled_at: new Date().toISOString() }
  );
}

/** A reader's answer to "What held you back?": one per report, the last one given. */
export const saveHeldBack = (responseId: string, answer: UnlockReason): Promise<void> =>
  writeRequest(responseId, "held_back", { answer });

/** The answer we have, for its page alone: the report never gets it (responseByToken). */
export async function heldBackAnswer(responseId: string): Promise<UnlockReason | null> {
  const res = await supabaseFetch(
    `/rest/v1/libido_blueprint_request?response_id=eq.${responseId}&kind=eq.held_back&select=answer`
  );
  if (!res.ok) throw new Error(`libido_blueprint_request read failed: ${res.status}`);
  const [row] = (await res.json()) as { answer: UnlockReason }[];
  return row?.answer ?? null;
}

async function writeRequest(responseId: string, kind: string, row: object): Promise<void> {
  const res = await supabaseFetch(
    "/rest/v1/libido_blueprint_request?on_conflict=response_id,kind",
    {
      method: "POST",
      headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify({
        response_id: responseId,
        kind,
        ...row,
        updated_at: new Date().toISOString(),
      }),
    }
  );
  if (!res.ok) throw new Error(`libido_blueprint_request write failed: ${res.status}`);
}

/** A retake reminder whose day has come, and who to write to. */
export interface DueReminder {
  response_id: string;
  remind_on: string;
  libido_blueprint_response: { libido_blueprint_contact: { email: string; name: string | null } };
}

/**
 * The retake reminders to email: still on, not sent, their report still open, and their day today
 * or in the week before. A missed day is made up; an older one would come as a surprise.
 */
export async function dueReminders(now: Date): Promise<DueReminder[]> {
  const day = (ago: number) =>
    new Date(now.getTime() - ago * 86_400_000).toISOString().slice(0, 10);
  const res = await supabaseFetch(
    "/rest/v1/libido_blueprint_request?select=response_id,remind_on,libido_blueprint_response!inner(libido_blueprint_contact!inner(email,name))" +
      "&kind=eq.retake_reminder&cancelled_at=is.null&sent_at=is.null" +
      `&remind_on=gte.${day(7)}&remind_on=lte.${day(0)}` +
      "&libido_blueprint_response.unlocked_at=not.is.null&order=remind_on.asc"
  );
  if (!res.ok) throw new Error(`libido_blueprint_request read failed: ${res.status}`);
  return (await res.json()) as DueReminder[];
}

/**
 * Marks a reminder sent, before its email goes: Amazon SES has no once-only key, so this is what
 * keeps it to one. False when it was sent, moved to another day or turned off since it was read.
 */
export async function claimReminder(r: DueReminder): Promise<boolean> {
  const res = await patchReminder(
    `${r.response_id}&remind_on=eq.${r.remind_on}&cancelled_at=is.null&sent_at=is.null`,
    new Date().toISOString()
  );
  return ((await res.json()) as unknown[]).length > 0;
}

/** Gives a claimed reminder back when its email didn't go, for the next day's run. */
export const releaseReminder = (r: DueReminder) => patchReminder(r.response_id, null);

async function patchReminder(filter: string, sentAt: string | null): Promise<Response> {
  const res = await supabaseFetch(
    `/rest/v1/libido_blueprint_request?select=response_id&kind=eq.retake_reminder&response_id=eq.${filter}`,
    {
      method: "PATCH",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify({ sent_at: sentAt }),
    }
  );
  if (!res.ok) throw new Error(`libido_blueprint_request sent_at write failed: ${res.status}`);
  return res;
}

/** Stores a report's paragraphs, only while the report is unlocked (none are written before). */
export async function saveReasonParagraphs(responseId: string, ai: StoredAi): Promise<void> {
  const res = await supabaseFetch(
    `/rest/v1/libido_blueprint_response?id=eq.${encodeURIComponent(responseId)}&unlocked_at=not.is.null`,
    {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ ai }),
    }
  );
  if (!res.ok) throw new Error(`libido_blueprint_response ai update failed: ${res.status}`);
}

/** The response behind a private report link, or null for an unknown or malformed token. */
export async function responseByToken(token: string): Promise<StoredResponse | null> {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return null;
  const res = await supabaseFetch(
    `/rest/v1/libido_blueprint_response?select=id,created_at,answers,result,unlocked_at,ai,libido_blueprint_request(kind,remind_on,updated_at)&libido_blueprint_request.cancelled_at=is.null&libido_blueprint_request.kind=neq.held_back&report_token_hash=eq.${hashToken(token)}&limit=1`
  );
  if (!res.ok) throw new Error(`libido_blueprint_response read failed: ${res.status}`);
  const [row] = (await res.json()) as StoredResponse[];
  return row ?? null;
}
