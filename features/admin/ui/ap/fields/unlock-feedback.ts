/**
 * The Unlock feedback page's tiles (Assessment A › Unlock feedback): the "why didn't you unlock?"
 * email, read as the page reads it (features/admin/server/ap/unlock-feedback.ts, over
 * ap_unlock_feedback). Each query was run read-only on production and gave the page's own tiles
 * for the last 30 and the last 90 days.
 */
import { UNLOCK_REASONS } from "@features/unlock-feedback/logic/reasons";

import type { FieldRegistry, FieldTable } from "./types";

const REASONS = UNLOCK_REASONS.map((r) => `'${r}'`).join(", ");

/**
 * The emails sent in the range, as the page counts each: the team's readers and our probes left
 * out, a click implying an open and an open a delivery, and an answer only with one of the eight
 * reasons and not within 2 s of the delivery (a scanner or a bot).
 */
const EMAILS = `with
  staff as (select id from ap_team_user),
  emails as (
    select uf.survey_submission_id as sid, uf.reason, uf.answered_at, uf.chips, uf.note,
           coalesce(uf.already_paid, false) as already_paid, uf.unlocked_at, s.user_id
      from unlock_feedback uf
      join survey_submission s on s.id = uf.survey_submission_id
     where uf.sent_at >= (:from::timestamp at time zone 'Europe/Berlin')
       and uf.sent_at < ((:to + 1)::timestamp at time zone 'Europe/Berlin')
       and not exists (select 1 from staff where staff.id = s.user_id)
       and not coalesce(pg_input_is_valid(s.utm_tracker, 'jsonb')
             and jsonb_typeof(s.utm_tracker::jsonb) = 'object'
             and (lower(btrim(s.utm_tracker::jsonb->>'utm_medium')) = 'probe'
                  or lower(btrim(s.utm_tracker::jsonb->>'utm_source')) in
                     ('prod-verification', 'prod-e2e-check', 'staging-e2e-check', 'verify')), false)),
  ev as (
    select m.survey_submission_id as sid,
           min(m.first_at) filter (where m.event_type = 'delivered') as delivered_at,
           min(m.first_at) filter (where m.event_type = 'opened') as opened_at,
           min(m.first_at) filter (where m.event_type = 'clicked') as clicked_at
      from email_message_event m
     where m.stage = 'unlock_feedback' and m.survey_submission_id in (select sid from emails)
     group by 1),
  answered as (
    select e.*, ev.delivered_at, ev.opened_at, ev.clicked_at,
           (e.answered_at is not null and e.reason in (${REASONS})) as tapped
      from emails e left join ev on ev.sid = e.sid),
  counted as (
    select a.*,
           (a.delivered_at is not null or a.opened_at is not null or a.clicked_at is not null
             or a.tapped) as delivered,
           (a.tapped and (a.delivered_at is null
             or a.answered_at >= a.delivered_at + interval '2 seconds')) as answer
      from answered a)`;

const PROD = (table: string, columns: string, filters: string, watch?: string): FieldTable => ({
  source: "production",
  table,
  columns,
  filters,
  ...(watch ? { watch } : {}),
});
const T_UF = PROD(
  "unlock_feedback",
  "survey_submission_id, sent_at, reason, answered_at, chips, note, already_paid, unlocked_at",
  "Period: by the Berlin day each email was sent (sent_at); what happened to it since counts too, up to now.",
  "One row per reader, claimed before the email goes. An admin's test goes to the team's own report, so it never counts."
);
const T_SUB = PROD(
  "survey_submission",
  "id, user_id, utm_tracker",
  "Leaves out the team's readers (ap_team_user) and our own probes (utm_tracker), as every AP page does."
);
const T_MSG = PROD(
  "email_message_event",
  "survey_submission_id, stage ('unlock_feedback'), event_type ('delivered', 'opened', 'clicked'), first_at",
  "Matched to each email by its reader's submission; not cut at the range's end.",
  "The first event of each kind per email. Apple Mail opens every email by itself, so an open is a ceiling."
);

const CAVEAT =
  "Read by the Berlin day each email was sent; what happened to it since counts too, up to now. The team's readers and our own probes are left out.";

export const fields: FieldRegistry = {
  "unlock.delivered": {
    label: "Delivered",
    what: "How many of the emails sent in the range reached the reader. The line under it is their share of the emails sent.",
    good: "up",
    stat: "Count",
    per: "per email sent (one per reader)",
    formula: { num: "Emails sent in the range that were delivered, opened, clicked or answered" },
    caveat: `An email opened, clicked or answered counts as delivered even when its delivery event was lost. Delivered means the receiving server took it: it can still land in spam. ${CAVEAT}`,
    tables: [T_UF, T_SUB, T_MSG],
    query: {
      lang: "SQL",
      text: `${EMAILS}
select count(*) filter (where delivered) as delivered, count(*) as sent
  from counted;`,
    },
    related: ["unlock.answers", "unlock.unsubscribed"],
  },
  "unlock.answers": {
    label: "Answers",
    what: "Readers who tapped one of the eight reasons in the email and whose answer the /why page recorded in a browser. The line under it is their share of the emails delivered.",
    good: "up",
    stat: "Count",
    per: "per reader (one answer each)",
    formula: {
      num: "Emails with one of the eight reasons recorded, less those answered within 2 seconds of the delivery",
    },
    caveat: `An answer within 2 seconds of the delivery is taken for a link scanner or a bot and left out, as is a click whose page didn't load in a browser. A reader who changed their answer counts once. ${CAVEAT}`,
    tables: [T_UF, T_SUB, T_MSG],
    query: {
      lang: "SQL",
      text: `${EMAILS}
select count(*) filter (where answer) as answers,
       count(*) filter (where delivered) as delivered
  from counted;`,
    },
    related: ["unlock.detail", "unlock.unlocks"],
  },
  "unlock.detail": {
    label: "Added detail",
    what: "Answers where the reader also picked a chip or wrote something on the follow-up page. The line under it is their share of the answers.",
    good: "up",
    stat: "Count",
    per: "per answer",
    formula: { num: "Answers with at least one chip picked or some words written" },
    caveat: `A change of answer alone is no detail: the follow-up page stamps every post, so only chips or words count. ${CAVEAT}`,
    tables: [T_UF, T_SUB, T_MSG],
    query: {
      lang: "SQL",
      text: `${EMAILS}
select count(*) filter (where answer and (coalesce(cardinality(chips), 0) > 0
                                          or nullif(btrim(note), '') is not null)) as added_detail,
       count(*) filter (where answer) as answers
  from counted;`,
    },
    related: ["unlock.answers"],
  },
  "unlock.unlocks": {
    label: "Free unlocks",
    what: "Readers whose answer gave them their full report for free: one per answer, unless they had bought it before answering. The line under it says how many had.",
    good: "up",
    stat: "Count",
    per: "per reader",
    formula: {
      num: "Answers that gave the reader the full report, from readers who hadn't bought it",
    },
    caveat: `The free report is a €0 payment marked as this email's, so it isn't counted as a sale. ${CAVEAT}`,
    tables: [T_UF, T_SUB, T_MSG],
    query: {
      lang: "SQL",
      text: `${EMAILS}
select count(*) filter (where answer and not already_paid and unlocked_at is not null) as free_unlocks,
       count(*) filter (where answer and already_paid) as had_bought_already
  from counted;`,
    },
    related: ["unlock.answers", "unlock.report"],
  },
  "unlock.report": {
    label: "Opened report",
    what: "Readers given the full report for free who went on to read past its first chapter: the gift was used. The line under it is their share of the free unlocks.",
    good: "up",
    stat: "Count",
    per: "per free unlock",
    formula: {
      num: "Free reports with a second or more in a chapter past the first, or anything used in one, from the moment the reader got it",
    },
    caveat: `Read from the report's own reading per chapter, from the moment the reader got it; the introduction doesn't count. ${CAVEAT}`,
    tables: [
      T_UF,
      T_SUB,
      T_MSG,
      PROD(
        "analytics_event",
        "survey_submission_id, event_type ('report_chapter_stats'), event_time, metadata.chapters",
        "From the moment the reader got the free report, whatever the range."
      ),
    ],
    query: {
      lang: "SQL",
      text: `${EMAILS},
  unlocked as (
    select sid, unlocked_at from counted
     where answer and not already_paid and unlocked_at is not null),
  saves as (
    select u.sid, c.key as chapter,
           case when c.value->>'ms' ~ '^[0-9]{1,8}$' then (c.value->>'ms')::int else 0 end as ms,
           (coalesce(c.value->>'open', '') ~ '^[1-9][0-9]{0,5}$'
             or coalesce(c.value->>'show_all', '') ~ '^[1-9][0-9]{0,5}$'
             or coalesce(c.value->>'learn_more', '') ~ '^[1-9][0-9]{0,5}$'
             or coalesce(c.value->>'try_this', '') ~ '^[1-9][0-9]{0,5}$'
             or coalesce(c.value->>'pw_seen', '') ~ '^[1-9][0-9]{0,5}$'
             or coalesce(c.value->>'pw_click', '') ~ '^[1-9][0-9]{0,5}$') as used
      from unlocked u
      join analytics_event a
        on a.survey_submission_id = u.sid and a.event_type = 'report_chapter_stats'
       and a.event_time >= u.unlocked_at
      cross join lateral jsonb_each(case when jsonb_typeof(a.metadata->'chapters') = 'object'
                                         then a.metadata->'chapters' else '{}'::jsonb end) as c
     where jsonb_typeof(c.value) = 'object' and c.key ~ '^[a-z][a-z0-9_]{0,79}$'),
  past_first as (
    select distinct sid from saves
     where chapter <> 'introduction'
     group by sid, chapter
    having sum(ms) >= 1000 or bool_or(used))
select (select count(*) from past_first) as opened_report,
       (select count(*) from unlocked) as free_unlocks;`,
    },
    related: ["unlock.unlocks"],
  },
  "unlock.unsubscribed": {
    label: "Unsubscribed",
    what: "Readers of these emails who unsubscribed through this email's link: the cost of sending it. The line under it is their share of the emails delivered.",
    good: "down",
    stat: "Count",
    per: "per reader",
    formula: { num: "Emails whose reader unsubscribed through this email's link" },
    caveat: `Matched to the reader by address, whenever it happened, by the campaign the link carried. ${CAVEAT}`,
    tables: [
      T_UF,
      T_SUB,
      T_MSG,
      PROD(
        "email_suppression",
        "email, reason ('unsubscribed'), source_campaign ('unlock_feedback')",
        "Any time: matched to the reader's address, which is never shown."
      ),
      PROD(
        "app_user",
        "id, email",
        "The reader's address, to find their unsubscribe; never shown."
      ),
    ],
    query: {
      lang: "SQL",
      text: `${EMAILS},
  unsub as (
    select lower(btrim(es.email)) as addr from email_suppression es
     where es.reason = 'unsubscribed' and es.source_campaign = 'unlock_feedback'
     group by 1)
select count(*) filter (where exists (
         select 1 from app_user u join unsub us on us.addr = lower(btrim(u.email))
          where u.id = c.user_id)) as unsubscribed,
       count(*) filter (where c.delivered) as delivered
  from counted c;`,
    },
    related: ["unlock.delivered"],
  },
};
