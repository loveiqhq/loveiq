/**
 * The two emails Ajna gets: the daily one (new finds, deadlines entering 14, 7 or 3 days) and the
 * 24-hour last call. Pure: the server sends what these return.
 */
import { escapeHtml, EMAIL_FONT, wrapEmailShell } from "@shared/emails/shared";

import type { DailyEmail } from "./alerts";
import { berlinTime, label } from "./sheet";
import type { OpportunityRow } from "./types";

export interface Links {
  sheetUrl: string | null;
  notionUrl: string | null;
  siteUrl: string;
}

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

const facts = (r: OpportunityRow, now: Date): string[] =>
  [
    [r.what_we_get, r.value_text].filter(Boolean).join(" "),
    deadlineLine(r, now),
    `Can we apply? ${label(r.eligibility)}${r.eligibility_reason ? `: ${r.eligibility_reason}` : ""}`,
    r.fit_score != null ? `Fit ${r.fit_score}/10${r.fit_reason ? `: ${r.fit_reason}` : ""}` : "",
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
const H = `margin:20px 0 8px; font-family:${EMAIL_FONT}; font-size:13px; line-height:18px; font-weight:700; letter-spacing:0.6px; text-transform:uppercase; color:#5900AC;`;
const SMALL = `margin:2px 0 0; font-family:${EMAIL_FONT}; font-size:13px; line-height:19px; color:#4a4a55;`;

function itemHtml(r: OpportunityRow, now: Date): string {
  const href = link(r);
  const name = escapeHtml(r.name);
  const title = href
    ? `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer" style="color:#1a1a1a; text-decoration:underline;">${name}</a> <span style="font-weight:400; font-size:12px; color:#6b6b76;">(${escapeHtml(hostOf(href))})</span>`
    : name;
  return `<div style="margin:0 0 16px; padding:12px 14px; border:1px solid #e6e3ee; border-radius:8px;">
  <p style="margin:0; font-family:${EMAIL_FONT}; font-size:15px; line-height:21px; font-weight:700; color:#1a1a1a;">${title}${r.funder ? ` <span style="font-weight:400; color:#4a4a55;">· ${escapeHtml(r.funder)}</span>` : ""}</p>
  ${facts(r, now)
    .map((f) => `<p style="${SMALL}">${escapeHtml(f)}</p>`)
    .join("\n  ")}
</div>`;
}

function footerLinksHtml(links: Links): string {
  const parts = [
    links.sheetUrl
      ? `<a href="${escapeHtml(links.sheetUrl)}" style="color:#5900AC;">the Sheet</a>`
      : "",
    links.notionUrl
      ? `<a href="${escapeHtml(links.notionUrl)}" style="color:#5900AC;">Notion</a>`
      : "",
  ].filter(Boolean);
  const where = parts.length ? `Everything is in ${parts.join(" and in ")}. ` : "";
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

const itemText = (r: OpportunityRow, now: Date) =>
  [
    `- ${r.name}${r.funder ? ` (${r.funder})` : ""}`,
    ...facts(r, now).map((f) => `  ${f}`),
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

export function composeDaily(email: DailyEmail, links: Links, now: Date): Composed {
  const newIds = new Set(email.newItems.map((r) => r.id));
  // A new find that already closes within 14 days is shown once, with the new ones.
  const closing = email.closing.filter((c) => !newIds.has(c.row.id)).map((c) => c.row);
  const n = email.newItems.length;
  const c = closing.length;
  const subject = [
    n ? (c ? `${n} new` : plural(n, "new opportunity", "new opportunities")) : "",
    c ? plural(c, "deadline coming up", "deadlines coming up") : "",
  ]
    .filter(Boolean)
    .join(", ");
  const lead = [
    n ? `${plural(n, "new opportunity", "new opportunities")} that could fit us` : "",
    c ? `${plural(c, "deadline", "deadlines")} within 14 days` : "",
  ]
    .filter(Boolean)
    .join(", and ");

  const html = [
    `<p style="${P}">Hi Ajna,</p>`,
    `<p style="${P}">Today's radar: ${escapeHtml(lead)}.</p>`,
    c
      ? `<p style="${H}">Deadlines coming up</p>${closing.map((r) => itemHtml(r, now)).join("")}`
      : "",
    n
      ? `<p style="${H}">New, best fit first</p>${email.newItems.map((r) => itemHtml(r, now)).join("")}`
      : "",
    footerLinksHtml(links),
  ].join("\n");

  const text = [
    "Hi Ajna,",
    "",
    `Today's radar: ${lead}.`,
    c ? `\nDEADLINES COMING UP\n${closing.map((r) => itemText(r, now)).join("\n\n")}` : "",
    n ? `\nNEW, BEST FIT FIRST\n${email.newItems.map((r) => itemText(r, now)).join("\n\n")}` : "",
    "",
    footerText(links),
  ]
    .filter((l) => l !== "")
    .join("\n");

  return {
    subject: `Funding radar: ${subject}`,
    html: shell(`Funding radar: ${subject}`, `Today's radar: ${lead}.`, html, links),
    text,
  };
}

export function composeLastCall(
  rows: readonly OpportunityRow[],
  links: Links,
  now: Date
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
    `<p style="${P}">Hi Ajna,</p>`,
    `<p style="${P}">${escapeHtml(lead)}</p>`,
    rows
      .map(
        (r) =>
          itemHtml(r, now) +
          (need(r) ? `<p style="${SMALL} margin:-8px 0 16px;">${escapeHtml(need(r))}</p>` : "")
      )
      .join(""),
    `<p style="${P}">If it's already sent, set <strong>Your status</strong> to Submitted and you won't hear about it again.</p>`,
    footerLinksHtml(links),
  ].join("\n");

  const text = [
    "Hi Ajna,",
    "",
    lead,
    "",
    rows
      .map((r) => [itemText(r, now), need(r) ? `  ${need(r)}` : ""].filter(Boolean).join("\n"))
      .join("\n\n"),
    "",
    `If it's already sent, set "Your status" to Submitted and you won't hear about it again.`,
    footerText(links),
  ].join("\n");

  return { subject, html: shell(subject, lead, html, links), text };
}
