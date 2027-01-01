/**
 * Reports › User opt-ins (Marcus's board, 8 Dec 2026), read as the page reads it
 * (features/admin/server/ap/opt-ins.ts): the finished surveys of the range, and of them those that
 * let us reach them again, per channel. Each query was run read-only on production and gave the
 * page's figures for the last 30 days.
 */
import { addDays } from "@features/admin/server/ap/days";
import { SURVEY_2_TEST_START } from "@shared/experiments/questionOrderArm";
import { reportingDay } from "@shared/time/reporting-day";

import type { FieldRegistry, FieldTable } from "./types";

/** The day Survey 2.0 went live (28 Nov 2026, 18:01 Berlin) and the call's first whole day. */
const S2_DAY = reportingDay(new Date(SURVEY_2_TEST_START));
const CALL_FROM = addDays(S2_DAY, 1);
/**
 * The email opt-in's first whole day and the call's last (opt-ins.ts EMAIL_OPT_IN_FROM and
 * CALL_OPT_IN_TO; ap-opt-ins.test.ts holds them equal).
 */
const EMAIL_FROM = "2026-05-22";
const CALL_TO = "2026-12-18";
/** A day Survey 2.0 asked for a call on. */
const CALL_ASKED = `f.day between date '${CALL_FROM}' and date '${CALL_TO}'`;

/**
 * The range's finished surveys by Berlin day, as the page counts them: the team's accounts and our
 * own test probes left out.
 */
const FINISHED = `with finished as (
  select s.id, s.marketing_opt_in, (s.created_date_time at time zone 'Europe/Berlin')::date as day
    from survey_submission s
   where s.status = 'completed'
     and s.created_date_time >= (:from::timestamp at time zone 'Europe/Berlin')
     and s.created_date_time < ((:to + 1)::timestamp at time zone 'Europe/Berlin')
     and not exists (select 1 from ap_team_user t where t.id = s.user_id)
     and not coalesce(pg_input_is_valid(s.utm_tracker, 'jsonb')
           and jsonb_typeof(s.utm_tracker::jsonb) = 'object'
           and (lower(btrim(s.utm_tracker::jsonb->>'utm_medium')) = 'probe'
                or lower(btrim(s.utm_tracker::jsonb->>'utm_source')) in
                   ('prod-verification', 'prod-e2e-check', 'staging-e2e-check', 'verify')), false))`;

/** Survey 2.0's expert question (17004) of those surveys: its option only, never the number. */
const EXPERT = `,
  expert as (
    select a.survey_submission_id as id, o.option_text
      from survey_submission_answer a
      join survey_question q on q.id = a.survey_question_id and q.frontend_qid = '17004'
      left join answer_option o on o.id = a.answer_option_id
     where a.survey_submission_id in (select id from finished))`;

/** A Yes, as the page reads one: the option starts with the word "Yes". */
const SAID_YES = "e.option_text ~* '^\\s*yes\\M'";

const T_SUB: FieldTable = {
  source: "production",
  table: "survey_submission",
  columns: "id, status, created_date_time, marketing_opt_in, user_id, utm_tracker",
  filters:
    "Period: by the Berlin day each survey was finished (created_date_time). The funnel, source, device, tier and new or returning filters narrow it as they narrow every page's finishers.",
  watch:
    "One row per finished survey: a person who finished twice counts twice. The team's accounts (ap_team_user) and our own test probes (utm_tracker) are left out.",
};
const T_ANSWERS: FieldTable = {
  source: "production",
  table: "survey_submission_answer",
  columns: "survey_submission_id, survey_question_id, answer_option_id",
  filters: `The expert question's answers (17004) of the range's finished surveys from ${CALL_FROM}.`,
  watch:
    "Only the option is read. The phone number a Yes leaves is its answer_text, which the page never reads.",
};
const T_QUESTION: FieldTable = {
  source: "production",
  table: "survey_question",
  columns: "id, frontend_qid",
  filters: "The expert question only (17004).",
};
const T_OPTION: FieldTable = {
  source: "production",
  table: "answer_option",
  columns: "id, option_text",
  filters: "Its words: a Yes starts with “Yes”.",
};

const LEFT_OUT =
  "The team's accounts and our own test probes are left out, as on every AP page. The filters narrow it as they narrow every page's finishers; the query reads all traffic.";

export const fields: FieldRegistry = {
  "optins.email": {
    label: "Email",
    what: "The share of finished surveys that said yes to our emails, the survey's last question (16015). The line under it counts them.",
    good: "up",
    stat: "Share",
    per: "per finished survey",
    formula: {
      num: "Finished surveys that said yes to emails (marketing_opt_in)",
      den: `Finished surveys from ${EMAIL_FROM}, the first whole day the survey asked`,
      mult: "× 100",
    },
    caveat: `First asked at 23:14 Berlin on 21 May 2026, so it counts from 22 May 2026: earlier finished surveys are left out of the rate. Survey 2.0 asks it too, as a switch under the email on its last page, and each version of the test of its last questions as a question of its own. A yes given in the miss-out sheet counts. ${LEFT_OUT}`,
    tables: [T_SUB],
    query: {
      lang: "SQL",
      text: `${FINISHED}
select count(*) filter (where marketing_opt_in) as opted_in,
       count(*) as finished,
       round(100.0 * count(*) filter (where marketing_opt_in) / nullif(count(*), 0), 1) as opt_in_pct
  from finished
 where day >= date '${EMAIL_FROM}';`,
    },
    related: ["optins.call", "optins.over-time"],
  },
  "optins.call": {
    label: "Call",
    what: "The share of finished surveys that asked for a call: a Yes to Survey 2.0's free expert talk (17004), which came with a phone number. The survey no longer asks it. The lines under it count them, and say how many of the surveys that asked it said yes.",
    good: "up",
    stat: "Share",
    per: "per finished survey",
    formula: {
      num: "Finished surveys whose expert question was answered Yes",
      den: `Finished surveys from ${CALL_FROM} to ${CALL_TO}, the whole days Survey 2.0 asked`,
      mult: "× 100",
    },
    caveat: `Only Survey 2.0 asked it, and Survey 2.0 was half of the new surveys until its test (#14) ended: it went live at 18:01 Berlin on 28 Nov 2026, and the question was retired in December 2026, so it counts from ${CALL_FROM} to ${CALL_TO}: later surveys are left out of the rate, not counted as a No. The line under the card gives the share of the surveys that asked it. The phone number itself is never read here. ${LEFT_OUT}`,
    tables: [T_SUB, T_ANSWERS, T_QUESTION, T_OPTION],
    query: {
      lang: "SQL",
      text: `${FINISHED}${EXPERT}
select count(*) filter (where ${SAID_YES}) as said_yes,
       count(e.id) as asked,
       count(*) as finished,
       round(100.0 * count(*) filter (where ${SAID_YES}) / nullif(count(*), 0), 1) as call_opt_in_pct,
       round(100.0 * count(*) filter (where ${SAID_YES}) / nullif(count(e.id), 0), 1) as of_asked_pct
  from finished f
  left join expert e on e.id = f.id
 where ${CALL_ASKED};`,
    },
    related: ["optins.email", "optins.over-time"],
  },
  "optins.whatsapp": {
    label: "WhatsApp",
    what: "The share of finished surveys that agreed to WhatsApp messages. No survey or sign-up asks for it, so there is nothing to count here. Mira's Settings ask the people who want to talk to her on WhatsApp (built 1 Jan 2027, mira_whatsapp): that yes covers her chat only.",
    good: "up",
    stat: "Share",
    per: "per finished survey",
    formula: {
      num: "Finished surveys that agreed to WhatsApp (none is asked yet)",
      den: "Finished surveys",
      mult: "× 100",
    },
    caveat:
      "Once a survey or a sign-up asks for it and the answer is stored, the card and its line can fill in from that day. The query shows there is no such column yet.",
    tables: [
      {
        source: "production",
        table: "information_schema.columns",
        columns: "table_name, column_name",
        filters:
          "Every column of the public tables named like WhatsApp: none so far (Mira's own yes is mira_whatsapp.consent_at).",
      },
    ],
    query: {
      lang: "SQL",
      text: `select table_name, column_name
  from information_schema.columns
 where table_schema = 'public' and column_name ilike '%whatsapp%';`,
    },
    related: ["optins.email", "optins.call"],
  },
  "optins.finished": {
    label: "Finished surveys",
    what: "The surveys finished in each period: the base every channel's share is taken over.",
    stat: "Count",
    per: "per finished survey",
    formula: { num: "Surveys finished in the period (status completed)" },
    caveat: `A channel's share counts only the surveys of the whole days it was asked (email from ${EMAIL_FROM}, a call from ${CALL_FROM} to ${CALL_TO}), so in a period that reaches outside them its base is smaller than this count. ${LEFT_OUT}`,
    tables: [T_SUB],
    query: {
      lang: "SQL",
      text: `${FINISHED}
select date_trunc(:grain, day)::date as period, count(*) as finished
  from finished
 group by 1
 order by 1;`,
    },
    related: ["optins.over-time"],
  },
  "optins.over-time": {
    label: "Opt-in rate per survey submission",
    what: "Each day, week or month of the range: the share of its finished surveys that gave each opt-in. The table under the chart has the same figures, with the counts.",
    good: "up",
    stat: "Share",
    per: "per finished survey",
    formula: {
      num: "Finished surveys of the period that said yes, per channel",
      den: "The period's finished surveys on the whole days that channel was asked",
      mult: "× 100",
    },
    caveat: `Days for up to two weeks, Monday-to-Sunday weeks up to about four months, months beyond; a week or a month cut short by the range is drawn too, and its read-out says so. Email counts from ${EMAIL_FROM} and a call from ${CALL_FROM} to ${CALL_TO}: a period that reaches outside those days counts only the days inside them, and one with none of them has no line. ${LEFT_OUT}`,
    tables: [T_SUB, T_ANSWERS, T_QUESTION, T_OPTION],
    query: {
      lang: "SQL",
      text: `${FINISHED}${EXPERT}
select date_trunc(:grain, f.day)::date as period,
       count(*) as finished,
       count(*) filter (where f.day >= date '${EMAIL_FROM}' and f.marketing_opt_in) as email_yes,
       count(*) filter (where f.day >= date '${EMAIL_FROM}') as email_of,
       count(*) filter (where ${CALL_ASKED} and ${SAID_YES}) as call_yes,
       count(*) filter (where ${CALL_ASKED}) as call_of
  from finished f
  left join expert e on e.id = f.id
 group by 1
 order by 1;`,
    },
    related: ["optins.email", "optins.call", "optins.finished"],
  },
};
