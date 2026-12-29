/**
 * AP-Analytics' Emails pages (Marcus's board "Assessment A · Emails", LoveIQ Sync 5 Nov 2026: one
 * page of every email under Reports, and each assessment's own; 9 Nov: test versions split out).
 * Every email we send: how many arrive, are opened and clicked, and how many readers then did
 * what the email is sent for, per email and per version.
 *
 * Two sources, never both for one email on one day (EMAILS says which):
 * - Per email (email_message_event, kept by the email webhook from the stage and sub tags): an
 *   email belongs to the day it was sent and every later event of it counts; the team and our
 *   own probes are left out; the goal is read per reader, within 7 days of the send. Survey
 *   paused goes to an unfinished survey, before there is a reader: its sends come from their own
 *   log (email_journey_send) and their events by the email's id (resend_webhook_event), the
 *   team's own tests in (fetchNoReader). The Libido Blueprint's readers have no LoveIQ survey: their
 *   emails are read the same way, a purchase by the report each is about, the team's left out.
 * - Resend's daily tallies (email_experiment_event, per test version), for an email no reader can
 *   be named for (share, invite; survey paused until 18 Oct 2026): an event counts on its own
 *   day, the team's own tests are in, and a reader clicking twice counts twice, so each
 *   version's opens, clicks and complaints are capped at the emails it delivered.
 * The tallies of Survey done, the receipts, share and invite also hold staging's test emails
 * (staging sends through the same Resend account: on 3 Nov, 22 sent = 10 here + 12 on staging),
 * so those emails are counted from EMAIL_TAGS_FROM, per reader, and not before.
 *
 * One read per range (ap_emails); every rule is here, over its payload, so each one is tested.
 * The overall page also reads the newsletters' readers (ap_newsletter) and every email by its
 * template (ap_email_templates: every send, the team's own included, by its send day): without
 * them it shows those parts as unavailable, never the page failing.
 */
import { isNewsletterStage, NEWSLETTERS } from "@features/newsletter/logic/catalog";
import { isUnlockReason } from "@features/unlock-feedback/logic/reasons";
import { fetchAllRows, supabaseFetch } from "@features/admin/server/supabase";
import { reportingDay, reportingDayStart } from "@shared/time/reporting-day";

import { head, type PageHead, type Table, type Tile } from "./common";
import { addDays } from "./days";
import { holdoutTable, type HoldoutReader } from "./email-holdout";
import { classifySource } from "./facts";
import {
  beforeData,
  bucketCaption,
  buckets,
  comparisonRange,
  rangeLabel,
  trendBuckets,
  type ApFilters,
} from "./filters";
import { fetchEmailReaders } from "./libido-blueprint";
import { ratio, sameAge } from "./metrics";
import { BOT_MS } from "./unlock-feedback";

import {
  CLICK_DAYS,
  COUNTED_FROM,
  EMAIL_TAGS_FROM,
  EMAILS,
  GOAL_DAYS,
  LIBIDO_STAGES,
  MIN_DELIVERED,
  OPENS_FROM,
  NO_READER,
  OTHER_NEWSLETTERS,
  countedFrom,
  goalsByStage,
  type AssessmentKey,
  type EmailDef,
  type EmailKind,
  type Funnel,
  type GoalKind,
  type Scope,
} from "./email-registry";

export * from "./email-registry";

// ---------------------------------------------------------------------------------------------
// The function's payload.

export interface Msg {
  stage: string;
  variant: string | null;
  sentAt: string;
  deliveredAt: string | null;
  openedAt: string | null;
  clickedAt: string | null;
  /** Newsletter issues only: the first click on the main call to action, and on any other link. */
  clickedMainAt: string | null;
  clickedOtherAt: string | null;
  bouncedAt: string | null;
  complainedAt: string | null;
  src: string | null;
  med: string | null;
  goalAt: string | null;
  goalReason: string | null;
  /**
   * False for a send whose delivery, opens and clicks were never kept (survey paused's before
   * 5 Dec 2026, 20:23 Berlin): it counts as sent, and in no share.
   */
  kept?: boolean;
}

export interface TallyRow {
  experiment: string;
  arm: string;
  day: string;
  event: string;
  n: number;
}

export interface EmailsData {
  msgs: Msg[];
  tallies: TallyRow[];
  unsubs: Array<{ campaign: string | null; day: string; n: number }>;
  finished: Array<{ day: string; src: string | null; med: string | null; n: number }>;
}

const str = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);
const num = (v: unknown): number => {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : 0;
};
const list = (
  o: Record<string, unknown>,
  k: string,
  fn = "ap_emails"
): Record<string, unknown>[] => {
  if (!Array.isArray(o[k])) throw new Error(`${fn}: unexpected shape`);
  return o[k] as Record<string, unknown>[];
};

/** The function's JSON, checked: a part that is missing stops the page, it never reads as zero. */
export function parseEmails(raw: unknown): EmailsData {
  const o = raw as Record<string, unknown> | null;
  if (!o || typeof o !== "object") throw new Error("ap_emails: unexpected shape");
  return {
    msgs: list(o, "msgs").map((m) => ({
      stage: String(m.stage),
      variant: str(m.variant),
      sentAt: String(m.sent_at),
      deliveredAt: str(m.delivered_at),
      openedAt: str(m.opened_at),
      clickedAt: str(m.clicked_at),
      clickedMainAt: str(m.clicked_main_at),
      clickedOtherAt: str(m.clicked_other_at),
      bouncedAt: str(m.bounced_at),
      complainedAt: str(m.complained_at),
      src: str(m.src),
      med: str(m.med),
      goalAt: str(m.goal_at),
      goalReason: str(m.goal_reason),
    })),
    tallies: list(o, "tallies").map((t) => ({
      experiment: String(t.experiment),
      arm: String(t.arm),
      day: String(t.day),
      event: String(t.event),
      n: num(t.n),
    })),
    unsubs: list(o, "unsubs").map((u) => ({
      campaign: str(u.campaign),
      day: String(u.day),
      n: num(u.n),
    })),
    finished: list(o, "finished").map((f) => ({
      day: String(f.day),
      src: str(f.src),
      med: str(f.med),
      n: num(f.n),
    })),
  };
}

export async function fetchEmails(from: string, to: string): Promise<EmailsData> {
  const [res, noReader] = await Promise.all([
    supabaseFetch("/rest/v1/rpc/ap_emails", {
      method: "POST",
      body: JSON.stringify({ p_from: from, p_to: to, p_goals: goalsByStage() }),
      timeoutMs: 30_000,
    }),
    fetchNoReader(from, to),
  ]);
  if (!res.ok) throw new Error(`ap_emails failed (${res.status})`);
  const data = parseEmails(await res.json());
  return { ...data, msgs: [...data.msgs, ...noReader] };
}

/**
 * The sends in [from, to] (Berlin days) of survey paused and of the Libido Blueprint's emails, from
 * our own log: ap_emails keeps an email by its LoveIQ reader, and the first go to an unfinished
 * survey, the others to that test's own readers. Each send's delivery, opens, clicks, bounce and
 * complaint are the email service's first events with its id; ids are kept from 5 Dec 2026 (20:23
 * Berlin), so a send before has none (kept false). A read that fails stops the page.
 */
export async function fetchNoReader(from: string, to: string): Promise<Msg[]> {
  const keys = [...NO_READER, ...LIBIDO_STAGES].join(",");
  const since = reportingDayStart(from);
  const until = reportingDayStart(addDays(to, 1)).toISOString();
  // A day earlier for the events: they aren't kept in order, so a delivery can come first.
  const eventsSince = new Date(since.getTime() - 86_400_000).toISOString();
  const [sends, events] = await Promise.all([
    fetchAllRows<{ email_key: string; target: string; sent_at: string; resend_id: string | null }>(
      `/rest/v1/email_journey_send?email_key=in.(${keys})&status=eq.sent&sent_at=gte.${since.toISOString()}&sent_at=lt.${until}&select=email_key,target,sent_at,resend_id&order=id.asc`
    ),
    fetchAllRows<{ message_id: string | null; event_type: string; received_at: string }>(
      `/rest/v1/resend_webhook_event?template=in.(${keys})&received_at=gte.${eventsSince}&select=message_id,event_type,received_at&order=id.asc`
    ),
  ]);
  if (!sends || !events) throw new Error("the emails' own send log: unreadable");
  const isLibido = (x: { email_key: string }) => LIBIDO_STAGES.includes(x.email_key);
  const readerOf = await fetchEmailReaders(sends.filter(isLibido).map((x) => x.target));
  const goals = goalsByStage();
  const first = new Map<string, string>();
  for (const e of events) {
    const k = `${e.message_id} ${e.event_type}`;
    const seen = first.get(k);
    if (!seen || Date.parse(e.received_at) < Date.parse(seen)) first.set(k, e.received_at);
  }
  const ids = new Set(events.map((e) => e.message_id));
  return sends.flatMap((x): Msg[] => {
    const reader = isLibido(x) ? readerOf(x.target, x.sent_at) : { boughtAt: null };
    if (!reader) return [];
    const at = (type: string) =>
      x.resend_id ? (first.get(`${x.resend_id} email.${type}`) ?? null) : null;
    const msg: Msg = {
      stage: x.email_key,
      variant: null,
      sentAt: x.sent_at,
      deliveredAt: at("delivered"),
      openedAt: at("opened"),
      clickedAt: at("clicked"),
      clickedMainAt: null,
      clickedOtherAt: null,
      bouncedAt: at("bounced"),
      complainedAt: at("complained"),
      src: null,
      med: null,
      goalAt: goals[x.email_key] === "buy_full" ? reader.boughtAt : null,
      goalReason: null,
      kept: x.resend_id !== null && ids.has(x.resend_id),
    };
    return [msg];
  });
}

/** The newsletters' readers (ap_newsletter), the team left out. */
export interface NewsletterData {
  /** Now, whatever the range. */
  subscribers: Array<{ newsletter: string; active: number; paused: number }>;
  /** Enrolled in the range, per source (a new opt-in, or an earlier one in a weekly batch). */
  enrolled: Array<{ newsletter: string; source: string; n: number }>;
  /** Changes on the email preferences page in the range: saved, paused, unsubscribed, resubscribed. */
  events: Array<{ newsletter: string; kind: string; reason: string | null; n: number }>;
}

export function parseNewsletter(raw: unknown): NewsletterData {
  const o = raw as Record<string, unknown> | null;
  if (!o || typeof o !== "object") throw new Error("ap_newsletter: unexpected shape");
  const fn = "ap_newsletter";
  return {
    subscribers: list(o, "subscribers", fn).map((x) => ({
      newsletter: String(x.newsletter),
      active: num(x.active),
      paused: num(x.paused),
    })),
    enrolled: list(o, "enrolled", fn).map((x) => ({
      newsletter: String(x.newsletter),
      source: String(x.source),
      n: num(x.n),
    })),
    events: list(o, "events", fn).map((x) => ({
      newsletter: String(x.newsletter),
      kind: String(x.kind),
      reason: str(x.reason),
      n: num(x.n),
    })),
  };
}

export async function fetchNewsletter(from: string, to: string): Promise<NewsletterData> {
  const res = await supabaseFetch("/rest/v1/rpc/ap_newsletter", {
    method: "POST",
    body: JSON.stringify({ p_from: from, p_to: to }),
    timeoutMs: 30_000,
  });
  if (!res.ok) throw new Error(`ap_newsletter failed (${res.status})`);
  return parseNewsletter(await res.json());
}

/**
 * Emails sent in the range under one template that the same things happened to since
 * (ap_email_templates): every email we send, by the template tag its send names
 * (shared/emails/mailer.ts), the team's own included; a test address's are left out.
 */
export interface TemplateGroup {
  template: string;
  delivered: boolean;
  opened: boolean;
  clicked: boolean;
  bounced: boolean;
  complained: boolean;
  n: number;
}

export function parseTemplates(raw: unknown): TemplateGroup[] {
  if (!Array.isArray(raw)) throw new Error("ap_email_templates: unexpected shape");
  return (raw as Record<string, unknown>[]).map((g) => ({
    template: String(g.template),
    delivered: g.delivered === true,
    opened: g.opened === true,
    clicked: g.clicked === true,
    bounced: g.bounced === true,
    complained: g.complained === true,
    n: num(g.n),
  }));
}

export async function fetchTemplates(from: string, to: string): Promise<TemplateGroup[]> {
  const res = await supabaseFetch("/rest/v1/rpc/ap_email_templates", {
    method: "POST",
    body: JSON.stringify({ p_from: from, p_to: to }),
    timeoutMs: 30_000,
  });
  if (!res.ok) throw new Error(`ap_email_templates failed (${res.status})`);
  return parseTemplates(await res.json());
}

/** The window one read covers: the range and the clicks line's last 30 days. */
export function readWindow(f: Pick<ApFilters, "from" | "to">): { from: string; to: string } {
  const lineFrom = addDays(f.to, -(CLICK_DAYS - 1));
  return { from: lineFrom < f.from ? lineFrom : f.from, to: f.to };
}

// ---------------------------------------------------------------------------------------------
// Counting.

/** Our own probes and verification runs, by the survey's tracker: never counted. */
const isProbe = (x: { src: string | null; med: string | null }) =>
  classifySource({ src: x.src, med: x.med, ads: false }) === "test";

const dayOf = (at: string) => reportingDay(new Date(at));
const within = (day: string, from: string, to: string) => day >= from && day <= to;

/** One email's or version's figures over a range. */
export interface Stat {
  sent: number;
  /**
   * The sent emails whose delivery, opens and clicks were kept: the base of the delivered and
   * bounced shares (all but survey paused's sent before 5 Dec 2026, 20:23 Berlin).
   */
  kept: number;
  delivered: number;
  bounced: number;
  opened: number;
  /** The delivered emails an open could be known for (sent from OPENS_FROM). */
  openBase: number;
  clicked: number;
  /**
   * Newsletter issues only (their links say which is which): emails whose main call to action
   * was clicked, and emails where any other link was; 0 for every other email.
   */
  clickedMain: number;
  clickedOther: number;
  complained: number;
  /** Null for a version: an unsubscribe is kept by campaign, not by version. */
  unsub: number | null;
  /** Readers who reached the goal in 7 days; null when it can't be read. */
  conv: number | null;
  /** The sends the goal was read for (per reader only). */
  convSent: number;
}

const ZERO: Stat = {
  sent: 0,
  kept: 0,
  delivered: 0,
  bounced: 0,
  opened: 0,
  openBase: 0,
  clicked: 0,
  clickedMain: 0,
  clickedOther: 0,
  complained: 0,
  unsub: 0,
  conv: null,
  convSent: 0,
};

export function addStats(a: Stat, b: Stat): Stat {
  return {
    sent: a.sent + b.sent,
    kept: a.kept + b.kept,
    delivered: a.delivered + b.delivered,
    bounced: a.bounced + b.bounced,
    opened: a.opened + b.opened,
    openBase: a.openBase + b.openBase,
    clicked: a.clicked + b.clicked,
    clickedMain: a.clickedMain + b.clickedMain,
    clickedOther: a.clickedOther + b.clickedOther,
    complained: a.complained + b.complained,
    unsub: a.unsub === null && b.unsub === null ? null : (a.unsub ?? 0) + (b.unsub ?? 0),
    conv: a.conv === null && b.conv === null ? null : (a.conv ?? 0) + (b.conv ?? 0),
    convSent: a.convSent + b.convSent,
  };
}

/** An email kept per reader, as the page counts it, read as it stood at `cut`. */
export interface Counted {
  delivered: boolean;
  opened: boolean;
  clicked: boolean;
  clickedMain: boolean;
  clickedOther: boolean;
  bounced: boolean;
  complained: boolean;
  goal: boolean;
  /** When it was clicked (for the clicks line): the click, or the answer that was one. */
  clickAt: string | null;
}

/**
 * Each step implies the one before (as on Unlock feedback): a click needs the email open, an
 * open needs it delivered, and an answer to the unlock question is a tap on a link in it. An
 * email read with its images off records no open, and a lost webhook no delivery, so no step
 * outnumbers the one before it. An answer within 2 s of the delivery, or with no reason we
 * know, is a scanner's: not an answer. A newsletter's click is also kept by its link (the main
 * call to action, or another): either one is a click, should the click's own row be lost.
 */
export function countMsg(m: Msg, kind: GoalKind | undefined, cut: number | null = null): Counted {
  const by = (t: string | null) => t !== null && (cut === null || Date.parse(t) <= cut);
  let goal = by(m.goalAt);
  if (goal && kind === "answer") {
    const fast =
      m.deliveredAt !== null && Date.parse(m.goalAt!) - Date.parse(m.deliveredAt) < BOT_MS;
    goal = isUnlockReason(m.goalReason) && !fast;
  }
  const answered = kind === "answer" && goal;
  const firstClick = [m.clickedAt, m.clickedMainAt, m.clickedOtherAt]
    .filter((t): t is string => by(t))
    .sort((a, b) => Date.parse(a) - Date.parse(b))[0];
  const clicked = Boolean(firstClick) || answered;
  const opened = by(m.openedAt) || clicked;
  const delivered = by(m.deliveredAt) || opened;
  const clickAt = firstClick ?? (answered ? m.goalAt : null);
  return {
    delivered,
    opened,
    clicked,
    clickedMain: by(m.clickedMainAt),
    clickedOther: by(m.clickedOtherAt),
    bounced: by(m.bouncedAt),
    complained: by(m.complainedAt),
    goal,
    clickAt,
  };
}

/** The days in [from, to] this email is counted per reader, and from its tallies. */
function readerDays(d: EmailDef, from: string, to: string): { from: string; to: string } | null {
  if (!d.readerFrom || !d.stages.length) return null;
  const a = from > d.readerFrom ? from : d.readerFrom;
  return a <= to ? { from: a, to } : null;
}

function tallyDays(d: EmailDef, from: string, to: string): { from: string; to: string } | null {
  if (!d.tally) return null;
  const a = from > d.tally.from ? from : d.tally.from;
  const z = d.tally.to && d.tally.to < to ? d.tally.to : to;
  return a <= z ? { from: a, to: z } : null;
}

interface Reading {
  data: EmailsData;
  /** Events after it don't count (the period before, at the same age); null: none. */
  cut: number | null;
  /** The moment read at: a goal is read only for sends whose 7 days are over by then. */
  asOf: number;
}

const GOAL_MS = GOAL_DAYS * 86_400_000;

/** One email's (or one of its versions') figures over [from, to]. */
export function statOf(d: EmailDef, r: Reading, from: string, to: string, version?: string): Stat {
  let s: Stat = { ...ZERO, conv: d.goalKind ? 0 : null, unsub: version === undefined ? 0 : null };
  const rd = readerDays(d, from, to);
  if (rd) {
    for (const m of r.data.msgs) {
      if (!d.stages.includes(m.stage) || isProbe(m)) continue;
      if (version !== undefined && (m.variant ?? "") !== version) continue;
      const day = dayOf(m.sentAt);
      if (!within(day, rd.from, rd.to)) continue;
      const c = countMsg(m, d.goalKind, r.cut);
      s.sent += 1;
      s.kept += m.kept === false ? 0 : 1;
      s.delivered += c.delivered ? 1 : 0;
      s.bounced += c.bounced ? 1 : 0;
      s.opened += c.opened ? 1 : 0;
      s.openBase += c.delivered && day >= OPENS_FROM ? 1 : 0;
      s.clicked += c.clicked ? 1 : 0;
      s.clickedMain += c.clickedMain ? 1 : 0;
      s.clickedOther += c.clickedOther ? 1 : 0;
      s.complained += c.complained ? 1 : 0;
      // Only a send whose 7 days are over: a younger one can't have missed its goal yet.
      if (s.conv !== null && Date.parse(m.sentAt) + GOAL_MS <= r.asOf) {
        s.conv += c.goal ? 1 : 0;
        s.convSent += 1;
      }
    }
  }
  const td = tallyDays(d, from, to);
  if (td) {
    // A tally counts events, not emails: a reader's second open or click counts again. Each
    // version's are at most the emails it delivered (Invite's B read 2 opens of 1): a ceiling,
    // as the tallies name no email to count once.
    const arms = new Map<
      string,
      Record<"delivered" | "openBase" | "opened" | "clicked" | "complained", number>
    >();
    for (const t of r.data.tallies) {
      if (t.experiment !== d.tally!.experiment || !within(t.day, td.from, td.to)) continue;
      if (version !== undefined && t.arm !== version) continue;
      const a = arms.get(t.arm) ?? {
        delivered: 0,
        openBase: 0,
        opened: 0,
        clicked: 0,
        complained: 0,
      };
      arms.set(t.arm, a);
      if (t.event === "sent") {
        s.sent += t.n;
        s.kept += t.n;
      } else if (t.event === "delivered") {
        a.delivered += t.n;
        if (t.day >= OPENS_FROM) a.openBase += t.n;
      } else if (t.event === "bounced") s.bounced += t.n;
      else if (t.event === "opened") a.opened += t.n;
      else if (t.event === "clicked") a.clicked += t.n;
      else if (t.event === "complained") a.complained += t.n;
    }
    for (const a of arms.values()) {
      s.delivered += a.delivered;
      s.openBase += a.openBase;
      s.opened += Math.min(a.opened, a.openBase);
      s.clicked += Math.min(a.clicked, a.delivered);
      s.complained += Math.min(a.complained, a.delivered);
    }
  }
  // Unsubscribes by the campaign of the link, on the days the email itself is counted.
  if (version === undefined && d.unsub.length) {
    let u = 0;
    for (const x of r.data.unsubs) {
      if (!x.campaign || !d.unsub.includes(x.campaign)) continue;
      if ((rd && within(x.day, rd.from, rd.to)) || (td && within(x.day, td.from, td.to))) u += x.n;
    }
    s = { ...s, unsub: u };
  }
  return s;
}

/** The versions an email was sent as over the range, when there are two or more. */
function versionsOf(d: EmailDef, r: Reading, from: string, to: string): string[] {
  const seen = new Set<string>();
  const rd = readerDays(d, from, to);
  if (rd) {
    for (const m of r.data.msgs) {
      if (d.stages.includes(m.stage) && !isProbe(m) && within(dayOf(m.sentAt), rd.from, rd.to)) {
        seen.add(m.variant ?? "");
      }
    }
  }
  const td = tallyDays(d, from, to);
  if (td) {
    for (const t of r.data.tallies) {
      if (
        t.experiment === d.tally!.experiment &&
        t.event === "sent" &&
        within(t.day, td.from, td.to)
      )
        seen.add(t.arm);
    }
  }
  return seen.size > 1
    ? [...seen].sort((a, b) => (a === "" ? 1 : b === "" ? -1 : a.localeCompare(b)))
    : [];
}

/** The Berlin days this email was sent on in [from, to], per reader, first to last. */
function sentDays(d: EmailDef, r: Reading, from: string, to: string): string[] {
  const rd = readerDays(d, from, to);
  if (!rd) return [];
  return r.data.msgs
    .filter((m) => d.stages.includes(m.stage) && !isProbe(m))
    .map((m) => dayOf(m.sentAt))
    .filter((day) => within(day, rd.from, rd.to))
    .sort();
}

/** Clicks per day over the 30 days ending `to`: per reader by the click's day, tallies by theirs. */
function clicksByDay(d: EmailDef, r: Reading, to: string): number[] {
  const from = addDays(to, -(CLICK_DAYS - 1));
  const out = new Array<number>(CLICK_DAYS).fill(0);
  const index = (day: string) =>
    Math.round((Date.parse(`${day}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000);
  if (d.readerFrom && d.stages.length) {
    for (const m of r.data.msgs) {
      if (!d.stages.includes(m.stage) || isProbe(m)) continue;
      const at = countMsg(m, d.goalKind).clickAt;
      if (!at) continue;
      const day = dayOf(at);
      if (day < d.readerFrom || dayOf(m.sentAt) < d.readerFrom || !within(day, from, to)) continue;
      out[index(day)]! += 1;
    }
  }
  const td = tallyDays(d, from, to);
  if (td) {
    for (const t of r.data.tallies) {
      if (
        t.experiment === d.tally!.experiment &&
        t.event === "clicked" &&
        within(t.day, td.from, td.to)
      )
        out[index(t.day)]! += t.n;
    }
  }
  return out;
}

/** "72 clicks · +0.4/wk": the least-squares slope over the days, per week. */
export function clickTrend(days: number[]): {
  text: string;
  tone: "good" | "bad" | "flat" | "none";
} {
  const total = days.reduce((a, b) => a + b, 0);
  if (!total) return { text: "no clicks", tone: "none" };
  const n = days.length;
  const mx = (n - 1) / 2;
  const my = total / n;
  let num = 0;
  let den = 0;
  days.forEach((y, i) => {
    num += (i - mx) * (y - my);
    den += (i - mx) * (i - mx);
  });
  const perWeek = (den ? num / den : 0) * 7;
  const clicks = `${total.toLocaleString("en-US")} click${total === 1 ? "" : "s"}`;
  if (Math.abs(perWeek) < 0.05) return { text: `${clicks} · flat`, tone: "flat" };
  return {
    text: `${clicks} · ${perWeek > 0 ? "+" : "−"}${Math.abs(perWeek).toFixed(1)}/wk`,
    tone: perWeek > 0 ? "good" : "bad",
  };
}

// ---------------------------------------------------------------------------------------------
// The page.

export type Standing = "plain" | "best" | "worst" | "thin";

export interface EmailRow {
  key: string;
  name: string;
  /** Version rows sit under their email. */
  version: string | null;
  kind: EmailKind;
  /** The newsletter it is an issue of; null for a systemic email. */
  newsletter: string | null;
  assessment: AssessmentKey | null;
  funnel: Funnel | null;
  also: Funnel[];
  goal: string;
  goalNote: string | null;
  /** Null: nothing counted for this email in the range, and `note` says why. */
  stat: Stat | null;
  /** The finishers over the days this email is counted in the range: its sends' share is of them. */
  finished: number;
  note: string | null;
  /** Best and worst among the emails with 20 or more delivered, per rate. */
  standing: Record<"conv" | "click" | "open" | "bounce" | "unsub", Standing>;
  /** Per reader, from tallies, or both over the range. */
  source: "reader" | "tally" | "both" | null;
  clicks: number[];
  clickTrend: { text: string; tone: "good" | "bad" | "flat" | "none" };
}

/** One newsletter issue sent in the range (By newsletter). */
export interface NewsletterIssue {
  key: string;
  name: string;
  subject: string | null;
  /** The first and the last Berlin day it was sent in the range (a drip email takes days). */
  firstSent: string;
  lastSent: string;
  stat: Stat;
}

/** A newsletter's readers, from ap_newsletter. */
export interface NewsletterReaders {
  /**
   * Now, whatever the range: enrolled and not left (unsubscribed, or on the suppression list),
   * and of them paused; null: none yet.
   */
  subscribers: { active: number; paused: number } | null;
  /** Enrolled in the range. */
  enrolled: number;
  /** Unsubscribes on the preferences page in the range, by the reason given, most first. */
  left: Array<{ reason: string | null; label: string; n: number }>;
  /** Kept with less instead, in the range: paused for 30 days, or changed what they get. */
  kept: { paused: number; saved: number };
}

/** One card of By newsletter: a newsletter, or the topics still to come. */
export interface NewsletterCard {
  key: string;
  name: string;
  issues: NewsletterIssue[];
  /** Its issues together; null: none sent in the range. */
  stat: Stat | null;
  /** Null: ap_newsletter could not be read. */
  readers: NewsletterReaders | null;
}

/** The reasons the preferences page offers a reader who leaves, in its words. */
const LEFT_REASONS: Record<string, string> = {
  too_many: "Too many emails",
  not_relevant: "Not relevant to my topics",
  not_useful: "Content isn’t useful to me",
  dont_remember: "I don’t remember signing up",
  other_channel: "I prefer another channel",
  something_else: "Something else",
};

/** The readers of the newsletters `mine` names. */
function readersOf(nl: NewsletterData, mine: (key: string) => boolean): NewsletterReaders {
  const subs = nl.subscribers.filter((x) => mine(x.newsletter));
  const left = new Map<string | null, number>();
  const kept = { paused: 0, saved: 0 };
  for (const e of nl.events) {
    if (!mine(e.newsletter)) continue;
    if (e.kind === "unsubscribed") left.set(e.reason, (left.get(e.reason) ?? 0) + e.n);
    else if (e.kind === "paused" || e.kind === "saved") kept[e.kind] += e.n;
  }
  return {
    subscribers: subs.length
      ? {
          active: subs.reduce((a, x) => a + x.active, 0),
          paused: subs.reduce((a, x) => a + x.paused, 0),
        }
      : null,
    enrolled: nl.enrolled.filter((x) => mine(x.newsletter)).reduce((a, x) => a + x.n, 0),
    left: [...left]
      .map(([reason, n]) => ({
        reason,
        label: reason ? (LEFT_REASONS[reason] ?? reason) : "No reason given",
        n,
      }))
      .sort((a, b) => b.n - a.n),
    kept,
  };
}

export interface EmailsPayload extends PageHead {
  scope: Scope;
  /** Overall only: every email by its template; null on Assessment A's page or when unread. */
  templates: Table | null;
  /** Each email with a holdout, sent vs. kept back (email-holdout.ts); null when unread. */
  holdout: Table | null;
  tiles: Tile[];
  finished: number;
  mix: Array<{ label: string; n: number }>;
  byAssessment: Array<{
    name: string;
    status: "live" | "soon" | "none";
    stat: Stat | null;
    emails: number;
  }>;
  /** Overall only: one card per newsletter, then the topics still to come. */
  byNewsletter: NewsletterCard[];
  rows: EmailRow[];
  total: {
    stat: Stat;
    emails: number;
    uncounted: number;
    clicks: number[];
    clickTrend: EmailRow["clickTrend"];
  };
  /** Each week's sent, of them those whose delivery was kept (the clicks' base), and clicked. */
  weeks: Array<{
    label: string;
    from: string;
    to: string;
    sent: number;
    kept: number;
    clicked: number;
  }>;
  clicksFrom: string;
  /** The newsletter's issues built and switched off: each is listed from its first send. */
  off: number;
}

/** An email no registry entry names: the per-reader rows' stage, or the tallies' test. */
function unknownDefs(data: EmailsData): EmailDef[] {
  const stages = new Set(EMAILS.flatMap((d) => d.stages));
  const tests = new Set(EMAILS.flatMap((d) => (d.tally ? [d.tally.experiment] : [])));
  // The tallies of the tests above, and of the old ones whose emails are read per reader now.
  const known = new Set([
    ...tests,
    "survey-complete",
    "purchase-full_report",
    "purchase-all_reports",
    "unlock_feedback_subject",
  ]);
  const out: EmailDef[] = [];
  for (const s of [...new Set(data.msgs.map((m) => m.stage))].sort()) {
    if (stages.has(s)) continue;
    // A newsletter's stage (nl_<newsletter>_<n>) names its newsletter.
    const nl = isNewsletterStage(s);
    out.push({
      key: `stage:${s}`,
      name: s.replace(/[_-]+/g, " "),
      kind: nl ? "newsletter" : "systemic",
      ...(nl ? { newsletter: s.split("_")[1] } : {}),
      stages: [s],
      readerFrom: "2026-01-01",
      assessment: null,
      funnel: null,
      goal: "—",
      goalNote: "Not set for this email yet.",
      unsub: [s],
      live: false,
    });
  }
  for (const e of [...new Set(data.tallies.map((t) => t.experiment))].sort()) {
    if (known.has(e)) continue;
    out.push({
      key: `test:${e}`,
      name: e.replace(/[_-]+/g, " "),
      kind: "systemic",
      stages: [],
      tally: { experiment: e, from: "2026-01-01" },
      assessment: null,
      funnel: null,
      goal: "—",
      goalNote: "Not set for this email yet.",
      unsub: [],
      live: false,
    });
  }
  return out;
}

/** The emails whose A/B test is over: their versions are shown, never ranked. */
const ENDED_TESTS = new Set(EMAILS.filter((d) => d.testEnded).map((d) => d.key));

/** Templates of emails to the team, not to readers (and every trial send). */
const TEAM_TEMPLATES = new Set([
  "contact_team",
  "funding_radar",
  "jarvis_connect",
  "novutalent_brief",
]);
const toTeam = (template: string) => TEAM_TEMPLATES.has(template) || /(^|_)trial$/.test(template);

const rate = {
  conv: (s: Stat) => (s.conv === null ? null : ratio(s.conv, s.convSent)),
  click: (s: Stat) => ratio(s.clicked, s.delivered),
  open: (s: Stat) => ratio(s.opened, s.openBase),
  bounce: (s: Stat) => ratio(s.bounced, s.kept),
  unsub: (s: Stat) => (s.unsub === null ? null : ratio(s.unsub, s.delivered)),
};
const LOWER_IS_BETTER = new Set(["bounce", "unsub"]);

function standings(rows: EmailRow[]): void {
  const main = rows.filter((r) => r.version === null && r.stat);
  for (const k of Object.keys(rate) as Array<keyof typeof rate>) {
    const rated = main.filter(
      (r) => r.stat!.delivered >= MIN_DELIVERED && rate[k](r.stat!) !== null
    );
    const xs = rated.map((r) => rate[k](r.stat!)!);
    const lo = Math.min(...xs);
    const hi = Math.max(...xs);
    for (const r of main) {
      const v = rate[k](r.stat!);
      if (v === null) continue;
      if (r.stat!.delivered < MIN_DELIVERED) r.standing[k] = "thin";
      else if (rated.length >= 2 && lo !== hi) {
        const best = LOWER_IS_BETTER.has(k) ? lo : hi;
        const worst = LOWER_IS_BETTER.has(k) ? hi : lo;
        r.standing[k] = v === best ? "best" : v === worst ? "worst" : "plain";
      }
    }
  }
  // A version is ranked against its email's other versions, best only (as the design marks a
  // test's winner), on conversions and clicks; never once its test is over.
  const groups = new Map<string, EmailRow[]>();
  for (const r of rows)
    if (r.version !== null && r.stat) groups.set(r.key, [...(groups.get(r.key) ?? []), r]);
  for (const [key, vs] of groups) {
    if (ENDED_TESTS.has(key)) continue;
    for (const k of ["conv", "click"] as const) {
      const rated = vs.filter(
        (r) => r.stat!.delivered >= MIN_DELIVERED && rate[k](r.stat!) !== null
      );
      if (rated.length < 2) continue;
      const hi = Math.max(...rated.map((r) => rate[k](r.stat!)!));
      if (hi <= 0 || rated.every((r) => rate[k](r.stat!) === hi)) continue;
      for (const r of rated) if (rate[k](r.stat!) === hi) r.standing[k] = "best";
    }
  }
}

const PLAIN = (): EmailRow["standing"] => ({
  conv: "plain",
  click: "plain",
  open: "plain",
  bounce: "plain",
  unsub: "plain",
});

/**
 * All emails by template: one row per template, most sent first. As on Every email, a click
 * implies an open and an open a delivery; opens and clicks are of the delivered.
 */
function templatesTable(groups: TemplateGroup[]): Table {
  const by = new Map<
    string,
    {
      sent: number;
      delivered: number;
      opened: number;
      clicked: number;
      bounced: number;
      complained: number;
    }
  >();
  for (const g of groups) {
    const c = by.get(g.template) ?? {
      sent: 0,
      delivered: 0,
      opened: 0,
      clicked: 0,
      bounced: 0,
      complained: 0,
    };
    const opened = g.opened || g.clicked;
    c.sent += g.n;
    if (g.delivered || opened) c.delivered += g.n;
    if (opened) c.opened += g.n;
    if (g.clicked) c.clicked += g.n;
    if (g.bounced) c.bounced += g.n;
    if (g.complained) c.complained += g.n;
    by.set(g.template, c);
  }
  return {
    columns: [
      { label: "Template", unit: "text" },
      { label: "Sent", unit: "count" },
      { label: "Delivered", unit: "count" },
      { label: "Delivery rate", unit: "pct" },
      { label: "Opened", unit: "count" },
      { label: "Open rate", unit: "pct" },
      { label: "Clicked", unit: "count" },
      { label: "Click rate", unit: "pct" },
      { label: "Bounced", unit: "count" },
      { label: "Spam complaints", unit: "count" },
    ],
    rows: [...by]
      .sort(([a, x], [b, y]) => y.sent - x.sent || a.localeCompare(b))
      .map(([template, c]) => ({
        label: toTeam(template) ? `${template} (to the team)` : template,
        values: [
          c.sent,
          c.delivered,
          ratio(c.delivered, c.sent),
          c.opened,
          ratio(c.opened, c.delivered),
          c.clicked,
          ratio(c.clicked, c.delivered),
          c.bounced,
          c.complained,
        ],
      })),
  };
}

export function buildEmailsPage(input: {
  data: EmailsData;
  /** The period before's read, for the tiles' change; null when not compared or unread. */
  previous: EmailsData | null;
  /** The newsletters' readers (overall page); null or left out: unavailable. */
  newsletter?: NewsletterData | null;
  /** Every email by its template (overall page); null or left out: unavailable. */
  templates?: TemplateGroup[] | null;
  /** The readers of the emails with a holdout (fetchHoldout); null or left out: unavailable. */
  holdout?: HoldoutReader[] | null;
  filters: ApFilters;
  scope: Scope;
  today: string;
  now: Date;
}): EmailsPayload {
  const { data, filters: f, scope, today, now } = input;
  // Every email, over all traffic: the bar shows the narrowing filters fixed.
  const all: ApFilters = { ...f, source: "all", device: "all", tier: "all", visitor: "all" };
  const pageHead = head(all, today, now);
  // Only the notes on LoveIQ's records apply: the others are on visits, sources, survey steps
  // and drafts, none of which this page reads.
  const notes = pageHead.notes.filter((x) => x.includes("LoveIQ's records"));
  const cur: Reading = { data, cut: null, asOf: now.getTime() };
  const cmp = comparisonRange(f);
  const prev: Reading | null =
    input.previous && cmp
      ? (() => {
          const cut = sameAge(f, cmp, now).getTime();
          return { data: input.previous, cut, asOf: cut };
        })()
      : null;

  const defs = [...EMAILS, ...unknownDefs(data)].filter(
    (d) => scope === "overall" || d.assessment === "A"
  );

  /** The finishers of [from, to] (our probes left out): what a row's sends are a share of. */
  const finishedIn = (from: string) =>
    data.finished
      .filter((x) => within(x.day, from, f.to) && !isProbe(x))
      .reduce((a, x) => a + x.n, 0);

  const rows: EmailRow[] = [];
  let off = 0;
  for (const d of defs) {
    const counted = Boolean(readerDays(d, f.from, f.to) || tallyDays(d, f.from, f.to));
    const stat = counted ? statOf(d, cur, f.from, f.to) : null;
    if (!d.live && (!stat || stat.sent === 0)) {
      if (d.switchedOff) off += 1;
      continue;
    }
    // Counted from a day after the range, or inside it: the row says from when.
    const from = countedFrom(d);
    const versions = stat && !d.untracked ? versionsOf(d, cur, f.from, f.to) : [];
    const note =
      [
        d.untracked
          ? "not counted"
          : !counted
            ? from && from > f.to
              ? `counted from ${rangeLabel(from, from)}`
              : "not counted"
            : from && from > f.from
              ? `from ${rangeLabel(from, from)}`
              : stat!.sent === 0
                ? "none sent"
                : null,
        d.ended,
        versions.length ? d.testEnded : null,
      ]
        .filter(Boolean)
        .join(" · ") || null;
    const rd = readerDays(d, f.from, f.to);
    const td = tallyDays(d, f.from, f.to);
    const clicks = clicksByDay(d, cur, f.to);
    rows.push({
      key: d.key,
      name: d.name,
      // Over the days the email is counted, so one counted from mid-range isn't a share of
      // finishers who could never have had it; the Libido Blueprint's readers aren't among them.
      finished: d.assessment === "libido" ? 0 : finishedIn(from && from > f.from ? from : f.from),
      version: null,
      kind: d.kind,
      newsletter: d.newsletter ?? null,
      assessment: d.assessment,
      funnel: d.assessment ? d.funnel : null,
      also: d.also ?? [],
      goal: d.goal,
      goalNote: d.goalKind ? null : (d.goalNote ?? null),
      stat,
      note,
      standing: PLAIN(),
      source: rd && td ? "both" : rd ? "reader" : td ? "tally" : null,
      clicks,
      clickTrend: clickTrend(clicks),
    });
    for (const v of versions) {
      rows.push({
        ...rows[rows.length - 1]!,
        version: v,
        name: v ? `Version ${v.toUpperCase()}` : "No version",
        stat: statOf(d, cur, f.from, f.to, v),
        note: null,
        standing: PLAIN(),
        clicks: [],
        clickTrend: { text: "", tone: "none" },
      });
    }
  }
  standings(rows);

  const main = rows.filter((r) => r.version === null);
  const counted = main.filter((r) => r.stat);
  const sumOf = (xs: EmailRow[]) =>
    xs.reduce<Stat>((a, r) => addStats(a, r.stat!), { ...ZERO, unsub: 0 });
  const totalStat = sumOf(counted);
  const totalClicks = new Array<number>(CLICK_DAYS).fill(0);
  for (const r of main) r.clicks.forEach((c, i) => (totalClicks[i]! += c));

  // The tiles: every counted email together; each line point is one of the range's whole weeks
  // (or months), the change against the period before at the same age.
  const scopeDefs = defs.filter((d) => main.some((r) => r.key === d.key && r.stat));
  const statIn = (r: Reading, from: string, to: string): Stat => {
    const s = scopeDefs.reduce<Stat>((a, d) => addStats(a, statOf(d, r, from, to)), {
      ...ZERO,
      unsub: 0,
    });
    return s;
  };
  // No email is counted before COUNTED_FROM: the lines start there rather than read as none sent.
  const shownFrom = f.from < COUNTED_FROM ? COUNTED_FROM : f.from;
  const points = trendBuckets(shownFrom, f.to);
  const caption = bucketCaption(shownFrom, f.to);
  // Compared only when each email counted now was counted over the whole period before: an
  // email whose counting began later would read as growth.
  const late = scopeDefs.filter((d) => (countedFrom(d) ?? "") > (cmp?.from ?? ""));
  const prevStat = prev && cmp && !late.length ? statIn(prev, cmp.from, cmp.to) : null;
  // Not when the period before is before LoveIQ's records: the page already says so.
  if (cmp && !beforeData(cmp) && late.length) {
    const froms = late.map((d) => countedFrom(d)!).sort();
    const [a, z] = [froms[0]!, froms.at(-1)!];
    notes.push(
      `Not compared with the period before: ${late.length === 1 ? `${late[0]!.name} is` : `${late.length} of these emails are`} counted only from ${a === z ? rangeLabel(a, a) : `days between ${rangeLabel(a, a)} and ${rangeLabel(z, z)}`}.`
    );
  }
  const pointStats = points.map((b) => statIn(cur, b.from, b.to));
  const n = (v: number) => v.toLocaleString("en-US");
  // The emails sent in the range; the delivered and bounced shares are of those whose delivery
  // was kept, and the tiles say how many weren't.
  const sentRows = counted.filter((r) => r.stat!.sent > 0);
  const unkept = totalStat.sent - totalStat.kept;
  const ofKept = `${n(totalStat.kept)} sent${unkept ? ` (${n(unkept)} unknown)` : ""}`;
  const tile = (
    key: string,
    label: string,
    unit: Tile["unit"],
    pick: (s: Stat) => number | null,
    foot: string,
    goodWhen: Tile["goodWhen"]
  ): Tile => ({
    key,
    label,
    unit,
    value: pick(totalStat),
    prev: prevStat ? pick(prevStat) : null,
    goodWhen,
    spark: pointStats.map(pick),
    foot,
    blocked: null,
    trend: caption,
  });
  const tiles: Tile[] = [
    tile("sent", "Emails sent", "count", (s) => s.sent, `${sentRows.length} email types`, "either"),
    tile(
      "delivered",
      "Delivered",
      "pct",
      (s) => ratio(s.delivered, s.kept),
      `${n(totalStat.delivered)} of ${ofKept}`,
      "up"
    ),
    tile(
      "bounced",
      "Bounced",
      "pct",
      (s) => ratio(s.bounced, s.kept),
      `${n(totalStat.bounced)} of ${ofKept}`,
      "down"
    ),
    tile(
      "opened",
      "Opened",
      "pct",
      (s) => ratio(s.opened, s.openBase),
      `${n(totalStat.opened)} of ${n(totalStat.openBase)} delivered`,
      "up"
    ),
    tile(
      "clicked",
      "Clicked",
      "pct",
      (s) => ratio(s.clicked, s.delivered),
      `${n(totalStat.clicked)} of ${n(totalStat.delivered)} delivered`,
      "up"
    ),
    tile("complaints", "Spam complaints", "count", (s) => s.complained, "marked as spam", "down"),
    tile(
      "unsub",
      "Unsubscribed",
      "pct",
      (s) => (s.unsub === null ? null : ratio(s.unsub, s.delivered)),
      `${n(totalStat.unsub ?? 0)} of ${n(totalStat.delivered)} delivered`,
      "down"
    ),
  ];

  const finished = finishedIn(f.from);

  // Where the emails go: the four sent most, and the rest.
  const bySent = [...sentRows].sort((a, b) => b.stat!.sent - a.stat!.sent);
  const mix = bySent.slice(0, 4).map((r) => ({ label: r.name, n: r.stat!.sent }));
  const rest = bySent.slice(4).reduce((a, r) => a + r.stat!.sent, 0);
  if (rest) mix.push({ label: "Everything else", n: rest });

  const aRows = counted.filter((r) => r.assessment === "A");
  const libidoRows = counted.filter((r) => r.assessment === "libido");
  const noneRows = counted.filter((r) => r.assessment === null);
  const byAssessment: EmailsPayload["byAssessment"] =
    scope === "overall"
      ? [
          {
            name: "Assessment A",
            status: "live",
            stat: aRows.length ? sumOf(aRows) : null,
            emails: aRows.filter((r) => r.stat!.sent > 0).length,
          },
          {
            name: "Libido Blueprint",
            status: libidoRows.length ? "live" : "soon",
            stat: libidoRows.length ? sumOf(libidoRows) : null,
            emails: libidoRows.filter((r) => r.stat!.sent > 0).length,
          },
          { name: "Assessment B", status: "soon", stat: null, emails: 0 },
          { name: "Assessment C", status: "soon", stat: null, emails: 0 },
          {
            name: "Not tied to an assessment",
            status: noneRows.length ? "live" : "none",
            stat: noneRows.length ? sumOf(noneRows) : null,
            emails: noneRows.length,
          },
        ]
      : [];

  // By newsletter: each newsletter's issues sent in the range (a drip email is one issue, sent over
  // days), then the topics still to come, where an issue no newsletter of ours names shows.
  const ours = new Set<string>(NEWSLETTERS.map((x) => x.key));
  const byNewsletter: NewsletterCard[] =
    scope === "overall"
      ? [
          ...NEWSLETTERS.map((x) => ({
            key: x.key as string,
            name: x.name as string,
            mine: (k: string) => k === x.key,
          })),
          { ...OTHER_NEWSLETTERS, mine: (k: string) => !ours.has(k) },
        ].map(({ key, name, mine }) => {
          const sent = counted.filter(
            (r) => r.kind === "newsletter" && mine(r.newsletter ?? "") && r.stat!.sent > 0
          );
          return {
            key,
            name,
            issues: sent.map((r): NewsletterIssue => {
              const d = defs.find((x) => x.key === r.key)!;
              const days = sentDays(d, cur, f.from, f.to);
              return {
                key: r.key,
                name: r.name,
                subject: d.subject ?? null,
                firstSent: days[0] ?? f.from,
                lastSent: days.at(-1) ?? f.to,
                stat: r.stat!,
              };
            }),
            stat: sent.length ? sumOf(sent) : null,
            readers: input.newsletter ? readersOf(input.newsletter, mine) : null,
          };
        })
      : [];

  // Week by week: each Monday-to-Sunday week of the range (cut at its ends), the emails sent in
  // it and their clicks.
  const weeks = buckets(shownFrom, f.to, "week").map((b) => {
    const s = statIn(cur, b.from, b.to);
    return {
      label: b.label,
      from: b.from,
      to: b.to,
      sent: s.sent,
      kept: s.kept,
      clicked: s.clicked,
    };
  });

  if (f.from < COUNTED_FROM) {
    notes.push(
      `No email is counted before ${rangeLabel(COUNTED_FROM, COUNTED_FROM)}: the weeks and lines start there.`
    );
  }
  if (f.from < EMAIL_TAGS_FROM) {
    notes.push(
      `Survey done, the receipts, share and invite are counted from ${rangeLabel(EMAIL_TAGS_FROM, EMAIL_TAGS_FROM)}: before, the daily email counts of them also held staging's test emails.`
    );
  }
  if (f.from < OPENS_FROM) {
    notes.push(
      `Opens are known from ${rangeLabel(OPENS_FROM, OPENS_FROM)}, when open tracking went on.`
    );
  }

  return {
    ...pageHead,
    notes,
    scope,
    templates: scope === "overall" && input.templates ? templatesTable(input.templates) : null,
    holdout: input.holdout ? holdoutTable(input.holdout, scope) : null,
    tiles,
    finished,
    mix,
    byAssessment,
    byNewsletter,
    rows,
    total: {
      stat: totalStat,
      emails: main.length,
      uncounted: main.length - counted.length,
      clicks: totalClicks,
      clickTrend: clickTrend(totalClicks),
    },
    weeks,
    clicksFrom: addDays(f.to, -(CLICK_DAYS - 1)),
    off,
  };
}
