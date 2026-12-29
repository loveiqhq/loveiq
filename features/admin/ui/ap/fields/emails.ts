/**
 * The Emails pages' fields (Reports › Emails and Assessment A › Emails). Every query is built from
 * the same registry as the page (email-registry.ts), so the days each email is counted, its
 * goal and its unsubscribe campaigns can't drift apart; each was run read-only on production and
 * gave the page's own figures (scripts in the PR).
 */
import { shortDate } from "@features/admin/server/ap/days";
import {
  COUNTED_FROM,
  countedFrom,
  EMAILS,
  GOAL_DAYS,
  LIBIDO_HELD_OUT,
  LIBIDO_STAGES,
  NO_READER,
  OPENS_FROM,
} from "@features/admin/server/ap/email-registry";
import { UNLOCK_REASONS } from "@features/unlock-feedback/logic/reasons";

import { TEAM } from "./libido-blueprint";
import type { FieldRegistry, FieldTable } from "./types";

const q = (s: string) => `'${s.replace(/'/g, "''")}'`;
const reader = EMAILS.filter((d) => d.readerFrom && d.stages.length);
const STAGES = reader
  .flatMap((d) =>
    d.stages.map((s) => `(${q(s)}, date ${q(d.readerFrom!)}, ${q(d.goalKind ?? "")})`)
  )
  .join(",\n    ");
const TALLIES = EMAILS.filter((d) => d.tally)
  .map(
    (d) =>
      `(${q(d.tally!.experiment)}, date ${q(d.tally!.from)}, ${d.tally!.to ? `date ${q(d.tally!.to)}` : "null::date"})`
  )
  .join(", ");
const CAMPAIGNS = EMAILS.flatMap((d) => {
  const from = countedFrom(d);
  return from ? d.unsub.map((c) => `(${q(c)}, date ${q(from)})`) : [];
}).join(", ");
const NO_READER_KEYS = [...NO_READER, ...LIBIDO_STAGES].map(q).join(", ");
/** The Libido Blueprint report a send is about, from its target (libido:<report>, or …-payer). */
const REPORT = "substr(g.target, 8, 36)";
/** When that report was first bought in the 7 days after the send, or after its claim. */
const BOUGHT = (went: string) => `select min(p.paid_at) from libido_blueprint_payment p
             where p.response_id::text = ${REPORT} and p.status = 'paid' and p.amount_paid_cents > 0
               and p.paid_at >= ${went} and p.paid_at < ${went} + interval '${GOAL_DAYS} days'`;
const REASONS = UNLOCK_REASONS.map(q).join(", ");
/**
 * The emails with Mark's holdout, as features/email-journeys/logic/holdout.ts names them (written
 * out here: that file reads the switches, which pages in the browser can't; a test holds the two
 * lists equal).
 */
export const HOLDOUT_STAGES = [
  "price_reminder",
  "rest_of_your_report",
  "chapter_teaser",
  "credit_reminder",
] as const;
const HELD_OUT = HOLDOUT_STAGES.map(q).join(", ");
/** Those of them that sell the Core Archetype; the others sell the full report. */
const HELD_OUT_CORE = HOLDOUT_STAGES.filter((s) =>
  EMAILS.some((d) => d.stages.includes(s) && d.goalKind === "buy_core")
)
  .map(q)
  .join(", ");

/**
 * The emails the page counts per reader, by the day they were sent: the team and our probes left
 * out, a click implying an open and an open a delivery, and the goal reached within 7 days (an
 * answer to the unlock question only with a reason and not within 2 s of the delivery). A
 * newsletter issue's click is also kept by its link (clicked_main, clicked_other): either is a
 * click. Survey paused's emails, sent before there is a reader, come from their send log, with
 * their events by the email's id (kept: false before 5 Dec 2026, 20:23 Berlin, when no id was kept).
 * So do the Libido Blueprint's, whose readers have no LoveIQ survey: their team is left out, and a
 * purchase read, by the report each send names.
 */
export const PER_READER = `with
  emails(stage, reader_from, goal) as (values
    ${STAGES}),
  staff as (select id from ap_team_user),
  ${TEAM},
  ev as (
    select m.resend_id, max(m.stage) as stage, max(m.survey_submission_id) as sid,
           min(m.first_at) filter (where m.event_type = 'sent') as sent_ev_at,
           min(m.first_at) as first_at,
           min(m.first_at) filter (where m.event_type = 'delivered') as delivered_at,
           min(m.first_at) filter (where m.event_type = 'opened') as opened_at,
           min(m.first_at) filter (where m.event_type = 'clicked') as clicked_at,
           min(m.first_at) filter (where m.event_type = 'clicked_main') as clicked_main_at,
           min(m.first_at) filter (where m.event_type = 'clicked_other') as clicked_other_at,
           min(m.first_at) filter (where m.event_type = 'bounced') as bounced_at,
           min(m.first_at) filter (where m.event_type = 'complained') as complained_at
      from email_message_event m
     group by m.resend_id),
  uf_log as (
    select resend_id, sent_at, survey_submission_id as sid
      from unlock_feedback where resend_id is not null and sent_at is not null),
  msg as (
    select coalesce(e.resend_id, u.resend_id) as resend_id, coalesce(e.stage, 'unlock_feedback') as stage,
           coalesce(e.sid, u.sid) as sid, coalesce(e.sent_ev_at, u.sent_at, e.first_at) as sent_at,
           e.delivered_at, e.opened_at, least(e.clicked_at, e.clicked_main_at, e.clicked_other_at) as clicked_at,
           e.clicked_main_at, e.clicked_other_at, e.bounced_at, e.complained_at
      from ev e full join uf_log u on u.resend_id = e.resend_id),
  per_reader as (
    select g.*, x.goal, (g.sent_at at time zone 'Europe/Berlin')::date as day, s.user_id
      from msg g
      join emails x on x.stage = g.stage
      join survey_submission s on s.id = g.sid
     where not exists (select 1 from staff where staff.id = s.user_id)
       and not coalesce(pg_input_is_valid(s.utm_tracker, 'jsonb')
             and jsonb_typeof(s.utm_tracker::jsonb) = 'object'
             and (lower(btrim(s.utm_tracker::jsonb->>'utm_medium')) = 'probe'
                  or lower(btrim(s.utm_tracker::jsonb->>'utm_source')) in
                     ('prod-verification', 'prod-e2e-check', 'staging-e2e-check', 'verify')), false)
       and (g.sent_at at time zone 'Europe/Berlin')::date between greatest(:from::date, x.reader_from) and :to::date),
  goals as (
    select p.*,
      case p.goal
        when 'open_report' then (select min(rs.started_at) from personal_report pr
            join report_session rs on rs.personal_report_id = pr.id
           where pr.survey_submission_id = p.sid and rs.started_at >= p.sent_at
             and rs.started_at < p.sent_at + interval '${GOAL_DAYS} days'
             and not exists (select 1 from staff where staff.id = rs.user_id)
             -- A person's visit, not Google's ad crawler's (it opens report links too).
             and coalesce(rs.user_agent, '') !~* '(adsbot|headless|bot[/;) ]|crawler|spider|^curl/|^wget/|python-requests|go-http-client|okhttp|node-fetch|axios/)')
        when 'buy_full' then (select min(coalesce(pm.payment_date_time, pm.created_date_time)) from personal_report pr
            join payment pm on pm.personal_report_id = pr.id
           where pr.survey_submission_id = p.sid and pm.status = 'succeeded' and coalesce(pm.is_test, false) = false
             and pm.amount > 0 and pm.metadata->>'plan' in ('full_report', 'all_reports')
             and coalesce(pm.payment_date_time, pm.created_date_time) >= p.sent_at
             and coalesce(pm.payment_date_time, pm.created_date_time) < p.sent_at + interval '${GOAL_DAYS} days')
        when 'buy_core' then (select min(coalesce(pm.payment_date_time, pm.created_date_time)) from personal_report pr
            join payment pm on pm.personal_report_id = pr.id
           where pr.survey_submission_id = p.sid and pm.status = 'succeeded' and coalesce(pm.is_test, false) = false
             and pm.amount > 0 and pm.metadata->>'plan' = 'initial'
             and coalesce(pm.payment_date_time, pm.created_date_time) >= p.sent_at
             and coalesce(pm.payment_date_time, pm.created_date_time) < p.sent_at + interval '${GOAL_DAYS} days')
        when 'answer' then (select min(uf.answered_at) from unlock_feedback uf
           where uf.survey_submission_id = p.sid and uf.reason in (${REASONS})
             and uf.answered_at >= p.sent_at and uf.answered_at < p.sent_at + interval '${GOAL_DAYS} days'
             and (p.delivered_at is null or uf.answered_at >= p.delivered_at + interval '2 seconds'))
        when 'invite' then (select min(i.created_at) from app_user u
            join invite_event i on lower(btrim(i.referrer_email)) = lower(btrim(u.email))
           where u.id = p.user_id and i.created_at >= p.sent_at
             and i.created_at < p.sent_at + interval '${GOAL_DAYS} days')
        when 'share' then (select min(x.created_at) from personal_report pr
            join report_share x on x.personal_report_id = pr.id
           where pr.survey_submission_id = p.sid and x.created_at >= p.sent_at
             and x.created_at < p.sent_at + interval '${GOAL_DAYS} days')
        when 'buy_guide' then (select min(gp.paid_at) from app_user u
            join guide_purchase gp on lower(btrim(gp.customer_email)) = lower(btrim(u.email))
           where u.id = p.user_id and gp.status = 'paid' and gp.is_test = false and coalesce(gp.amount_cents, 0) > 0
             and gp.guide = case p.stage when 'nl_loveiq_4' then 'body_confidence' when 'nl_loveiq_7' then 'novelty_play' end
             and gp.paid_at >= p.sent_at and gp.paid_at < p.sent_at + interval '${GOAL_DAYS} days')
      end as goal_at
      from per_reader p),
  no_reader as (
    select g.resend_id, g.email_key as stage, g.sent_at, x.goal,
           (g.sent_at at time zone 'Europe/Berlin')::date as day,
           case when x.goal = 'buy_full' then (${BOUGHT("g.sent_at")}) end as goal_at,
           exists (select 1 from resend_webhook_event w where w.message_id = g.resend_id) as kept,
           (select min(w.received_at) from resend_webhook_event w
             where w.message_id = g.resend_id and w.event_type = 'email.delivered') as delivered_at,
           (select min(w.received_at) from resend_webhook_event w
             where w.message_id = g.resend_id and w.event_type = 'email.opened') as opened_at,
           (select min(w.received_at) from resend_webhook_event w
             where w.message_id = g.resend_id and w.event_type = 'email.clicked') as clicked_at,
           (select min(w.received_at) from resend_webhook_event w
             where w.message_id = g.resend_id and w.event_type = 'email.bounced') as bounced_at,
           (select min(w.received_at) from resend_webhook_event w
             where w.message_id = g.resend_id and w.event_type = 'email.complained') as complained_at
      from email_journey_send g
      join emails x on x.stage = g.email_key
     where g.email_key in (${NO_READER_KEYS}) and g.status = 'sent'
       and not exists (select 1 from team t where t.id::text = ${REPORT})
       and (g.sent_at at time zone 'Europe/Berlin')::date between greatest(:from::date, x.reader_from) and :to::date),
  counted as (
    select g.resend_id, g.stage, g.sid, g.sent_at, g.day, g.goal, g.goal_at, true as kept,
           g.delivered_at, g.opened_at, g.clicked_at, g.clicked_main_at, g.clicked_other_at,
           g.bounced_at, g.complained_at,
           (g.clicked_at is not null or (g.goal = 'answer' and g.goal_at is not null)) as clicked,
           (g.opened_at is not null or g.clicked_at is not null or (g.goal = 'answer' and g.goal_at is not null)) as opened,
           (g.delivered_at is not null or g.opened_at is not null or g.clicked_at is not null
             or (g.goal = 'answer' and g.goal_at is not null)) as delivered
      from goals g
    union all
    select n.resend_id, n.stage, null, n.sent_at, n.day, n.goal, n.goal_at, n.kept,
           n.delivered_at, n.opened_at, n.clicked_at, null, null, n.bounced_at, n.complained_at,
           n.clicked_at is not null,
           coalesce(n.opened_at, n.clicked_at) is not null,
           coalesce(n.delivered_at, n.opened_at, n.clicked_at) is not null
      from no_reader n),
  tallies as (
    select t.experiment, t.arm, t.event_type, t.day, sum(t.n) as n
      from email_experiment_event t
      join (values ${TALLIES}) x(experiment, t_from, t_to) on x.experiment = t.experiment
     where t.day between greatest(:from::date, x.t_from) and least(:to::date, coalesce(x.t_to, :to::date))
     group by 1, 2, 3, 4)`;

const PROD = (table: string, columns: string, filters: string, watch?: string): FieldTable => ({
  source: "production",
  table,
  columns,
  filters,
  ...(watch ? { watch } : {}),
});
const T_MSG = PROD(
  "email_message_event",
  "resend_id, stage, survey_submission_id, variant, event_type ('sent', 'delivered', 'opened', 'clicked', 'bounced', 'complained'), first_at",
  "Period: by the Berlin day each email was sent; its later events count too. The team's readers and our probes are left out.",
  `Kept per reader, from the stage and sub tags on each send, since 16 Oct 2026 for the 72-hour email and since each email's first send for the rest. Before 11 Nov 2026 the 'sent' event wasn't kept: an email's first event stands in for it. Only the first of each kind per email is kept.`
);
const T_TALLY = PROD(
  "email_experiment_event",
  "day, experiment, arm, event_type, n",
  "Period: by the day each event happened.",
  "Daily email counts per test version, for the emails no reader can be named for (share, invite; survey paused until 18 Oct 2026). The team's own tests are in them, and every open and click counts, so one reader clicking twice counts twice: each version's opens, clicks and complaints are capped at the emails it delivered."
);
const T_JOURNEY = PROD(
  "email_journey_send",
  "email_key ('survey_paused', 'survey_paused_2', the Libido Blueprint's 'libido_…'), target, status ('sent'), sent_at, resend_id",
  "Period: by the Berlin day each email was sent",
  "Survey paused's send log (from 19 Oct 2026; its second email from its start on 18 Nov 2026): it goes to an unfinished survey, so no reader is kept with it, and the team's own tests are in. The Libido Blueprint's readers have no LoveIQ survey: target names their report, and the team's are left out by its details email or a test payment."
);
const T_HOOK = PROD(
  "resend_webhook_event",
  "message_id, event_type ('email.sent', 'email.delivered', 'email.opened', 'email.clicked', 'email.bounced', 'email.complained'), received_at",
  "Joined to the send log by the email's id",
  "The email service's events, with the email's id from 5 Dec 2026 (20:23 Berlin): survey paused's emails sent before have no delivery, opens or clicks, and count as sent only."
);
const T_UF = PROD(
  "unlock_feedback",
  "resend_id, sent_at, survey_submission_id, reason, answered_at",
  "Period: by its send day",
  "The unlock question's own send log: its refused sends left no event, and are counted from here."
);
const T_SUPPR = PROD(
  "email_suppression",
  "email, reason ('unsubscribed'), source_campaign, created_at",
  "Period: by the Berlin day of the unsubscribe",
  "Kept by the campaign the unsubscribe link carried, so it can't be split by version. The team's addresses are left out."
);

const NEWSLETTER_STAGES = EMAILS.filter((d) => d.kind === "newsletter")
  .flatMap((d) => d.stages)
  .map(q)
  .join(", ");
const T_NL_MSG = PROD(
  "email_message_event",
  "resend_id, stage, survey_submission_id, event_type ('delivered', 'opened', 'clicked', 'clicked_main', 'clicked_other'), first_at",
  "Period: by the Berlin day each issue was sent; its later events count too. The team's readers and our probes are left out.",
  "For a newsletter issue the email webhook also keeps the first click by its link: clicked_main on the main call to action (its utm_content is main), clicked_other on any other link. A click on the preferences or unsubscribe link counts as no click: that reader is leaving."
);
const NL_SUBSCRIBER = (filters: string) =>
  PROD(
    "newsletter_subscriber",
    "id, user_id, newsletter, source, enrolled_at, unsubscribed_at, paused_until",
    filters,
    "One row per reader enrolled: a yes to hints and insights in the survey. No address is kept here."
  );
const T_NL_EVENT = PROD(
  "newsletter_preference_event",
  "subscriber_id, kind ('saved', 'paused', 'unsubscribed', 'resubscribed'), reason, created_at",
  "Period: by the Berlin day of the change",
  "Every change a reader makes on the email preferences page, kept as it happens. No free text, no address."
);
const NL_TEAM = "The team's own accounts are left out (ap_team_user).";

const CAVEAT_SOURCES =
  "Survey done, the receipts, share and invite are counted from 11 Nov 2026: before, the daily email counts of them also held staging's test emails (staging sent through the same account). An email no registry entry names shows on the overall page only, once an email of it is kept for a reader (a newsletter on another topic, say); one with no reader and no entry (the guides') is in All emails by template only.";

export const fields: FieldRegistry = {
  "emails.sent": {
    label: "Sent",
    what: "Every email we sent in the range, one per email. It says how much email goes out, not how well it lands; under each email, its share of the range's finished surveys.",
    stat: "Count",
    per: "per email sent",
    formula: { num: "Emails sent in the range" },
    caveat: `${CAVEAT_SOURCES} The Libido Blueprint's emails show no share: they follow a survey of their own.`,
    tables: [T_MSG, T_TALLY, T_UF, T_JOURNEY],
    query: {
      lang: "SQL",
      text: `${PER_READER}
select (select count(*) from counted)
     + coalesce((select sum(n) from tallies where event_type = 'sent'), 0) as sent;`,
    },
    related: ["emails.delivered", "emails.bounced"],
  },
  "emails.delivered": {
    label: "Delivered",
    what: "Share of the emails sent that reached the reader's mail server. A low share points to bad addresses or our sender's reputation.",
    good: "up",
    stat: "Share",
    per: "per email sent",
    formula: { num: "Delivered", den: "Sent, its delivery kept", mult: "× 100" },
    caveat: `An email opened or clicked counts as delivered even if its delivery event was lost. Delivered means accepted by the receiving server: it can still land in spam. Survey paused's emails sent before 5 Dec 2026 (20:23 Berlin) have no delivery, opens or clicks kept: they count as sent, and in no share. ${CAVEAT_SOURCES}`,
    tables: [T_MSG, T_TALLY, T_JOURNEY, T_HOOK],
    query: {
      lang: "SQL",
      text: `${PER_READER}
select (select count(*) filter (where delivered) from counted)
         + coalesce((select sum(n) from tallies where event_type = 'delivered'), 0) as delivered,
       (select count(*) filter (where kept) from counted)
         + coalesce((select sum(n) from tallies where event_type = 'sent'), 0) as sent_kept;`,
    },
    related: ["emails.sent", "emails.bounced"],
  },
  "emails.bounced": {
    label: "Bounced",
    what: "Share of the emails sent that were rejected, mostly because the address does not exist. Above about 4% hurts our sender's reputation.",
    good: "down",
    stat: "Share",
    per: "per email sent",
    formula: { num: "Bounced", den: "Sent, its delivery kept", mult: "× 100" },
    caveat:
      "A bounced address goes on our suppression list and is never mailed again. Sends the email service refused itself (an address on its own list) are sent, not bounced. Survey paused's emails sent before 5 Dec 2026 (20:23 Berlin) have no delivery, opens or clicks kept: they count as sent, and in no share.",
    tables: [T_MSG, T_TALLY, T_JOURNEY, T_HOOK],
    query: {
      lang: "SQL",
      text: `${PER_READER}
select (select count(*) filter (where bounced_at is not null) from counted)
         + coalesce((select sum(n) from tallies where event_type = 'bounced'), 0) as bounced,
       (select count(*) filter (where kept) from counted)
         + coalesce((select sum(n) from tallies where event_type = 'sent'), 0) as sent_kept;`,
    },
    related: ["emails.sent", "emails.delivered"],
  },
  "emails.opened": {
    label: "Opened",
    what: "Share of the delivered emails opened at least once. It says whether the subject line and sender make people look.",
    good: "up",
    stat: "Share",
    per: "per email delivered",
    formula: { num: "Opened", den: "Delivered (sent from 16 Oct 2026)", mult: "× 100" },
    caveat: `Open tracking went on on 16 Oct 2026: earlier emails are left out of both counts. Apple Mail and some others open every email by themselves, so read it as a ceiling, and trust clicks over opens. A click implies an open.`,
    tables: [T_MSG, T_TALLY, T_JOURNEY, T_HOOK],
    query: {
      lang: "SQL",
      text: `${PER_READER}
select (select count(*) filter (where opened) from counted)
         -- a tally counts every open: each version's at most the emails it delivered, as the page caps it
         + coalesce((select sum(least(o, d)) from (
             select coalesce(sum(n) filter (where event_type = 'opened'), 0) as o,
                    coalesce(sum(n) filter (where event_type = 'delivered' and day >= date '${OPENS_FROM}'), 0) as d
               from tallies group by experiment, arm) x), 0) as opened,
       (select count(*) filter (where delivered and day >= date '${OPENS_FROM}') from counted)
         + coalesce((select sum(n) from tallies where event_type = 'delivered' and day >= date '${OPENS_FROM}'), 0) as delivered;`,
    },
    related: ["emails.clicked"],
  },
  "emails.clicked": {
    label: "Clicked",
    what: "Share of the delivered emails where the reader clicked a link: the surest sign an email made someone act, and the main proxy for whether a change to an email works.",
    good: "up",
    stat: "Share",
    per: "per email delivered",
    formula: { num: "Clicked", den: "Delivered", mult: "× 100" },
    caveat:
      "Counted once per email, however many links were clicked; an answer to the unlock question is a click on it. Share and invite count each click (their daily email counts, as survey paused's did until 18 Oct 2026), up to the emails they delivered. Link scanners in company inboxes can click too.",
    tables: [T_MSG, T_TALLY, T_JOURNEY, T_HOOK],
    query: {
      lang: "SQL",
      text: `${PER_READER}
select (select count(*) filter (where clicked) from counted)
         -- a tally counts every click: each version's at most the emails it delivered, as the page caps it
         + coalesce((select sum(least(c, d)) from (
             select coalesce(sum(n) filter (where event_type = 'clicked'), 0) as c,
                    coalesce(sum(n) filter (where event_type = 'delivered'), 0) as d
               from tallies group by experiment, arm) x), 0) as clicked,
       (select count(*) filter (where delivered) from counted)
         + coalesce((select sum(n) from tallies where event_type = 'delivered'), 0) as delivered;`,
    },
    related: ["emails.opened", "emails.clicks30"],
  },
  "emails.complaints": {
    label: "Spam complaints",
    what: "Emails a reader marked as spam. Even a few per thousand can push our mail into spam folders.",
    good: "down",
    stat: "Count",
    per: "per email delivered",
    formula: { num: "Marked as spam" },
    caveat:
      "Only providers that report complaints back are counted (Gmail and Outlook do). Kept per reader from 11 Nov 2026; a complaint also puts the address on our suppression list.",
    tables: [T_MSG, T_TALLY, T_JOURNEY, T_HOOK],
    query: {
      lang: "SQL",
      text: `${PER_READER}
select (select count(*) filter (where complained_at is not null) from counted)
     + coalesce((select sum(least(c, d)) from (
         select coalesce(sum(n) filter (where event_type = 'complained'), 0) as c,
                coalesce(sum(n) filter (where event_type = 'delivered'), 0) as d
           from tallies group by experiment, arm) x), 0) as complaints;`,
    },
  },
  "emails.unsubscribed": {
    label: "Unsubscribed",
    what: "Share of the delivered emails after which the reader unsubscribed: the cost of every send. A rising share means an email feels unwanted or too frequent.",
    good: "down",
    stat: "Share",
    per: "per email delivered",
    formula: { num: "Unsubscribes", den: "Delivered", mult: "× 100" },
    caveat:
      "Kept by the campaign the unsubscribe link carried, on the days its email is counted, so not by version. Some emails share one: Core Archetype unlocked carries the €1.99 receipt's it replaced on 18 Nov 2026, and both show on Core Archetype unlocked's row; Full report unlocked and Purchase · all reports carry the full-report receipt's, and theirs show on Purchase · full report's row.",
    tables: [T_SUPPR, T_MSG],
    query: {
      lang: "SQL",
      text: `with campaigns(campaign, c_from) as (values ${CAMPAIGNS}),
  staff_addr as (select lower(btrim(u.email)) as addr from app_user u where u.id in (select id from ap_team_user))
select count(*) as unsubscribes
  from email_suppression es
  join campaigns c on c.campaign = es.source_campaign
 where es.reason = 'unsubscribed'
   and (es.created_at at time zone 'Europe/Berlin')::date between greatest(:from::date, c.c_from) and :to::date
   and not exists (select 1 from staff_addr t where t.addr = lower(btrim(es.email)))
   and split_part(lower(btrim(es.email)), '@', 2) <> 'loveiq.org';`,
    },
    related: ["emails.delivered"],
  },
  "emails.goal": {
    label: "CVR goal",
    what: "The one action an email is sent to cause: open the report, answer the unlock question, buy the full report, invite a friend. It defines what counts as that email's conversion.",
    stat: "Definition",
    per: "per email",
    formula: { num: "One goal per email, set in the email registry" },
    caveat:
      "An email sent before its reader has a survey (survey paused) or to someone else (share, invite) has no reader to follow: its goal reads “not tracked”. So does a Libido Blueprint email that sells nothing: hold the pointer over the words for the reason.",
    tables: [T_MSG],
    query: {
      lang: "SQL",
      text: `-- The goal each email is read by (features/admin/server/ap/email-registry.ts).
select stage, reader_from as counted_from, goal
  from (values
    ${STAGES}) as e(stage, reader_from, goal)
 order by stage;`,
    },
    related: ["emails.conversions"],
  },
  "emails.conversions": {
    label: "Conversions",
    what: "Readers who did the email's goal within 7 days of it, as a count and as a share of the emails sent: an email is judged by the action it is sent for.",
    good: "up",
    stat: "Share",
    per: "per email sent",
    formula: {
      num: "Goal reached within 7 days",
      den: "Emails sent (counted per reader)",
      mult: "× 100",
    },
    caveat:
      "Read per reader only, and only for emails whose 7 days are over: a younger email can't have missed its goal yet. A report already open when the email arrives counts only if it is opened again. A goal reached for another reason (the reader came back by themselves) counts too: it is what happened after the email, not proof the email caused it. Emails of the last 7 days are still inside their window. A report opened means a person's report session: not the team's own look, nor, from 13 Dec 2026, Google's ad crawler's (it opens report links too, and was 43 of the 62 gift emails counted as opened from 12 Nov to 11 Dec 2026). A purchase is a paid one (gifts and €0 codes are not). For the Libido Blueprint it is one of the report the email was about.",
    tables: [
      T_MSG,
      T_JOURNEY,
      PROD(
        "libido_blueprint_payment",
        "response_id, status, is_test, amount_paid_cents, paid_at",
        "After each Libido Blueprint send, 7 days"
      ),
      PROD(
        "report_session",
        "personal_report_id, user_id, user_agent, started_at",
        "After each send, 7 days; not Google's ad crawler's (user_agent)"
      ),
      PROD(
        "payment",
        "personal_report_id, status, amount, is_test, metadata->>'plan', payment_date_time",
        "After each send, 7 days"
      ),
      T_UF,
    ],
    query: {
      lang: "SQL",
      text: `${PER_READER}
select count(*) filter (where goal_at is not null) as conversions,
       count(*) as sent
  from counted
 where goal <> ''
   and sent_at + interval '${GOAL_DAYS} days' <= now();`,
    },
    related: ["emails.goal", "emails.sent"],
  },
  "emails.clicks30": {
    label: "Clicks · 30 days",
    what: "Clicks per day over the 30 days ending with the range, with the trend per week: is an email getting more clicks or fewer since we changed it?",
    good: "up",
    stat: "Count",
    per: "per day",
    formula: { num: "Clicks per day", den: "", mult: "trend: least squares, per week" },
    caveat:
      "By the day of the click, whichever day the email went out. Share and invite count every click (their daily email counts, as survey paused's did until 18 Oct 2026).",
    tables: [T_MSG, T_TALLY, T_JOURNEY, T_HOOK],
    query: {
      lang: "SQL",
      text: `-- Run with :from = the range's last day minus 29 days.
${PER_READER.replaceAll(
  "between greatest(:from::date, x.reader_from) and :to::date)",
  "<= :to::date and (g.sent_at at time zone 'Europe/Berlin')::date >= x.reader_from)"
)}
select coalesce(c.day, t.day) as day, coalesce(c.n, 0) + coalesce(t.n, 0) as clicks
  from (select ((coalesce(clicked_at, goal_at)) at time zone 'Europe/Berlin')::date as day, count(*) as n
          from counted where clicked group by 1) c
  full join (select day, sum(n) as n from tallies where event_type = 'clicked' group by 1) t on t.day = c.day
 where coalesce(c.day, t.day) between :from::date and :to::date
 order by 1;`,
    },
    related: ["emails.clicked"],
  },
  "emails.weeks": {
    label: "Week by week",
    what: "Emails sent each Monday-to-Sunday week, and the clicks on them per email sent: how much we send and how much of it lands, over time.",
    good: "up",
    stat: "Count and share",
    per: "per week",
    formula: { num: "Clicked", den: "Sent that week, its delivery kept", mult: "× 100" },
    caveat: `A week's emails are still being clicked for a few days after it, so the latest week reads low at first. The weeks start on ${shortDate(COUNTED_FROM)} ${COUNTED_FROM.slice(0, 4)}, the first day any email is counted. Survey paused's emails sent before 5 Dec 2026 (20:23 Berlin) have no delivery, opens or clicks kept: they count as sent, and in no share.`,
    tables: [T_MSG, T_TALLY, T_JOURNEY, T_HOOK],
    query: {
      lang: "SQL",
      text: `${PER_READER}
select date_trunc('week', d)::date as week, sum(sent) as sent, sum(kept) as sent_kept, sum(clicked) as clicked
  from (select day as d, 1 as sent, case when kept then 1 else 0 end as kept,
               case when clicked then 1 else 0 end as clicked from counted
        union all
        select day, case when event_type = 'sent' then n else 0 end,
               case when event_type = 'sent' then n else 0 end,
               case when event_type = 'clicked' then n else 0 end
          from tallies) x
 group by 1 order by 1;`,
    },
    related: ["emails.sent", "emails.clicked"],
  },
  "emails.holdout": {
    label: "Sent vs. kept back",
    what: "Whether an email adds sales. 2 in 10 readers of each of these emails, drawn at random, don't get it. Nothing else differs between the two groups, so the gap between their rates is the email's own doing.",
    stat: "Share",
    per: "per reader the email went to, or would have gone to",
    formula: {
      num: "Readers who bought what the email sells in the 7 days after it went, or would have gone",
      den: "Readers of that group whose 7 days are over",
      mult: "× 100, once for each group",
    },
    caveat:
      "Each email draws on its own, so a reader kept back from one can still get the others, and both groups of an email get those alike. A purchase is a paid one: opening the Core Archetype for €0 isn't. Sent and Kept back count every reader in the range; buyers, rates and the result only those whose 7 days are over. A result needs 30 such readers in each group, then 5 who bought and 5 who didn't, and a gap chance alone would give less than 1 time in 20. An email that was refused on its way out is in neither group. The Libido Blueprint's emails that sell nothing keep 2 in 10 readers back too, and aren't here: there is no purchase to compare.",
    tables: [
      PROD(
        "email_journey_send",
        "email_key, status ('sent', 'held'), claimed_at, survey_submission_id, target (a Libido Blueprint reader's report)",
        "Period: by the Berlin day the email went, or would have gone (claimed_at)",
        "The emails' own log: one row per email and reader. A reader kept back has a 'held' row and gets nothing, and stays kept back."
      ),
      PROD(
        "payment",
        "personal_report_id, status, is_test, amount, metadata (plan), payment_date_time",
        "The 7 days after each row's claimed_at; succeeded, paid, not a test",
        "Plan 'initial' is the Core Archetype; 'full_report' and 'all_reports' are the full report."
      ),
      PROD(
        "personal_report",
        "id, survey_submission_id",
        "The reader's report: joins their payments"
      ),
      PROD(
        "survey_submission",
        "id, user_id, utm_tracker",
        "The team's accounts and our own probes are left out"
      ),
      PROD(
        "libido_blueprint_payment",
        "response_id, status, is_test, amount_paid_cents, paid_at",
        "The 7 days after each row's claimed_at; paid, over €0. A test payment leaves its whole run out"
      ),
      PROD(
        "libido_blueprint_contact",
        "response_id, email",
        "Read only to leave the team's runs out"
      ),
    ],
    query: {
      lang: "SQL",
      text: `with r as (
    select g.email_key, g.status = 'held' as held, g.claimed_at, g.survey_submission_id as sid,
           g.claimed_at + interval '${GOAL_DAYS} days' <= now() as done
      from email_journey_send g
      join survey_submission s on s.id = g.survey_submission_id
     where g.email_key in (${HELD_OUT}) and g.status in ('sent', 'held')
       and (g.claimed_at at time zone 'Europe/Berlin')::date between :from::date and :to::date
       and not exists (select 1 from ap_team_user t where t.id = s.user_id)
       and not coalesce(pg_input_is_valid(s.utm_tracker, 'jsonb')
             and jsonb_typeof(s.utm_tracker::jsonb) = 'object'
             and (lower(btrim(s.utm_tracker::jsonb->>'utm_medium')) = 'probe'
                  or lower(btrim(s.utm_tracker::jsonb->>'utm_source')) in
                     ('prod-verification', 'prod-e2e-check', 'staging-e2e-check', 'verify')), false)),
  b as (
    select r.*, exists (
             select 1 from personal_report pr
               join payment pm on pm.personal_report_id = pr.id
              where pr.survey_submission_id = r.sid and pm.status = 'succeeded'
                and coalesce(pm.is_test, false) = false and pm.amount > 0
                and case when r.email_key in (${HELD_OUT_CORE}) then pm.metadata->>'plan' = 'initial'
                         else pm.metadata->>'plan' in ('full_report', 'all_reports') end
                and coalesce(pm.payment_date_time, pm.created_date_time) >= r.claimed_at
                and coalesce(pm.payment_date_time, pm.created_date_time)
                    < r.claimed_at + interval '${GOAL_DAYS} days') as bought
      from r),
  ${TEAM},
  l as (
    select g.email_key, g.status = 'held' as held, g.claimed_at + interval '${GOAL_DAYS} days' <= now() as done,
           (${BOUGHT("g.claimed_at")}) is not null as bought
      from email_journey_send g
     where g.email_key in (${LIBIDO_HELD_OUT.map(q).join(", ")}) and g.status in ('sent', 'held')
       and (g.claimed_at at time zone 'Europe/Berlin')::date between :from::date and :to::date
       and not exists (select 1 from team t where t.id::text = ${REPORT}))
select email_key,
       count(*) filter (where not held) as sent,
       count(*) filter (where done and bought and not held) as bought_with_it,
       round(100.0 * count(*) filter (where done and bought and not held)
             / nullif(count(*) filter (where done and not held), 0), 1) as rate_with_it,
       count(*) filter (where held) as kept_back,
       count(*) filter (where done and bought and held) as bought_without_it,
       round(100.0 * count(*) filter (where done and bought and held)
             / nullif(count(*) filter (where done and held), 0), 1) as rate_without_it
  from (select email_key, held, done, bought from b
        union all select email_key, held, done, bought from l) x
 group by email_key
 order by email_key;`,
    },
    related: ["emails.conversions", "emails.goal"],
  },
  "emails.byTemplate": {
    label: "All emails by template",
    what: "Every email we send, one row per template: how many went out, and the share delivered, opened and clicked. An email with no reader to follow shows only here (the guides' buyer email, say).",
    stat: "Count and share",
    per: "per email sent",
    formula: {
      num: "Sent; delivered ÷ sent; opened and clicked ÷ delivered",
      mult: "× 100 for the shares",
    },
    caveat:
      "Each send names its template from 5 Dec 2026 (20:23 Berlin): an email sent before isn't here. Every send counts, the team's own included, and an email that goes to the team itself (the funding radar, a trial send) is marked “to the team”; only test addresses are left out. A click counts as an open, and an open as a delivery.",
    tables: [
      PROD(
        "resend_webhook_event",
        "message_id, template, event_type, received_at",
        "Period: by the Berlin day each email's send event arrived; its later events count too",
        "The email service's events, one row each, with the email's id and its template tag from 5 Dec 2026 (20:23 Berlin)."
      ),
    ],
    query: {
      lang: "SQL",
      text: `with b as (
    select (:from::date::timestamp at time zone 'Europe/Berlin') as since_ts,
           ((:to::date + 1)::timestamp at time zone 'Europe/Berlin') as until_ts),
  sent as (
    select w.message_id, max(w.template) as template
      from resend_webhook_event w, b
     where w.event_type = 'email.sent' and w.message_id is not null and w.template is not null
       and w.received_at >= b.since_ts and w.received_at < b.until_ts
     group by w.message_id),
  msg as (
    select s.template,
           bool_or(w.event_type = 'email.delivered') as delivered,
           bool_or(w.event_type = 'email.opened') as opened,
           bool_or(w.event_type = 'email.clicked') as clicked,
           bool_or(w.event_type = 'email.bounced') as bounced,
           bool_or(w.event_type = 'email.complained') as complained
      from sent s
      join resend_webhook_event w on w.message_id = s.message_id
      cross join b
     where w.received_at >= b.since_ts - interval '1 day'
     group by s.message_id, s.template)
select template, count(*) as sent,
       count(*) filter (where delivered or opened or clicked) as delivered,
       count(*) filter (where opened or clicked) as opened,
       count(*) filter (where clicked) as clicked,
       count(*) filter (where bounced) as bounced,
       count(*) filter (where complained) as complaints
  from msg
 group by template
 order by sent desc, template;`,
    },
    related: ["emails.sent", "emails.delivered", "emails.clicked"],
  },
  "emails.byNewsletter": {
    label: "By newsletter",
    what: "Each newsletter's issues sent in the range and how they did together: how many issues went out, how many emails, and the share opened and clicked.",
    stat: "Count and share",
    per: "per newsletter",
    formula: {
      num: "Issues sent; emails sent; opened ÷ delivered; clicked ÷ delivered",
      mult: "× 100 for the shares",
    },
    caveat:
      "An issue is one newsletter email. Sent to each reader on their own day, it is still one issue, over several days. Each issue is counted per reader from 4 Dec 2026; the team's readers and our probes are left out. A newsletter on another topic shows under “Other topics that will follow” from its first issue.",
    tables: [T_NL_MSG],
    query: {
      lang: "SQL",
      text: `${PER_READER}
select stage, min(day) as first_sent, max(day) as last_sent, count(*) as sent,
       count(*) filter (where delivered) as delivered,
       count(*) filter (where opened) as opened,
       count(*) filter (where clicked) as clicked
  from counted
 where stage in (${NEWSLETTER_STAGES})
 group by stage
 order by stage;`,
    },
    related: ["emails.ctrMain", "emails.ctrOther", "emails.nlSubscribers"],
  },
  "emails.ctrMain": {
    label: "CTR · main CTA",
    what: "Click-through rate on the issue's main call to action: clicks on it ÷ delivered, with the number of clicks. It says whether an issue moved readers to do the one thing it asks.",
    good: "up",
    stat: "Share",
    per: "per email delivered",
    formula: {
      num: "Emails whose main call to action was clicked",
      den: "Delivered",
      mult: "× 100",
    },
    caveat:
      "Newsletter issues only: their links say which one is the main call to action. Counted once per email, however often it was clicked. A click on the preferences or unsubscribe link is someone leaving, so it counts as no click. Link scanners in company inboxes can click too.",
    tables: [T_NL_MSG],
    query: {
      lang: "SQL",
      text: `${PER_READER}
select stage, count(*) filter (where clicked_main_at is not null) as main_cta_clicks,
       count(*) filter (where delivered) as delivered
  from counted
 where stage in (${NEWSLETTER_STAGES})
 group by stage
 order by stage;`,
    },
    related: ["emails.ctrOther", "emails.clicked"],
  },
  "emails.ctrOther": {
    label: "CTR · other links",
    what: "Click-through rate on every other link in the issue: clicks on them ÷ delivered, with the number of clicks. It shows how much readers use the rest of the issue.",
    good: "up",
    stat: "Share",
    per: "per email delivered",
    formula: { num: "Emails where any other link was clicked", den: "Delivered", mult: "× 100" },
    caveat:
      "Newsletter issues only. Counted once per email, however many other links were clicked. A reader who clicks the main call to action and another link counts in both, so the two rates can add up to more than Clicked. The preferences and unsubscribe links are not counted.",
    tables: [T_NL_MSG],
    query: {
      lang: "SQL",
      text: `${PER_READER}
select stage, count(*) filter (where clicked_other_at is not null) as other_link_clicks,
       count(*) filter (where delivered) as delivered
  from counted
 where stage in (${NEWSLETTER_STAGES})
 group by stage
 order by stage;`,
    },
    related: ["emails.ctrMain", "emails.clicked"],
  },
  "emails.nlSubscribers": {
    label: "Subscribers now",
    what: "Readers who get the newsletter today: enrolled, and not unsubscribed or on our suppression list. Readers on a 30-day pause are among them and get no email until it ends.",
    stat: "Count",
    per: "per reader",
    formula: { num: "Enrolled readers who have not left, now" },
    caveat: `Read as it stands now, whatever the range. A reader has left once they unsubscribe on the preferences page, their address is on our suppression list (an unsubscribe from any email, a bounce or a spam complaint), or they take the survey again and their latest answer to the hints-and-insights question is no. ${NL_TEAM}`,
    tables: [
      NL_SUBSCRIBER("None: read as it stands now"),
      PROD(
        "email_suppression",
        "email, created_at",
        "None: read as it stands now",
        "Any entry for the reader's address means they left: an unsubscribe, a bounce or a complaint."
      ),
      PROD(
        "survey_submission",
        "user_id, marketing_opt_in, created_date_time",
        "None: read as it stands now",
        "The reader's latest answer to the hints-and-insights question: a no on a retake means they left."
      ),
    ],
    query: {
      lang: "SQL",
      text: `with staff as (select id from ap_team_user),
  subs as (
    select s.newsletter, s.paused_until,
           coalesce(s.unsubscribed_at,
                    (select min(es.created_at) from email_suppression es
                      where es.email = lower(btrim(u.email))),
                    (select case when not ss.marketing_opt_in
                                 then coalesce(ss.created_date_time, s.enrolled_at) end
                       from survey_submission ss
                      where ss.user_id = s.user_id and ss.marketing_opt_in is not null
                      order by ss.id desc
                      limit 1)) as left_at
      from newsletter_subscriber s
      join app_user u on u.id = s.user_id
     where not exists (select 1 from staff where staff.id = s.user_id))
select newsletter,
       count(*) filter (where left_at is null) as subscribers,
       count(*) filter (where left_at is null and paused_until > now()) as paused
  from subs
 group by newsletter
 order by newsletter;`,
    },
    related: ["emails.nlEnrolled", "emails.nlKept"],
  },
  "emails.nlEnrolled": {
    label: "Enrolled in the range",
    what: "Readers who joined the newsletter in the range: new readers who said yes to hints and insights in the survey, and earlier ones added in weekly batches.",
    stat: "Count",
    per: "per reader",
    formula: { num: "Readers enrolled in the range" },
    caveat: `By the Berlin day each reader was enrolled. ${NL_TEAM}`,
    tables: [NL_SUBSCRIBER("Period: by the Berlin day each reader was enrolled")],
    query: {
      lang: "SQL",
      text: `with staff as (select id from ap_team_user)
select s.newsletter, s.source, count(*) as enrolled
  from newsletter_subscriber s
 where not exists (select 1 from staff where staff.id = s.user_id)
   and (s.enrolled_at at time zone 'Europe/Berlin')::date between :from::date and :to::date
 group by 1, 2
 order by 1, 2;`,
    },
    related: ["emails.nlSubscribers"],
  },
  "emails.nlLeft": {
    label: "Why readers left",
    what: "The reasons readers gave on the email preferences page when they unsubscribed in the range, each with its share of everyone who left there.",
    stat: "Count and share",
    per: "per unsubscribe",
    formula: {
      num: "Unsubscribes with this reason",
      den: "Unsubscribes on the preferences page",
      mult: "× 100",
    },
    caveat: `Only unsubscribes made on the preferences page are here, with the reason picked or none. The mail app's own unsubscribe button skips that page and gives no reason; the issues' Unsubscribed column counts every unsubscribe. A reader who undid it within a day still counts. ${NL_TEAM}`,
    tables: [T_NL_EVENT, NL_SUBSCRIBER("Joined for the newsletter and to leave the team out")],
    query: {
      lang: "SQL",
      text: `with staff as (select id from ap_team_user)
select s.newsletter, coalesce(e.reason, 'no reason given') as reason, count(*) as unsubscribes,
       round(100.0 * count(*) / sum(count(*)) over (partition by s.newsletter), 1) as share_pct
  from newsletter_preference_event e
  join newsletter_subscriber s on s.id = e.subscriber_id
 where e.kind = 'unsubscribed'
   and not exists (select 1 from staff where staff.id = s.user_id)
   and (e.created_at at time zone 'Europe/Berlin')::date between :from::date and :to::date
 group by 1, 2
 order by 1, 3 desc;`,
    },
    related: ["emails.unsubscribed", "emails.nlKept"],
  },
  "emails.nlKept": {
    label: "Kept with less instead",
    what: "Readers who chose less instead of leaving, in the range: a 30-day pause, or fewer emails or other topics saved on the email preferences page.",
    good: "up",
    stat: "Count",
    per: "per change",
    formula: { num: "Pauses + changes saved on the preferences page" },
    caveat: `Each change counts once, so a reader who paused and later changed their topics counts twice. ${NL_TEAM}`,
    tables: [T_NL_EVENT, NL_SUBSCRIBER("Joined for the newsletter and to leave the team out")],
    query: {
      lang: "SQL",
      text: `with staff as (select id from ap_team_user)
select s.newsletter, e.kind, count(*) as changes
  from newsletter_preference_event e
  join newsletter_subscriber s on s.id = e.subscriber_id
 where e.kind in ('paused', 'saved')
   and not exists (select 1 from staff where staff.id = s.user_id)
   and (e.created_at at time zone 'Europe/Berlin')::date between :from::date and :to::date
 group by 1, 2
 order by 1, 2;`,
    },
    related: ["emails.nlLeft", "emails.nlSubscribers"],
  },
};
