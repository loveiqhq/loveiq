/**
 * The two emails the radar sends, to Ajna and, for AI, cloud and software credits, to Eman: the
 * daily one (new finds, deadlines entering 14, 7 or 3 days) and the 24-hour last call. Pure: the
 * server sends what these return.
 */
import { escapeHtml, EMAIL_FONT, wrapEmailShell } from "@shared/emails/shared";

import type { DailyEmail } from "./alerts";
import { berlinTime, label } from "./sheet";
import type { ChangeEntry, OpportunityRow } from "./types";

export interface Links {
  sheetUrl: string | null;
  notionUrl: string | null;
  siteUrl: string;
}

/** Who an email is for, and what its subject starts with. */
export interface Reader {
  name: string;
  title: string;
}
export const AJNA: Reader = { name: "Ajna", title: "Funding radar" };
export const EMAN: Reader = { name: "Eman", title: "Tech credits" };

export interface Composed {
  subject: string;
  html: string;
  text: string;
}

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "7 days left", "1 day left", "about 20 hours left". */
export function timeLeft(deadlineIso: string, now: Date): string {
  const ms = Date.parse(deadlineIso) - now.getTime();
  if (ms < DAY_MS)
    return `about ${plural(Math.max(1, Math.round(ms / HOUR_MS)), "hour", "hours")} left`;
  return `${plural(Math.floor(ms / DAY_MS), "day", "days")} left`;
}

const deadlineLine = (r: OpportunityRow, now: Date) =>
  r.deadline_at
    ? `Apply until ${berlinTime(r.deadline_at)} Berlin time (${timeLeft(r.deadline_at, now)})`
    : r.deadline_kind === "rolling"
      ? "No deadline: apply any time"
      : r.deadline_note || "Deadline not published yet";

/**
 * At most `max` characters: whole sentences when they fit, else whole words and "…". The research
 * text is written for the Sheet; the email gives one short line per fact and links to the rest.
 */
export function short(text: string | null | undefined, max: number): string {
  const t = (text ?? "").replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  // A sentence ends at ". " before a capital letter, so "max. €50,000" is not an end.
  const ends = [...cut.matchAll(/[.!?](?=\s+[A-ZÄÖÜ])/g)].map((m) => m.index!);
  const sentence = ends.length ? ends[ends.length - 1]! : -1;
  if (sentence >= max * 0.5) return cut.slice(0, sentence + 1);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), 1)).replace(/[,;:(-]+$/, "")}…`;
}

const facts = (r: OpportunityRow, now: Date): string[] =>
  [
    // The amount only when the summary does not already name one.
    [short(r.what_we_get, 160), /\d/.test(r.what_we_get ?? "") ? "" : short(r.value_text, 90)]
      .filter(Boolean)
      .join(" "),
    deadlineLine(r, now),
    `Can we apply? ${label(r.eligibility)}${r.eligibility_reason ? `: ${short(r.eligibility_reason, 160)}` : ""}`,
    r.unlocked_by ? `Fits once we build: ${short(r.unlocked_by, 80)}` : "",
    r.fit_score != null
      ? `Fit ${r.fit_score}/10${r.fit_reason ? `: ${short(r.fit_reason, 140)}` : ""}`
      : "",
    r.ajna_status && r.ajna_status !== "New" ? `Your status: ${r.ajna_status}` : "",
  ].filter(Boolean);

const link = (r: OpportunityRow) => r.apply_url || r.source_url;
/** The link's site, shown beside it: the agent that found it read hostile pages too. */
const hostOf = (href: string | null) => {
  try {
    return href ? new URL(href).hostname.replace(/^www\./, "") : "";
  } catch {
    return "";
  }
};

// ---- HTML ------------------------------------------------------------------------------------

const P = `margin:0 0 12px; font-family:${EMAIL_FONT}; font-size:15px; line-height:22px; color:#1a1a1a;`;
const H = `margin:20px 0 8px; font-family:${EMAIL_FONT}; font-size:13px; line-height:18px; font-weight:700; color:#5900AC;`;
const SMALL = `margin:2px 0 0; font-family:${EMAIL_FONT}; font-size:13px; line-height:19px; color:#4a4a55;`;

function itemHtml(r: OpportunityRow, now: Date, extra: readonly string[] = []): string {
  const href = link(r);
  const name = escapeHtml(r.name);
  const title = href
    ? `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer" style="color:#1a1a1a; text-decoration:underline;">${name}</a>`
    : name;
  const meta = [r.funder ? short(r.funder, 70) : "", hostOf(href)].filter(Boolean).join(" · ");
  return `<div style="margin:0 0 16px; padding:12px 14px; border:1px solid #e6e3ee; border-radius:8px;">
  <p style="margin:0; font-family:${EMAIL_FONT}; font-size:15px; line-height:21px; font-weight:700; color:#1a1a1a;">${title}</p>
  ${meta ? `<p style="margin:2px 0 6px; font-family:${EMAIL_FONT}; font-size:12px; line-height:17px; color:#6b6b76;">${escapeHtml(meta)}</p>` : ""}
  ${[...facts(r, now), ...extra]
    .map((f) => `<p style="${SMALL}">${escapeHtml(f)}</p>`)
    .join("\n  ")}
</div>`;
}

function footerLinksHtml(links: Links): string {
  const sheet = links.sheetUrl
    ? `The full list is in <a href="${escapeHtml(links.sheetUrl)}" style="color:#5900AC;">the Sheet</a>`
    : "";
  const notion = links.notionUrl
    ? `the ones worth your time are in <a href="${escapeHtml(links.notionUrl)}" style="color:#5900AC;">Notion</a>`
    : "";
  const joined = [sheet, notion].filter(Boolean).join(", and ");
  const where = joined ? `${joined.charAt(0).toUpperCase()}${joined.slice(1)}. ` : "";
  return `<p style="${P}">${where}When you apply, set <strong>Your status</strong> to Submitted there and the reminders for it stop.</p>`;
}

const shell = (title: string, preview: string, body: string, links: Links) =>
  wrapEmailShell({
    title,
    previewText: preview,
    siteUrl: links.siteUrl,
    bodyHtml: `<tr><td style="padding:20px 24px 8px;">${body}</td></tr>`,
    footerHtml: `<tr><td style="padding:12px 24px 20px; font-family:${EMAIL_FONT}; font-size:12px; line-height:18px; color:#6b6b76;">Funding Radar, sent automatically by LoveIQ. It checks funders' pages every night and this list every hour.</td></tr>`,
  });

// ---- Text ------------------------------------------------------------------------------------

const itemText = (r: OpportunityRow, now: Date, extra: readonly string[] = []) =>
  [
    `- ${r.name}${r.funder ? ` (${short(r.funder, 70)})` : ""}`,
    ...[...facts(r, now), ...extra].map((f) => `  ${f}`),
    link(r) ? `  ${link(r)}` : "",
  ]
    .filter(Boolean)
    .join("\n");

const footerText = (links: Links) =>
  [
    links.sheetUrl ? `Sheet: ${links.sheetUrl}` : "",
    links.notionUrl ? `Notion: ${links.notionUrl}` : "",
    'When you apply, set "Your status" to Submitted there and the reminders for it stop.',
  ]
    .filter(Boolean)
    .join("\n");

// ---- The two emails --------------------------------------------------------------------------

export function composeDaily(
  email: DailyEmail,
  links: Links,
  now: Date,
  reader: Reader = AJNA
): Composed {
  const newIds = new Set(email.newItems.map((r) => r.id));
  // A new find that already closes within 14 days is shown once, with the new ones.
  const closing = email.closing.filter((c) => !newIds.has(c.row.id)).map((c) => c.row);
  const n = email.newItems.length;
  const c = closing.length;
  const targets = email.targets ?? [];
  const nudges = email.nudges ?? [];
  const t = targets.length;
  const g = nudges.length;
  const m = email.manualDue ?? 0;
  const replies = email.replies ?? [];
  const f = replies.length;
  const subject =
    [
      f ? plural(f, "reply from a funder", "replies from funders") : "",
      n ? (c ? `${n} new` : plural(n, "new opportunity", "new opportunities")) : "",
      c ? plural(c, "deadline coming up", "deadlines coming up") : "",
    ]
      .filter(Boolean)
      .join(", ") ||
    (t
      ? plural(t, "of your target dates is close", "of your target dates are close").replace(
          /^1 of your target dates is/,
          "your target date is"
        )
      : "") ||
    (g ? plural(g, "item waiting on a gate", "items waiting on a gate") : "") ||
    plural(m, "page to check by hand", "pages to check by hand");
  const lead = [
    f ? plural(f, "reply from a funder", "replies from funders") : "",
    n ? `${plural(n, "new opportunity", "new opportunities")} that could fit us` : "",
    c ? `${plural(c, "deadline", "deadlines")} within 14 days` : "",
    t ? `${plural(t, "of your target dates", "of your target dates")} within 3 days` : "",
    g ? `${plural(g, "item", "items")} waiting on a gate for two weeks` : "",
    m ? `${plural(m, "page", "pages")} the radar cannot read, to check by hand` : "",
  ]
    .filter(Boolean)
    .join(", and ");
  const targetLine = (r: OpportunityRow) =>
    `Your target date: ${r.our_deadline}${r.owner ? ` (owner: ${r.owner})` : ""}`;
  const manualLine = (count: number) =>
    `The radar cannot read ${plural(count, "page", "pages")} itself (a captcha, a block on robots, or a page that needs a browser), and nobody has checked ${count === 1 ? "it" : "them"} this week. ${count === 1 ? "It is" : "They are"} in the "Check by hand" tab of the Sheet, with what to look for.`;
  const replyLine = (c: ChangeEntry) =>
    `${c.field === "ajna_status" ? `Your status is now ${c.to} (was ${c.from}).` : c.to === "asks for more" ? "They ask for more: documents or answers." : `They ${c.to} it, but it was not marked Submitted, so your status is unchanged.`} From their ${c.via ?? "email"}. Please check the email; if it is wrong, set Your status back.`;
  const nudgeLine = () =>
    "Waiting on a gate for two weeks with nothing changed. Still worth it? Update Your status or the notes.";

  const html = [
    `<p style="${P}">Hi ${escapeHtml(reader.name)},</p>`,
    `<p style="${P}">Today's radar: ${escapeHtml(lead)}.</p>`,
    f
      ? `<p style="${H}">From the funders</p>${replies.map((x) => itemHtml(x.row, now, [replyLine(x.change)])).join("")}`
      : "",
    c
      ? `<p style="${H}">Deadlines coming up</p>${closing.map((r) => itemHtml(r, now)).join("")}`
      : "",
    n
      ? `<p style="${H}">New, best fit first</p>${email.newItems.map((r) => itemHtml(r, now)).join("")}`
      : "",
    t
      ? `<p style="${H}">Your target dates</p>${targets.map((r) => itemHtml(r, now, [targetLine(r)])).join("")}`
      : "",
    g
      ? `<p style="${H}">Waiting on a gate</p>${nudges.map((r) => itemHtml(r, now, [nudgeLine()])).join("")}`
      : "",
    m ? `<p style="${H}">Check by hand</p><p style="${P}">${escapeHtml(manualLine(m))}</p>` : "",
    footerLinksHtml(links),
  ].join("\n");

  const text = [
    `Hi ${reader.name},`,
    "",
    `Today's radar: ${lead}.`,
    f
      ? `\nFrom the funders\n${replies.map((x) => itemText(x.row, now, [replyLine(x.change)])).join("\n\n")}`
      : "",
    c ? `\nDeadlines coming up\n${closing.map((r) => itemText(r, now)).join("\n\n")}` : "",
    n ? `\nNew, best fit first\n${email.newItems.map((r) => itemText(r, now)).join("\n\n")}` : "",
    t
      ? `\nYour target dates\n${targets.map((r) => itemText(r, now, [targetLine(r)])).join("\n\n")}`
      : "",
    g
      ? `\nWaiting on a gate\n${nudges.map((r) => itemText(r, now, [nudgeLine()])).join("\n\n")}`
      : "",
    m ? `\nCheck by hand\n${manualLine(m)}` : "",
    "",
    footerText(links),
  ]
    .filter((l) => l !== "")
    .join("\n");

  return {
    subject: `${reader.title}: ${subject}`,
    html: shell(`${reader.title}: ${subject}`, `Today's radar: ${lead}.`, html, links),
    text,
  };
}

export function composeLastCall(
  rows: readonly OpportunityRow[],
  links: Links,
  now: Date,
  reader: Reader = AJNA
): Composed {
  const subject =
    rows.length === 1
      ? `Last call: ${rows[0]!.name} closes in under 24 hours`
      : `Last call: ${rows.length} deadlines in the next 24 hours`;
  const lead =
    rows.length === 1
      ? `${rows[0]!.name} closes ${berlinTime(rows[0]!.deadline_at!)} Berlin time, in ${timeLeft(rows[0]!.deadline_at!, now).replace(/ left$/, "")}.`
      : `These close in the next 24 hours.`;
  const need = (r: OpportunityRow) => (r.what_we_need ? `What we need: ${r.what_we_need}` : "");

  const html = [
    `<p style="${P}">Hi ${escapeHtml(reader.name)},</p>`,
    `<p style="${P}">${escapeHtml(lead)}</p>`,
    rows.map((r) => itemHtml(r, now, need(r) ? [short(need(r), 240)] : [])).join(""),
    footerLinksHtml(links),
  ].join("\n");

  const text = [
    `Hi ${reader.name},`,
    "",
    lead,
    "",
    rows.map((r) => itemText(r, now, need(r) ? [short(need(r), 240)] : [])).join("\n\n"),
    "",
    footerText(links),
  ].join("\n");

  return { subject, html: shell(subject, lead, html, links), text };
}
