/**
 * The Payment page's fields (ApPayment.tsx): what each figure means, how it is counted and the
 * query behind it. Every query was run read-only for 21 Sep – 20 Oct 2026 against the page's own
 * figure for Last 30 days (and the per-person counts for Last 12 months too): see the report of
 * 21 Oct 2026. `:from` and `:to` are the range's first and last Berlin days.
 */
import { GATE_PICKER_COUNT_FROM_AT, GATE_PICKER_START_AT } from "@shared/experiments/gatePriceArm";
import { reportingDateTime } from "@shared/time/reporting-day";

import type { FieldDef, FieldRegistry, FieldTable } from "./types";

// ---- the queries' shared parts

/** The team's own surveys and payments (ap_team_user: @loveiq.org or the team's test code) are never counted. */
const NOT_STAFF = "not exists (select 1 from ap_team_user t where t.id = s.user_id)";
/**
 * A disputed payment (a chargeback) is a sale until the dispute is lost, then a refund in full, as
 * ap_facts reads it from 13 Dec 2026: 'disputed' stays on an open dispute and a lost one alike, and
 * the webhook keeps the closing event with its outcome.
 */
const LOST =
  "exists (select 1 from payment_webhook_event w where w.payment_id = p.id and w.event_type = 'charge.dispute.closed' and coalesce(w.event_data->>'status', '') <> 'won')";
const SOLD = `(p.status = 'succeeded' or (p.status = 'disputed' and not ${LOST}))`;
const REAL_SALE = `${SOLD} and not coalesce(p.is_test, false) and p.amount > 0`;
const FULL_PLAN = "p.metadata->>'plan' in ('full_report', 'all_reports', 'core')";
/** The Initial plan: the Core Archetype before the full report (the pre-unlock). */
const PRE_PLAN = "p.metadata->>'plan' = 'initial'";
/** A payment's day: when it was paid (a pay-to-start purchase's row is written when its survey claims it). */
const PAID_DAY =
  "(coalesce(p.payment_date_time, p.created_date_time) at time zone 'Europe/Berlin')::date";
const FINISH_DAY = "(s.created_date_time at time zone 'Europe/Berlin')::date";
const SALES_JOIN = `from payment p
  join personal_report pr on pr.id = p.personal_report_id
  join survey_submission s on s.id = pr.survey_submission_id`;
/**
 * The body confidence guide's sales (from 11 Dec 2026): its own table, as its buyers take no
 * survey. Paid, not a staff address's test, over €0, on the Berlin day of the payment.
 */
const GUIDE_SALES = `select g.amount_cents / 100.0 as amount,
         (g.paid_at at time zone 'Europe/Berlin')::date as day
    from guide_purchase g
   where g.status = 'paid' and not g.is_test and g.amount_cents > 0
     and g.stripe_session_id is not null`;
/** A person: their account, or the survey alone when it has none. */
const PERSON = "coalesce('u' || s.user_id, 's' || s.id)";

const SALES_Q = `-- The range's sales by payment day: real ones (succeeded, not a test, over €0), the body
-- confidence guide's among them (from 11 Dec 2026), and the free unlocks beside them: E07's gift,
-- a €0 chosen on the Choose your price page, and any other.
with report as (
  select p.amount, p.metadata->>'plan' as plan, p.metadata->>'priceOption' as pick
    ${SALES_JOIN}
   where ${SOLD} and not coalesce(p.is_test, false)
     and ${PAID_DAY} between :from and :to
     and ${NOT_STAFF}
), sales as (
  select amount, plan from report where amount > 0
  union all
  select amount, null from (${GUIDE_SALES}) g where day between :from and :to
)
select (select count(*) from sales) as paid_sales,
       (select count(*) from sales where plan in ('full_report', 'all_reports', 'core')) as full_unlocks,
       (select round(sum(amount), 2) from sales) as revenue,
       (select round(sum(amount) / nullif(count(*), 0), 2) from sales) as avg_order_value,
       (select count(*) from report where coalesce(amount, 0) <= 0 and plan = 'initial'
           and pick is distinct from 'free') as e07_gifts,
       (select count(*) from report where coalesce(amount, 0) <= 0 and plan = 'initial'
           and pick = 'free') as chose_0,
       (select count(*) from report where coalesce(amount, 0) <= 0
           and plan is distinct from 'initial') as other_free_unlocks;`;

const PRE_Q = `-- The range's pre-unlock sales (the Initial plan: the Core Archetype, at EUR 1.99 or a price the
-- reader chose) by payment day: real ones (succeeded, not a test, over EUR 0). E07's EUR 0 gift and
-- a EUR 0 choice are no sale. Blank for a range ending before 23 Oct 2026, its first whole day on sale.
select case when :to >= date '2026-10-23' then count(*) end as pre_unlock_sales,
       case when :to >= date '2026-10-23' then coalesce(round(sum(p.amount), 2), 0) end as revenue,
       round(sum(p.amount) / nullif(count(*), 0), 2) as average_price
  ${SALES_JOIN}
 where ${REAL_SALE} and ${PRE_PLAN}
   and ${PAID_DAY} between :from and :to
   and ${NOT_STAFF};`;

const PRE_CVR_Q = `-- The range's finished surveys (each one) and whether their Core Archetype was pre-unlocked
-- (paid, over EUR 0), so far. Blank before 23 Oct 2026, its first whole day on sale.
with f as (
  select s.id,
         exists (select 1 from personal_report pr join payment p on p.personal_report_id = pr.id
                  where pr.survey_submission_id = s.id and ${REAL_SALE} and ${PRE_PLAN}) as pre_unlock
    from survey_submission s
   where s.status = 'completed'
     and ${FINISH_DAY} between :from and :to
     and ${NOT_STAFF}
)
select count(*) filter (where pre_unlock) as pre_unlocked,
       count(*) as submissions,
       -- Blank for a range starting before 23 Oct 2026: nobody could pre-unlock its first days.
       case when :from >= date '2026-10-23'
            then round(100.0 * count(*) filter (where pre_unlock) / nullif(count(*), 0), 2) end as pre_unlock_cvr_pct
  from f;`;

const FULL_CVR_Q = `-- The range's finished surveys (each one) and whether their report got a full unlock, so far.
with f as (
  select s.id,
         exists (select 1 from personal_report pr join payment p on p.personal_report_id = pr.id
                  where pr.survey_submission_id = s.id and ${REAL_SALE} and ${FULL_PLAN}) as full_unlock
    from survey_submission s
   where s.status = 'completed'
     and ${FINISH_DAY} between :from and :to
     and ${NOT_STAFF}
)
select count(*) filter (where full_unlock) as full_unlocked,
       count(*) as submissions,
       round(100.0 * count(*) filter (where full_unlock) / nullif(count(*), 0), 2) as full_unlock_cvr_pct
  from f;`;

const PAY_CVR_Q = `-- The range's finishers as people (each once; a survey without an account counts alone), and
-- whether any of their surveys' reports was paid for, so far.
with f as (
  select ${PERSON} as person,
         exists (select 1 from personal_report pr join payment p on p.personal_report_id = pr.id
                  where pr.survey_submission_id = s.id and ${REAL_SALE}) as paid
    from survey_submission s
   where s.status = 'completed'
     and ${FINISH_DAY} between :from and :to
     and ${NOT_STAFF}
)
select count(distinct person) filter (where paid) as paying_people,
       count(distinct person) as finishers,
       round(100.0 * count(distinct person) filter (where paid)
             / nullif(count(distinct person), 0), 2) as payment_cvr_pct
  from f;`;

const CHECKOUT_Q = `-- Paid checkouts (a Stripe payment page for a report over €0), on the day the page was reached:
-- Stripe writes an unpaid one when it expires, 24 hours after it opened. From 1 May 2026. The
-- report's only: pay to start's own purchase (journey pay_to_start; retired 27 Nov 2026) is left out,
-- and the body confidence guide's checkouts are in its own table.
with c as (
  select p.status,
         (p.status = 'succeeded' or p.payment_method_type is not null
           or p.failure_code is not null) as attempted,
         case when p.status = 'canceled' then p.created_date_time - interval '24 hours'
              else p.created_date_time end as opened
    ${SALES_JOIN}
   where not coalesce(p.is_test, false) and p.amount > 0
     and coalesce(p.metadata->>'journey', '') <> 'pay_to_start'
     and ${NOT_STAFF}
)
select count(*) as reached_payment_page,
       count(*) filter (where attempted) as attempted,
       count(*) filter (where status in ('succeeded', 'refunded', 'disputed')) as paid,
       round(100.0 * count(*) filter (where status in ('succeeded', 'refunded', 'disputed'))
             / nullif(count(*), 0), 1) as checkout_success_pct
  from c
 where (opened at time zone 'Europe/Berlin')::date between greatest(:from, date '2026-05-01') and :to;`;

const TYPES_Q = `-- The range's real sales by payment type (payment day), each sale in one row, with those
-- refunded since: a full refund turns a payment to refunded, a part refund keeps it with
-- refund_amount, and a dispute lost reads as refunded in full (an open one is still a sale). A pre-unlock is at a chosen price when the "Choose your price" page sold it
-- (its checkout names the pick: metadata->>'priceOption'), whichever half its survey was in;
-- an upgrade is a full report bought on a report whose pre-unlock was paid before it. Pay to
-- start is retired (27 Nov 2026): its own purchases and everything its readers bought on the
-- report afterwards, upgrades included, share one row. The body confidence guide (from 11 Dec
-- 2026) has its own table: a full refund turns its purchase to refunded.
with sold as (
  select case when p.metadata->>'journey' = 'pay_to_start'
                or exists (select 1 from prepaid_report_access pa
                            where pa.consumed_submission_id = s.id and pa.offer is not null
                              and pa.paid_at is not null and pa.status in ('succeeded', 'refunded'))
                then 'Pay to start (retired)'
              when ${PRE_PLAN} and p.metadata->>'priceOption' is not null
                then 'Pre-unlock · choose your price'
              when ${PRE_PLAN} then 'Pre-unlock · fixed €1.99'
              when ${FULL_PLAN} and exists (
                     select 1 from payment e
                      where e.personal_report_id = p.personal_report_id and e.metadata->>'plan' = 'initial'
                        and e.amount > 0 and e.status in ('succeeded', 'refunded', 'disputed')
                        and not coalesce(e.is_test, false) and coalesce(e.payment_date_time, e.created_date_time) < coalesce(p.payment_date_time, p.created_date_time))
                then 'Full report after a pre-unlock'
              when ${FULL_PLAN} then 'Full report on the report'
              else coalesce(p.metadata->>'plan', 'Plan not recorded') end as payment_type,
         case when p.status = 'disputed' then case when ${LOST} then 'refunded' else 'succeeded' end
              else p.status end as status, p.amount, coalesce(p.refund_amount, 0) as refunded
    ${SALES_JOIN}
   where p.status in ('succeeded', 'refunded', 'disputed') and not coalesce(p.is_test, false) and p.amount > 0
     and ${PAID_DAY} between :from and :to
     and ${NOT_STAFF}
  union all
  select 'Body confidence guide', case when g.status = 'paid' then 'succeeded' else g.status end,
         g.amount_cents / 100.0, case when g.status = 'refunded' then g.amount_cents / 100.0 else 0 end
    from guide_purchase g
   where g.status in ('paid', 'refunded') and not g.is_test and g.amount_cents > 0
     and g.stripe_session_id is not null
     and (g.paid_at at time zone 'Europe/Berlin')::date between :from and :to
)
select payment_type,
       count(*) filter (where status = 'succeeded') as sales,
       round(avg(amount) filter (where status = 'succeeded'), 2) as average_price,
       round(sum(amount) filter (where status = 'succeeded'), 2) as revenue,
       round(100.0 * sum(amount) filter (where status = 'succeeded')
             / sum(sum(amount) filter (where status = 'succeeded')) over (), 1) as share_of_revenue_pct,
       count(*) filter (where status = 'refunded' or refunded > 0) as refunds,
       round(100.0 * count(*) filter (where status = 'refunded' or refunded > 0)
             / count(*), 1) as refund_rate_pct
  from sold
 group by 1
 order by 2 desc;`;

// The finishers behind a payment type's Paywall shown and CVR: the range's free-survey
// finishers by the price test's half, and those whose report showed the EUR 1.99 page.
const TYPES_REACH_Q = `-- The range's free-survey finishers by the price test's half (the survey's stamp), and those
-- whose report showed the EUR 1.99 page (its first view). The pre-unlock rows count finishers
-- submitted after the free survey's EUR 1.99 page went on (27 Oct 2026, 14:38 UTC); a survey
-- claimed by a pay-to-start purchase is left out. The pre-unlock buyers are the base of the
-- full report bought after one.
with fin as (
  select s.id, s.created_date_time,
         case when s.utm_tracker is not null and pg_input_is_valid(s.utm_tracker, 'jsonb')
                   and jsonb_typeof(s.utm_tracker::jsonb) = 'object'
              then s.utm_tracker::jsonb end as j
    from survey_submission s
   where s.status = 'completed'
     and (s.created_date_time at time zone 'Europe/Berlin')::date between :from and :to
     and s.created_date_time >= '2026-10-27 14:38+00'
     and not exists (select 1 from prepaid_report_access pa
                      where pa.consumed_submission_id = s.id and pa.offer is not null
                        and pa.paid_at is not null and pa.status in ('succeeded', 'refunded'))
     and not exists (select 1 from ap_team_user t where t.id = s.user_id)
)
select case when j->>'gate_reveal_arm' in ('choose', 'choose_199', 'choose_399') then 'choose'
            else 'fixed' end as half,
       count(*) as finishers,
       count(*) filter (where r.initial_gate_seen_at is not null) as paywall_shown
  from fin f
  left join personal_report r on r.survey_submission_id = f.id
 group by 1;

-- The body confidence guide's base: its checkouts opened in the range (a Stripe page reached,
-- paid or not; a staff address's paid test left out).
select count(*) as guide_checkouts_opened
  from guide_purchase g
 where not g.is_test and g.stripe_session_id is not null
   and (g.created_at at time zone 'Europe/Berlin')::date between :from and :to;`;

/** The over-time periods: as the page, weeks up to about four months, from 1 May 2026. */
const PERIODS_NOTE = `-- Per period at the page's grain (:grain: a day up to two weeks, a week up to about four months,
-- a month beyond), from 1 May 2026, when paid checkout began.`;

const OT_CHART_Q = `${PERIODS_NOTE} Paid sales by unlock type (payment day) and
-- survey submissions (each finished survey, by its day).
with sales as (
  select date_trunc(:grain, ${PAID_DAY})::date as period,
         count(*) filter (where ${PRE_PLAN}) as pre_unlock_sales,
         count(*) filter (where ${FULL_PLAN}) as full_unlock_sales
    ${SALES_JOIN}
   where ${REAL_SALE}
     and ${PAID_DAY} between greatest(:from, date '2026-05-01') and :to
     and ${NOT_STAFF}
   group by 1
), subs as (
  select date_trunc(:grain, ${FINISH_DAY})::date as period, count(*) as survey_submissions
    from survey_submission s
   where s.status = 'completed'
     and ${FINISH_DAY} between greatest(:from, date '2026-05-01') and :to
     and ${NOT_STAFF}
   group by 1
)
-- Pre-unlocks are counted from 23 Oct 2026, their first whole day on sale: a period ending before it has none to count (blank).
select period,
       case when (period + ('1 ' || :grain)::interval - interval '1 day')::date >= date '2026-10-23' then coalesce(pre_unlock_sales, 0) end as pre_unlock_sales,
       coalesce(full_unlock_sales, 0) as full_unlock_sales,
       coalesce(survey_submissions, 0) as survey_submissions
  from subs full join sales using (period)
 order by 1;`;

const OT_TABLE_Q = `${PERIODS_NOTE} Full-unlock sales and revenue by payment
-- day (the revenue with the body confidence guide's, from 11 Dec 2026), and the same days'
-- finishers as people (each once in a period) with those who paid, so far.
with guide as (
  select date_trunc(:grain, day)::date as period, sum(amount) as guide_revenue
    from (${GUIDE_SALES}) g
   where day between greatest(:from, date '2026-05-01') and :to
   group by 1
), sales as (
  select date_trunc(:grain, ${PAID_DAY})::date as period,
         count(*) filter (where ${PRE_PLAN}) as pre_unlock_sales,
         sum(p.amount) filter (where ${PRE_PLAN}) as pre_unlock_revenue,
         count(*) filter (where ${FULL_PLAN}) as full_unlock_sales,
         sum(p.amount) filter (where ${FULL_PLAN}) as full_unlock_revenue,
         sum(p.amount) as revenue
    ${SALES_JOIN}
   where ${REAL_SALE}
     and ${PAID_DAY} between greatest(:from, date '2026-05-01') and :to
     and ${NOT_STAFF}
   group by 1
), finished as (
  select date_trunc(:grain, ${FINISH_DAY})::date as period, ${PERSON} as person,
         exists (select 1 from personal_report pr join payment p on p.personal_report_id = pr.id
                  where pr.survey_submission_id = s.id and ${REAL_SALE}) as paid
    from survey_submission s
   where s.status = 'completed'
     and ${FINISH_DAY} between greatest(:from, date '2026-05-01') and :to
     and ${NOT_STAFF}
), people as (
  select period, count(distinct person) as finishers,
         count(distinct person) filter (where paid) as paying_people
    from finished
   group by 1
)
-- Pre-unlocks are counted from 23 Oct 2026, their first whole day on sale: a period ending before it has none to count (blank).
select period,
       case when (period + ('1 ' || :grain)::interval - interval '1 day')::date >= date '2026-10-23' then coalesce(pre_unlock_sales, 0) end as pre_unlock_sales,
       case when (period + ('1 ' || :grain)::interval - interval '1 day')::date >= date '2026-10-23' then round(pre_unlock_revenue / nullif(pre_unlock_sales, 0), 2) end as pre_unlock_avg,
       coalesce(full_unlock_sales, 0) as full_unlock_sales,
       round(full_unlock_revenue / nullif(full_unlock_sales, 0), 2) as full_unlock_avg,
       round(coalesce(revenue, 0) + coalesce(guide_revenue, 0), 2) as revenue,
       coalesce(finishers, 0) as finishers,
       coalesce(paying_people, 0) as paying_people,
       round(100.0 * paying_people / nullif(finishers, 0), 2) as payment_cvr_pct
  from people full join sales using (period) full join guide using (period)
 order by 1;`;

const METHODS_Q = `-- The range's real sales by how they were paid: Stripe Link, the card's brand, or another way
-- (Klarna, Amazon Pay). The body confidence guide's purchases don't record theirs: Not recorded.
with m as (
  select case when p.payment_method_type = 'card' then coalesce(p.card_brand, 'card')
              else p.payment_method_type end as method,
         p.amount
    ${SALES_JOIN}
   where ${REAL_SALE}
     and ${PAID_DAY} between :from and :to
     and ${NOT_STAFF}
  union all
  select null, amount from (${GUIDE_SALES}) g where day between :from and :to
)
select coalesce(method, 'not recorded') as method,
       count(*) as sales,
       round(100.0 * count(*) / sum(count(*)) over (), 0) as share_pct,
       round(sum(amount), 0) as revenue,
       round(sum(amount) / count(*), 2) as aov
  from m
 group by 1
 order by 2 desc, sum(amount) desc;`;

const SEG_Q = `-- Who pays by one segment: the range's finishers as people, each once in a row, and what their
-- surveys' reports sold, so far. Gender here, 'device' in pick for Device / OS; age,
-- relationship and country swap the answer for the survey's own (15003, 15004, 15001).
with pick as (select 'gender'::text as dim),  -- or 'device'
-- Quotes a reminder job made (no browser, so the pricing code wrote "Desktop") or Google's ad
-- crawler made (it opens report links as a computer): not the reader's.
cron_quote as (
  select q.id from report_price_quote q join survey_submission s on s.id = q.survey_submission_id
   where q.device_type = 'Desktop' and q.created_date_time > s.created_date_time + interval '1 hour'
     and q.paywall_reached_at is null and q.checkout_started_at is null
     and not exists (select 1 from report_price_quote o
                      where o.survey_submission_id = q.survey_submission_id and o.id <> q.id
                        and o.created_date_time between q.created_date_time - interval '5 minutes'
                                                    and q.created_date_time + interval '5 minutes')
  union
  -- The crawler's: made by the request that records its report session.
  select q.id from report_price_quote q
    join report_session rs on rs.personal_report_id = q.personal_report_id
   where coalesce(rs.user_agent, '') ~* '(adsbot|headless|bot[/;) ]|crawler|spider|^curl/|^wget/|python-requests|go-http-client|okhttp|node-fetch|axios/)'
     and q.created_date_time between rs.started_at - interval '1 minute' and rs.started_at + interval '1 minute'
), f as (
  select ${PERSON} as person,
         case when (select dim from pick) = 'device' then
                -- A tablet if a survey step said so (ranges from 17 Oct 2026), else the device of
                -- the reader's own latest price quote, else of the survey's last step.
                case when :from >= date '2026-10-17'
                          and exists (select 1 from survey_behavior_event t
                                       where t.session_id = s.session_id and t.is_tablet) then 'Tablet'
                     else coalesce((select q.device_type from report_price_quote q
                                     where q.survey_submission_id = s.id and q.device_type is not null
                                       and q.id not in (select id from cron_quote)
                                     order by q.created_date_time desc limit 1),
                                   (select e.device_type from survey_behavior_event e
                                     where e.session_id = s.session_id and e.device_type is not null
                                     order by e.created_at desc limit 1),
                                   'Not recorded') end
              else coalesce(own.answer, up.gender) end as answer,
         coalesce(pay.sales, 0) as sales, coalesce(pay.revenue, 0) as revenue,
         coalesce(pay.full_sales, 0) as full_sales, coalesce(pay.full_revenue, 0) as full_revenue,
         coalesce(pay.pre_sales, 0) as pre_sales, coalesce(pay.pre_revenue, 0) as pre_revenue
    from survey_submission s
    left join app_user au on au.id = s.user_id
    left join user_profile up on up.id = au.user_profile_id
    left join lateral (
      select max(ao.option_text) as answer
        from survey_submission_answer a
        join survey_question sq on sq.id = a.survey_question_id and sq.frontend_qid = '15010'
        join answer_option ao on ao.id = a.answer_option_id
       where a.survey_submission_id = s.id) own on true
    left join lateral (
      select count(*) as sales, sum(p.amount) as revenue,
             count(*) filter (where ${FULL_PLAN}) as full_sales,
             coalesce(sum(p.amount) filter (where ${FULL_PLAN}), 0) as full_revenue,
             count(*) filter (where ${PRE_PLAN}) as pre_sales,
             coalesce(sum(p.amount) filter (where ${PRE_PLAN}), 0) as pre_revenue
        from personal_report pr join payment p on p.personal_report_id = pr.id
       where pr.survey_submission_id = s.id and ${REAL_SALE}) pay on true
   where s.status = 'completed'
     and ${FINISH_DAY} between :from and :to
     and ${NOT_STAFF}
), g as (
  select case when answer is null then 'Not stated'
              when answer ~* '^non-?binary$' then 'Non-binary'
              when answer ~* 'rather not' then 'Rather not label'
              else answer end as segment, *
    from f
)
select segment,
       count(distinct person) as finishers,
       round(100.0 * sum(sales) / nullif(sum(sum(sales)) over (), 0), 0) as share_of_sales_pct,
       -- Blank for a range starting before 23 Oct 2026, the EUR 1.99 Core Archetype's first whole day on sale.
       case when :from >= date '2026-10-23'
            then round(100.0 * count(distinct person) filter (where pre_sales > 0)
                       / count(distinct person), 2) end as pre_cvr_pct,
       round(sum(pre_revenue) / nullif(sum(pre_sales), 0), 2) as pre_avg,
       round(100.0 * count(distinct person) filter (where full_sales > 0)
             / count(distinct person), 2) as full_cvr_pct,
       round(sum(full_revenue) / nullif(sum(full_sales), 0), 2) as full_avg,
       round(sum(revenue), 0) as revenue,
       round(sum(revenue) / count(distinct person), 2) as revenue_per_finisher
  from g
 group by 1
 order by 2 desc;`;

const GATE_TEST_Q = `-- #11, Mark's new EUR 1.99 page as a 50/50, from its switch-on (17 Nov 2026, 09:01:50 UTC) to its
-- end without a call (26 Nov 2026, 19:23 UTC; every later finisher carries a price test's stamp):
-- the range's free finishers in each half, who reached the EUR 1.99 page (their report's
-- initial_gate_seen_at), who paid it (a real initial payment), and who bought a full unlock, so
-- far. A finisher's half is the one stamped on their survey (utm_tracker's gate_reveal_arm),
-- else the one their session id gives (assignGateRevealArm's hash, below), else the EUR 1.99 page.
with recursive b as (
  select greatest(timestamptz '2026-11-17 09:01:50+00',
                  (date :from)::timestamp at time zone 'Europe/Berlin') as since,
         ((date :to) + 1)::timestamp at time zone 'Europe/Berlin' as until
), fin as (
  select s.id, s.session_id,
         case when s.utm_tracker is not null and pg_input_is_valid(s.utm_tracker, 'jsonb')
                   and jsonb_typeof(s.utm_tracker::jsonb) = 'object'
              then s.utm_tracker::jsonb end as j
    from survey_submission s, b
   where s.status = 'completed'
     and s.created_date_time >= b.since and s.created_date_time < b.until
     and ${NOT_STAFF}
     -- Bought before the survey (pay to start): never meets a EUR 1.99 page.
     and not exists (select 1 from prepaid_report_access pa
                      where pa.consumed_submission_id = s.id and pa.offer is not null
                        and pa.paid_at is not null and pa.status in ('succeeded', 'refunded'))
), free as (
  select * from fin
   where coalesce(j->>'journey', '') <> 'pay_to_start'
     -- Our own probes and checks, which tag themselves.
     and lower(btrim(coalesce(j->>'utm_medium', ''))) <> 'probe'
     and lower(btrim(coalesce(j->>'utm_source', ''))) not in
         ('prod-verification', 'prod-e2e-check', 'staging-e2e-check', 'verify')
     -- The price tests that replaced it (from 26 Nov 2026) stamp their own halves under the same
     -- key: those finishers are in neither of #11's.
     and coalesce(j->>'gate_reveal_arm', '') not in ('fixed', 'choose', 'choose_199', 'choose_399')
), fnv as (
  -- An unstamped finisher's half: FNV-1a (32-bit) over 'gate_reveal_2026_11:' || session_id ...
  select id, 'gate_reveal_2026_11:' || session_id::text as seed, 0 as i, 2166136261::bigint as h
    from free
   where coalesce(j->>'gate_reveal_arm', '') not in ('control', 'reveal')
     and session_id is not null
  union all
  select id, seed, i + 1, ((h # ascii(substr(seed, i + 1, 1))) * 16777619) % 4294967296
    from fnv where i < length(seed)
), last as (
  select distinct on (id) id, h from fnv order by id, i desc
), hashed as (
  -- ... then murmur3's fmix32: an even hash is the EUR 1.99 page (the control).
  select id, case when x5 % 2 = 0 then 'control' else 'reveal' end as arm
    from last
    cross join lateral (select h # (h >> 16) as x1) m1
    cross join lateral (select ((x1::numeric * 2246822507) % 4294967296)::bigint as x2) m2
    cross join lateral (select x2 # (x2 >> 13) as x3) m3
    cross join lateral (select ((x3::numeric * 3266489909) % 4294967296)::bigint as x4) m4
    cross join lateral (select x4 # (x4 >> 16) as x5) m5
), halves as (
  select free.id,
         coalesce(case when free.j->>'gate_reveal_arm' in ('control', 'reveal')
                       then free.j->>'gate_reveal_arm' end, hashed.arm, 'control') as arm,
         exists (select 1 from personal_report pr where pr.survey_submission_id = free.id
                   and pr.initial_gate_seen_at is not null) as reached,
         exists (select 1 from personal_report pr join payment p on p.personal_report_id = pr.id
                  where pr.survey_submission_id = free.id and ${REAL_SALE} and ${PRE_PLAN}) as paid,
         exists (select 1 from personal_report pr join payment p on p.personal_report_id = pr.id
                  where pr.survey_submission_id = free.id and ${REAL_SALE} and ${FULL_PLAN}) as full_unlock
    from free left join hashed on hashed.id = free.id
)
select arm, count(*) as free_finishers,
       count(*) filter (where reached) as reached_page,
       count(*) filter (where paid) as paid_199,
       round(100.0 * count(*) filter (where paid) / nullif(count(*), 0), 1) as paid_per_finisher_pct,
       count(*) filter (where paid and reached) as paid_of_reached,
       round(100.0 * count(*) filter (where paid and reached)
             / nullif(count(*) filter (where reached), 0), 1) as paid_per_reacher_pct,
       count(*) filter (where full_unlock) as full_report
  from halves
 group by arm
 order by arm;`;

const sqlList = (xs: readonly string[]) => xs.map((x) => `'${x}'`).join(", ");

/**
 * A pre-unlock price test's query: the range's free finishers in each half (by the stamp on
 * their survey), who reached the page, who paid for the pre-unlock and what, who took it for
 * EUR 0, and who bought a full unlock, so far; then each choosing half's sales per pick. With an
 * end, nothing paid or claimed from then on counts.
 */
function priceTestQ(o: {
  head: string;
  arms: readonly string[];
  choosers: readonly string[];
  end: string | null;
  /** Its count's restart: only the finishers from then on, to the minute; null for none. */
  start: string | null;
}): string {
  // Paid or claimed while the test ran: its own line, under the lines it follows.
  const inTest = (indent: string) =>
    o.end
      ? `
${indent}and coalesce(p.payment_date_time, p.created_date_time) < '${o.end}'`
      : "";
  const picks =
    o.choosers.length === o.arms.length
      ? "where amount is not null"
      : o.choosers.length === 1
        ? `where arm = ${sqlList(o.choosers)} and amount is not null`
        : `where arm in (${sqlList(o.choosers)}) and amount is not null`;
  return `${o.head}
with b as (
  select (date :from)::timestamp at time zone 'Europe/Berlin' as since,
         ((date :to) + 1)::timestamp at time zone 'Europe/Berlin' as until
), fin as (
  select s.id,
         case when s.utm_tracker is not null and pg_input_is_valid(s.utm_tracker, 'jsonb')
                   and jsonb_typeof(s.utm_tracker::jsonb) = 'object'
              then s.utm_tracker::jsonb end as j
    from survey_submission s, b
   where s.status = 'completed'
     and s.created_date_time >= b.since and s.created_date_time < b.until${
       o.start
         ? `
     -- From its restart: a reader who finished before it met the earlier pages.
     and s.created_date_time >= '${o.start}'`
         : ""
     }
     and ${NOT_STAFF}
     -- Bought before the survey (pay to start): never meets a pre-unlock page.
     and not exists (select 1 from prepaid_report_access pa
                      where pa.consumed_submission_id = s.id and pa.offer is not null
                        and pa.paid_at is not null and pa.status in ('succeeded', 'refunded'))
), half as (
  select id, j->>'gate_reveal_arm' as arm from fin
   where j->>'gate_reveal_arm' in (${sqlList(o.arms)})
     and coalesce(j->>'journey', '') <> 'pay_to_start'
     -- Our own probes and checks, which tag themselves.
     and lower(btrim(coalesce(j->>'utm_medium', ''))) <> 'probe'
     and lower(btrim(coalesce(j->>'utm_source', ''))) not in
         ('prod-verification', 'prod-e2e-check', 'staging-e2e-check', 'verify')
), per as (
  select h.id, h.arm,
         exists (select 1 from personal_report pr where pr.survey_submission_id = h.id
                   and pr.initial_gate_seen_at is not null) as reached,
         paid.amount, paid.pick,
         exists (select 1 from personal_report pr join payment p on p.personal_report_id = pr.id
                  where pr.survey_submission_id = h.id and p.status = 'succeeded'
                    and not coalesce(p.is_test, false) and ${PRE_PLAN}
                    and p.metadata->>'priceOption' = 'free'${inTest("                    ")}) as took_free,
         exists (select 1 from personal_report pr join payment p on p.personal_report_id = pr.id
                  where pr.survey_submission_id = h.id and ${REAL_SALE} and ${FULL_PLAN}) as full_unlock
    from half h
    left join lateral (
      -- The first paid pre-unlock, and the pick it was paid with ('no_pick': the €1.99 page's).
      select p.amount, coalesce(p.metadata->>'priceOption', 'no_pick') as pick
        from personal_report pr join payment p on p.personal_report_id = pr.id
       where pr.survey_submission_id = h.id and ${REAL_SALE} and ${PRE_PLAN}${inTest("         ")}
       order by coalesce(p.payment_date_time, p.created_date_time)
       limit 1
    ) paid on true
)
select arm, 'all' as pick,
       count(*) as free_finishers,
       count(*) filter (where reached) as reached_paywall,
       count(amount) as paid,
       round(100.0 * count(amount) / nullif(count(*), 0), 1) as pay_rate_pct,
       round(avg(amount), 2) as avg_price_paid,
       round(coalesce(sum(amount), 0) / nullif(count(*), 0), 2) as revenue_per_finisher,
       round(coalesce(sum(amount), 0), 2) as revenue,
       count(*) filter (where took_free) as took_it_for_0,
       count(*) filter (where full_unlock) as full_report
  from per
 group by arm
union all
select arm, pick, null, null, count(*), null, round(avg(amount), 2), null,
       round(sum(amount), 2), null, null
  from per
 ${picks}
 group by arm, pick
 order by 1, 2;`;
}

const GATE_PRICE_Q = priceTestQ({
  head: `-- The pre-unlock price test (#13, 26 Nov 2026 to 9 Dec 2026): EUR 1.99 against "Choose your price", one
-- half each, by the stamp the survey's server wrote while the test ran (utm_tracker's gate_reveal_arm:
-- 'fixed' or 'choose'). The range's free finishers in each half, who reached the page, who paid
-- for the pre-unlock and what, who took it for EUR 0, and who bought a full unlock, so far; then
-- the choosing half's sales per pick (metadata.priceOption; one without a pick, paid on the EUR 1.99
-- page, is 'no_pick').
-- It ended when the Choose your price test (#1015) began: what was paid or taken for EUR 0 from
-- then on is left out, as both halves met a picker.`,
  arms: ["fixed", "choose"],
  choosers: ["choose"],
  end: GATE_PICKER_START_AT,
  start: null,
});

const GATE_PICKER_Q = priceTestQ({
  head: `-- The Choose your price test (#1015, from its release on 9 Dec 2026; Marcus, 7 Dec 2026): today's picker (EUR 1.99 if
-- money is tight) against Marcus's (EUR 6.99 first, EUR 3.99 if the money is tight), one half
-- each, by the stamp the survey's server writes while the switch is on (utm_tracker's
-- gate_reveal_arm: 'choose_199' or 'choose_399'). The range's free finishers in each half, who
-- reached the page, who paid for the pre-unlock and what, who took it for EUR 0, and who bought a
-- full unlock, so far; then each half's sales per pick (metadata.priceOption; one without a pick,
-- paid on the EUR 1.99 page while the switch was off, is 'no_pick').
-- It counts from the release of Marcus's 9 Dec 2026 changes (the EUR 0 card on the exit page, the
-- own amount as a price tile, the EUR 3.99 version's own headline), which reached both halves'
-- pages: only the readers who finished from then on.`,
  arms: ["choose_199", "choose_399"],
  choosers: ["choose_199", "choose_399"],
  end: null,
  start: GATE_PICKER_COUNT_FROM_AT,
});

// ---- the tables, as the Data sources catalog lists them

const PAYMENT: FieldTable = {
  source: "production",
  table: "payment",
  columns:
    "amount, status, is_test, metadata (plan, journey), payment_date_time, created_date_time",
  filters:
    "Period: the Berlin day it was paid (payment_date_time, else the row's created_date_time: a pay-to-start purchase's row is written when its survey claims it). Source, device, tier, new or returning: the buyer's survey and price quote.",
  watch:
    "A sale is status succeeded, not is_test, over €0. A full refund turns it to refunded; a part refund keeps succeeded with refund_amount. A disputed one (a chargeback) stays a sale until the dispute is lost (payment_webhook_event: charge.dispute.closed, not won), then counts as refunded in full.",
};
const COHORT_PAYMENT: FieldTable = {
  ...PAYMENT,
  filters:
    "None of its own: a finisher's sales on their report, whenever they came (so far). The filters narrow the finishers.",
};
const CHECKOUTS: FieldTable = {
  source: "production",
  table: "payment",
  columns:
    "status, amount, is_test, created_date_time, payment_method_type, failure_code, metadata.journey",
  filters:
    "Period: the day the payment page was reached (an unpaid one is written 24 hours later). Source, device, tier, new or returning: the reader's survey and price quote.",
  watch:
    "Every Stripe checkout over €0 for a report is a row: canceled (left unpaid), failed or succeeded. Pay to start's own purchase (metadata.journey pay_to_start, retired 27 Nov 2026) was written only once paid and claimed, never unpaid, so its checkouts are left out. The body confidence guide's checkouts are in its own table, on its row under Payment types.",
};
const SUBMISSION: FieldTable = {
  source: "production",
  table: "survey_submission",
  columns: "id, user_id, status, created_date_time, utm_tracker, posthog_session_id",
  filters:
    "Period: the day the survey was finished. Source: utm_tracker. New or returning: posthog_session_id, through PostHog.",
  watch: "status completed is a finished survey; user_id tells people apart.",
};
const REPORT: FieldTable = {
  source: "production",
  table: "personal_report",
  columns: "id, survey_submission_id",
  filters: "None of its own: it joins a payment to its survey.",
};
const QUOTE: FieldTable = {
  source: "production",
  table: "report_price_quote",
  columns: "device_type, country_tier, created_date_time",
  filters:
    "Device: device_type of the reader's own quotes (not a reminder job's, nor, from 13 Dec 2026, one Google's ad crawler made: a report session of its user_agent within a minute of the quote), else the survey steps'. Tier: country_tier.",
};
const STAFF: FieldTable = {
  source: "production",
  table: "ap_team_user",
  columns: "id",
  filters:
    "None: it only leaves the team's own accounts out (an @loveiq.org address, or one that used the team's test code).",
};

const GUIDE: FieldTable = {
  source: "production",
  table: "guide_purchase",
  columns: "status, amount_cents, is_test, paid_at, created_at, stripe_session_id",
  filters:
    "Period: the Berlin day it was paid (a checkout: the day it was opened). Its buyers take no survey, so the Free survey funnel and the source, device, tier and visitor filters leave it out.",
  watch:
    "The body confidence guide, on sale from 11 Dec 2026: a sale is status paid, not is_test (a staff address), over €0. A full refund or an opened dispute turns it to refunded.",
};

const SALES_TABLES = [PAYMENT, REPORT, SUBMISSION, QUOTE, STAFF];
/** The money figures that count the guide's sales too. */
const MONEY_TABLES = [...SALES_TABLES, GUIDE];
const COHORT_TABLES = [SUBMISSION, REPORT, COHORT_PAYMENT, QUOTE, STAFF];

// ---- what is said more than once

const LEFT_OUT =
  "The team's own surveys and payments (an @loveiq.org account, or one that used the team's test code), test payments and our probes are left out.";
const COHORT =
  "A cohort figure: the range's finishers and what they bought so far, so a recent range keeps rising as late buyers pay.";
const PERSON_RULE =
  "People are told apart by their account; a finished survey without one counts alone.";
const PRE_RULE =
  "The Initial plan is the Core Archetype before the full report (the pre-unlock): on sale from the evening of 22 Oct 2026 on pay to start's €1.99 page (retired 27 Nov 2026; counted from 23 Oct, its first whole day, so a rate over a range starting earlier is blank, never 0%), from 27 Oct 2026 on the report's €1.99 page, from 26 Nov 2026 at a price half the readers choose (Choose your price), and since 9 Dec 2026 at a price every reader chooses. E07's €0 gift and a €0 choice are no sale.";
const TYPES_RULE =
  "Each sale is in one row: the pre-unlock at a fixed €1.99 or at a price the reader chose (the page that sold it decides; Choose your price for half the readers from 26 Nov 2026, for everyone since 9 Dec 2026), the full report bought on the report, the full report bought after a paid pre-unlock, and the body confidence guide (from 11 Dec 2026, whose buyers take no survey: left out under Free survey or a source, device, tier or visitor filter). A €0 choice is free, not a sale. So a full report bought after it counts as bought on the report, as after E07's gift. Pay to start is retired (27 Nov 2026): its purchases and what its readers bought later on their report keep a row of their own, shown only in a range that has them. A row not on sale over the range is blank, never 0.";
const BY_PAYMENT_DAY =
  "Counted on the payment day, so a sale can come from someone who finished the survey before the range.";
const CHECKOUT_RULES =
  "Counted from 1 May 2026, when paid checkout went live (earlier ones were the team's tests). An unpaid checkout is written when Stripe closes it a day later, so the last day can still change. Free (€0) unlocks are left out, and so are pay to start's own checkouts before the survey (pay to start was retired on 27 Nov 2026). The report's checkouts only: the body confidence guide's are on its own row under Payment types.";
const GATE_TEST_RULES =
  "Test #11 (17 Nov 2026, 10:01 to 26 Nov 2026, 20:23 Berlin): half the free finishers met Mark's new €1.99 page, which showed their Core Archetype before they paid; half met the €1.99 page. The price, the guarantee and what €1.99 opened were the same in both. It ended without a call: Marcus retired the Core Archetype page for the pre-unlock price test (#13, €1.99 against Choose your price), which took over the same split. Counted from the switch-on, 17 Nov 2026 at 10:01: readers who finished before it are left out. The code went out at 01:32 that night, but the page, its sheets and the half's stamp on the survey all began with the switch. A reader's half is the one stamped on their survey (utm_tracker's gate_reveal_arm), else the one their survey's session gives, as the report's server worked it out; without a session, the €1.99 page. Readers who paid before the survey (pay to start) never met a €1.99 page and are left out. A cohort figure: the test's finishers and what they did so far. From 26 Nov 2026 the price test that replaced it (#13) stamped its own halves (fixed, choose) under the same key, and from 9 Dec 2026 the Choose your price test (#1015) its own (choose_199, choose_399): those readers are in neither half.";
const GATE_PRICE_RULES =
  "The pre-unlock price test (#13, 26 Nov 2026, 20:23 to 9 Dec 2026, 03:30 Berlin): half the free finishers met the €1.99 page, half the \"Choose your price\" page, where they picked €1.99 (\"If money is tight\", from 27 Nov, in the €0 tile's place), €6.99 (recommended, picked as the page opened), €19.99 or their own amount (€0.50 to €100, or €0 after an \"Are you sure?\") for the same pre-unlock and its €10 credit. It replaced test #11 (the Core Archetype shown): the choosing half is the half that met that page. Called on 7 Dec 2026 on judgement (Marcus and Fatih): Choose your price for every reader, and the €1.99 page retired. A reader is in the test when their survey carries its stamp, fixed or choose under utm_tracker's gate_reveal_arm, which the survey's server wrote while it ran; #11's control and reveal never count. Readers who paid before the survey (pay to start) never met a €1.99 page and are left out. A cohort figure: the test's finishers and what they did so far. It ended when the Choose your price test (#1015) began: from then on both halves meet a picker, so what was paid or taken for €0 after it isn't counted.";
const GATE_PICKER_RULES = `The Choose your price test (#1015, running since 9 Dec 2026, decision 22 Dec 2026; Marcus, 7 Dec 2026): every free finisher picks the price of the same pre-unlock and its €10 credit. Half keep today's picker (A, the control): €1.99 (\"If money is tight\"), €6.99 (recommended, picked as the page opens), €19.99 or their own amount. The half that met the €1.99 page in the price test before it meet Marcus's (B): €6.99 first (\"Most fair\", picked as the page opens), €3.99 (\"If the money is tight\") in the €1.99's place, €19.99 or their own amount. In both, the own amount is €0.50 to €100, or €0 after an \"Are you sure?\". A reader is in the test when their survey carries its stamp, choose_199 or choose_399 under utm_tracker's gate_reveal_arm, which the survey's server writes while the switch (report_gate_choose_price) is on; the price test's fixed and choose, and #11's control and reveal, never count. Readers who paid before the survey (pay to start) never meet the page and are left out. It counts from ${reportingDateTime(new Date(GATE_PICKER_COUNT_FROM_AT))} Berlin, the release of Marcus's changes of 9 Dec 2026 on both halves (a €0 card on the exit page, whose button opens the same "Are you sure?", the own amount drawn as a price tile, and the €3.99 version's own headline, "Choose a Price Fair to You"): readers who finished before it met the earlier pages and are left out. A cohort figure: the range's finishers within the test and what they did so far, so a recent range keeps rising. From #1058's release on 21 Dec 2026, both halves also say "€0 is a valid price too." under the prices, and the own amount's empty box shows dashes where it showed 0.00. From #1068's release later that day, an own amount below €0.50 or over €100 is told "Your own amount can be €0, or from €0.50 to €100." where it read "Your own amount can be from €0.50 to €100.". From the release after Marcus's ask of 21 Dec 2026, the own amount's box keeps its blinking caret when its tile is picked. It goes at the first key. Before, it went as soon as the tile was picked. Both halves changed at the same minute each time, so the count goes on: compare a range before that day with one after it to see what the lines did.`;
const E07_RULE =
  "A day after the page, E07 gave the Core Archetype free to the readers still unpaid, in both halves alike: 4 in 5 while test #9 held 1 in 5 out (until 7 Dec 2026), every one since. Its €0 gift is no payment, and a reader who got it could no longer pay for the pre-unlock.";
const E07_PICKER_RULE =
  "A day after the page, E07 gives the Core Archetype free to every reader still unpaid (since 7 Dec 2026, when test #9's 1-in-5 holdout ended), in both halves alike: its €0 gift is no payment and no pick, and a reader who got it can no longer pay for the pre-unlock.";

const GATE_TABLES: FieldTable[] = [
  {
    ...SUBMISSION,
    columns:
      "id, user_id, status, created_date_time, session_id, utm_tracker (gate_reveal_arm, journey, utm_source, utm_medium)",
    watch:
      "status completed is a finished survey. The half: gate_reveal_arm, stamped by the survey's server while the switch is on; a survey without it takes the half its session_id gives.",
  },
  {
    ...REPORT,
    columns: "id, survey_submission_id, initial_gate_seen_at",
    filters:
      "None of its own: whether the finisher's report showed the €1.99 page, its first view stamped by the server (so far).",
  },
  COHORT_PAYMENT,
  {
    source: "production",
    table: "prepaid_report_access",
    columns: "consumed_submission_id, offer, status, paid_at",
    filters:
      "None of its own: it leaves out a survey a completed pay-to-start purchase claimed (paid, kept or refunded).",
  },
  STAFF,
];

const gateTest = (
  label: string,
  what: string,
  formula: FieldDef["formula"],
  extra: Partial<FieldDef> = {}
): FieldDef => ({
  label,
  what,
  stat: "Count",
  per: "per free finisher of the half",
  formula,
  caveat: `${GATE_TEST_RULES} ${LEFT_OUT}`,
  tables: GATE_TABLES,
  query: { lang: "SQL", text: GATE_TEST_Q },
  related: ["payment.gt-rate", "payment.gt-reached", "payment.gt-lift"],
  ...extra,
});

const GATE_PRICE_TABLES: FieldTable[] = [
  {
    ...SUBMISSION,
    columns:
      "id, user_id, status, created_date_time, utm_tracker (gate_reveal_arm, journey, utm_source, utm_medium)",
    watch:
      "status completed is a finished survey. The half: gate_reveal_arm, fixed or choose, stamped by the survey's server while the test's switch is on; a survey without either isn't in the test.",
  },
  {
    ...REPORT,
    columns: "id, survey_submission_id, initial_gate_seen_at",
    filters:
      "None of its own: whether the finisher's report showed the page, its first view stamped by the server (so far).",
  },
  {
    ...COHORT_PAYMENT,
    columns: `${COHORT_PAYMENT.columns}, metadata (plan, priceOption)`,
  },
  {
    source: "production",
    table: "prepaid_report_access",
    columns: "consumed_submission_id, offer, status, paid_at",
    filters:
      "None of its own: it leaves out a survey a completed pay-to-start purchase claimed (paid, kept or refunded).",
  },
  STAFF,
];

const gatePrice = (
  label: string,
  what: string,
  formula: FieldDef["formula"],
  extra: Partial<FieldDef> = {}
): FieldDef => ({
  label,
  what,
  stat: "Count",
  per: "per free finisher of the half",
  formula,
  caveat: `${GATE_PRICE_RULES} ${LEFT_OUT}`,
  tables: GATE_PRICE_TABLES,
  query: { lang: "SQL", text: GATE_PRICE_Q },
  related: ["payment.gp-revenue", "payment.gp-rate", "payment.gp-reached"],
  ...extra,
});

const GATE_PICKER_TABLES: FieldTable[] = GATE_PRICE_TABLES.map((t, i) =>
  i === 0
    ? {
        ...t,
        watch:
          "status completed is a finished survey. The half: gate_reveal_arm, choose_199 or choose_399, stamped by the survey's server while the switch is on; a survey without either isn't in the test.",
      }
    : t
);

const gatePicker = (
  label: string,
  what: string,
  formula: FieldDef["formula"],
  extra: Partial<FieldDef> = {}
): FieldDef => ({
  label,
  what,
  stat: "Count",
  per: "per free finisher of the half",
  formula,
  caveat: `${GATE_PICKER_RULES} ${LEFT_OUT}`,
  tables: GATE_PICKER_TABLES,
  query: { lang: "SQL", text: GATE_PICKER_Q },
  related: ["payment.pk-revenue", "payment.pk-rate", "payment.pk-reached"],
  ...extra,
});

export const fields: FieldRegistry = {
  // ---- the tiles
  "payment.revenue": {
    label: "Revenue",
    what: "Money from real sales in the range, by the day each was paid: the reports' and, from 11 Dec 2026, the body confidence guide's. It is what the business took in before Stripe's fees and refunds.",
    good: "up",
    stat: "Sum",
    per: "per payment, in euros (whole on the tile)",
    formula: { num: "Sum of real sales (succeeded, not a test, over €0)" },
    caveat: `${BY_PAYMENT_DAY} A sale refunded in full drops out, as does one whose dispute was lost; a part refund is not taken off. The guide's buyers take no survey, so Free survey and the source, device, tier and visitor filters leave its sales out. ${LEFT_OUT}`,
    tables: MONEY_TABLES,
    query: { lang: "SQL", text: SALES_Q },
    related: ["payment.sales", "payment.aov", "payment.type-revenue"],
  },
  "payment.sales": {
    label: "Paid sales",
    what: "How many sales were made in the range, by payment day: reports and, from 11 Dec 2026, the body confidence guide. The line under it counts the €0 unlocks of the same days, none of them a sale: E07's gift, readers who chose €0 on the Choose your price page (from 26 Nov 2026), and any other free unlock.",
    good: "up",
    stat: "Count",
    per: "per payment",
    formula: { num: "Real sales (succeeded, not a test, over €0)" },
    caveat: `${BY_PAYMENT_DAY} An upgrade is a sale of its own, so one person can make two. The guide's buyers take no survey, so Free survey and the source, device, tier and visitor filters leave its sales out. Where the picks couldn't be read, the line counts the €0 unlocks together. ${LEFT_OUT}`,
    tables: MONEY_TABLES,
    query: { lang: "SQL", text: SALES_Q },
    related: ["payment.revenue", "payment.full", "payment.type-sales"],
  },
  "payment.pre": {
    label: "Pre-unlocks",
    what: "Sales of the Initial plan (the pre-unlock: €1.99, or a price the reader chose), which unlocks the Core Archetype before the full report.",
    good: "up",
    stat: "Count",
    per: "per payment",
    formula: { num: "Initial-plan sales" },
    caveat: `${PRE_RULE} ${BY_PAYMENT_DAY} ${LEFT_OUT}`,
    tables: SALES_TABLES,
    query: { lang: "SQL", text: PRE_Q },
    related: ["payment.pre-cvr", "payment.full"],
  },
  "payment.pre-cvr": {
    label: "Pre-unlock CVR",
    what: "The share of the range's survey submissions whose Core Archetype was pre-unlocked (the Initial plan, paid), so far.",
    good: "up",
    stat: "Share",
    per: "per survey submission",
    formula: {
      num: "Submissions pre-unlocked (paid, over €0) so far",
      den: "Survey submissions",
      mult: "× 100",
    },
    caveat: `${PRE_RULE} It counts surveys, as the Full-unlock CVR does: someone who finished twice counts twice. ${COHORT}`,
    tables: [...SALES_TABLES],
    query: { lang: "SQL", text: PRE_CVR_Q },
    related: ["payment.pre", "payment.full-cvr"],
  },
  "payment.full": {
    label: "Full unlocks",
    what: "Sales that unlock a whole report: Full, Full All (every report) and Core (retired).",
    good: "up",
    stat: "Count",
    per: "per payment",
    formula: { num: "Sales of Full, Full All or Core" },
    caveat: `${BY_PAYMENT_DAY} ${LEFT_OUT}`,
    tables: SALES_TABLES,
    query: { lang: "SQL", text: SALES_Q },
    related: ["payment.full-cvr", "payment.sales", "payment.ot-full-sales"],
  },
  "payment.full-cvr": {
    label: "Full-unlock CVR",
    what: "The share of the range's survey submissions whose report was then bought in full (Full, Full All or Core), so far. It shows how well the free report sells the full one.",
    good: "up",
    stat: "Share",
    per: "per survey submission",
    formula: {
      num: "Submissions whose report got a full unlock (so far)",
      den: "Survey submissions in the range",
      mult: "× 100",
    },
    caveat: `${COHORT} It counts surveys, not people: someone who finished twice counts twice (the Payment CVR counts people). A sale in the range by someone who finished earlier is not in it. ${LEFT_OUT}`,
    tables: COHORT_TABLES,
    query: { lang: "SQL", text: FULL_CVR_Q },
    related: ["payment.pay-cvr", "payment.full", "payment.pre-cvr"],
  },
  "payment.aov": {
    label: "Avg. order value",
    what: "What a paid sale brings in on average in the range, the body confidence guide's sales included (from 11 Dec 2026).",
    good: "up",
    stat: "Average",
    per: "per paid sale",
    formula: { num: "Revenue", den: "Paid sales" },
    caveat: `An average: with few sales one Full All sale moves it a lot. Free unlocks are not sales, so they don't pull it down. ${BY_PAYMENT_DAY}`,
    tables: MONEY_TABLES,
    query: { lang: "SQL", text: SALES_Q },
    related: ["payment.revenue", "payment.sales", "payment.m-aov"],
  },
  "payment.pay-cvr": {
    label: "Payment CVR",
    what: "The share of people who finished the survey in the range and then paid for a report, so far. Each person counts once, however many surveys they finished.",
    good: "up",
    stat: "Share",
    per: "per person",
    formula: {
      num: "People who paid for any of their range's reports (so far)",
      den: "People who finished the survey in the range",
      mult: "× 100",
    },
    caveat: `${COHORT} ${PERSON_RULE} Free unlocks are not payments. ${LEFT_OUT}`,
    tables: COHORT_TABLES,
    query: { lang: "SQL", text: PAY_CVR_Q },
    related: ["payment.full-cvr", "payment.ot-cvr", "payment.seg-full-cvr"],
  },
  "payment.checkout": {
    label: "Checkout success",
    what: "Of the paid checkouts opened in the range (Stripe's payment page reached), the share that ended in a payment. Low means people reach the payment page and leave.",
    good: "up",
    stat: "Share",
    per: "per checkout",
    formula: {
      num: "Checkouts paid",
      den: "Checkouts opened (payment page reached)",
      mult: "× 100",
    },
    caveat: `${CHECKOUT_RULES} A paid checkout later refunded or disputed still counts as paid. Each point's "success" under the chart (a day, week or month, by the range's length) is the same, for that point.`,
    tables: [CHECKOUTS, REPORT, SUBMISSION, STAFF],
    query: { lang: "SQL", text: CHECKOUT_Q },
    related: ["payment.co-reached", "payment.co-attempted", "payment.co-paid"],
  },

  // ---- payment types
  "payment.type-sales": {
    label: "Sales",
    what: "Paid sales of each payment type in the range: the pre-unlock at a fixed €1.99 or at a price the reader chose, the full report bought on the report, the full report bought after a pre-unlock, and the body confidence guide.",
    good: "up",
    stat: "Count",
    per: "per payment",
    formula: { num: "Real sales of the type" },
    caveat: `The rows add up to the Paid sales tile. A sale refunded in full, or whose dispute was lost, has left the sales. ${TYPES_RULE} ${BY_PAYMENT_DAY}`,
    tables: MONEY_TABLES,
    query: { lang: "SQL", text: TYPES_Q },
    related: ["payment.sales", "payment.type-revenue", "payment.type-refund-rate"],
  },
  "payment.type-shown": {
    label: "Paywall shown",
    what: "The range's free-survey finishers who met the type's page: the €1.99 page in the fixed half (and before the price test), the Choose your price page in the choosing half and, since 9 Dec 2026, for every reader. For the full report after a pre-unlock, the pre-unlock buyers, who all meet the full report's plans. The body confidence guide records no page view: blank.",
    good: "up",
    stat: "Count",
    per: "per finished survey",
    formula: { num: "Finishers whose report showed the page" },
    caveat:
      'Read from the report\'s first view of the page (initial_gate_seen_at), from 28 Oct 2026: blank in a range before it. Readers who paid before the survey (pay to start) never meet the page. Counted on the finishing day. A failed read is tried once more; if it fails again, the cell says "could not be read", never 0.',
    tables: [SUBMISSION, REPORT, STAFF],
    query: { lang: "SQL", text: TYPES_REACH_Q },
    related: ["payment.type-cvr", "payment.type-sales"],
  },
  "payment.type-cvr": {
    label: "CVR",
    what: "The type's sales as a share of those who could buy it: the fixed half's finishers for a pre-unlock at €1.99, the choosing half's for one at a chosen price (since 9 Dec 2026 every reader's), every free-survey finisher for the full report on the report, the pre-unlock buyers for the full report after one, and the checkouts opened for the body confidence guide, whose buyers take no survey.",
    good: "up",
    stat: "Rate",
    per: "per finished survey (the guide: per checkout opened)",
    formula: {
      num: "Sales of the type",
      den: "Finishers, pre-unlock buyers or the guide's checkouts opened, of the range",
    },
    caveat: `Sales count on the payment day and finishers on the finishing day, so a sale can come from someone who finished before the range: a guide, not a cohort. The fixed half's finishers count from 27 Oct 2026 at 14:38 UTC, when the free survey's €1.99 page went on; a pre-unlock sold on the Choose your price page is a choice, whichever half its survey was in. The guide's checkouts count on the day they were opened, paid or not: an unpaid one keeps no email, so a team member's unpaid try can't be told apart (a staff address's paid test is left out). ${TYPES_RULE}`,
    tables: MONEY_TABLES,
    query: { lang: "SQL", text: TYPES_REACH_Q },
    related: ["payment.type-shown", "payment.type-sales", "payment.pre-cvr"],
  },
  "payment.type-avg": {
    label: "Average price",
    what: "What a sale of the type brings in on average.",
    stat: "Average",
    per: "per paid sale",
    formula: { num: "Revenue of the type", den: "Sales of the type" },
    caveat: `With few sales one large sale moves it a lot. ${TYPES_RULE}`,
    tables: MONEY_TABLES,
    query: { lang: "SQL", text: TYPES_Q },
    related: ["payment.aov", "payment.type-revenue"],
  },
  "payment.type-revenue": {
    label: "Revenue",
    what: "Money from the type's sales in the range, to the cent.",
    good: "up",
    stat: "Sum",
    per: "per payment, in euros",
    formula: { num: "Sum of the type's real sales" },
    caveat: `The live rows add up to the Revenue tile. A part refund is not taken off. ${TYPES_RULE}`,
    tables: MONEY_TABLES,
    query: { lang: "SQL", text: TYPES_Q },
    related: ["payment.revenue", "payment.type-share"],
  },
  "payment.type-share": {
    label: "Share of revenue",
    what: "The type's part of all the range's revenue.",
    stat: "Share",
    per: "per euro of revenue",
    formula: { num: "Revenue of the type", den: "Revenue of every live type", mult: "× 100" },
    caveat: TYPES_RULE,
    tables: MONEY_TABLES,
    query: { lang: "SQL", text: TYPES_Q },
    related: ["payment.type-revenue", "payment.revenue"],
  },
  "payment.type-refunds": {
    label: "Refunds",
    what: "The range's sales of the type that were refunded, in full or in part, whenever the refund came.",
    good: "down",
    stat: "Count",
    per: "per payment",
    formula: { num: "Sales refunded in full or in part" },
    caveat:
      "From the payment records: a full refund turns the payment to refunded (it leaves the sales), a part refund keeps it with the amount refunded, and a dispute lost counts as a refund in full (an open one is still a sale); a body confidence guide refund is always in full. Refunds carry no source, device, tier or visitor, so a filter leaves them blank; so does a range they weren't read for. None so far.",
    tables: [
      {
        ...PAYMENT,
        columns: "status, refund_amount, amount, metadata (plan), created_date_time",
        filters:
          "Period: the sale's payment day (the refund can come later). Funnel: a refund on a pay-to-start survey is left out under Free survey. A source, device, tier or visitor filter leaves it blank.",
      },
      REPORT,
      SUBMISSION,
      STAFF,
      GUIDE,
    ],
    query: { lang: "SQL", text: TYPES_Q },
    related: ["payment.type-refund-rate", "payment.type-sales"],
  },
  "payment.type-refund-rate": {
    label: "Refund rate",
    what: "Of the type's sales made in the range, the share refunded since.",
    good: "down",
    stat: "Share",
    per: "per payment",
    formula: {
      num: "Sales refunded (in full or in part)",
      den: "Sales made (still standing, and those refunded in full)",
      mult: "× 100",
    },
    caveat:
      "A sale refunded in full has left the Sales column, so it is counted back into the base here. Blank under a source, device, tier or visitor filter (refunds carry none).",
    tables: [
      {
        ...PAYMENT,
        columns: "status, refund_amount, amount, metadata (plan), created_date_time",
        filters:
          "Period: the sale's payment day. Funnel: a refund on a pay-to-start survey is left out under Free survey. A source, device, tier or visitor filter leaves it blank.",
      },
      REPORT,
      SUBMISSION,
      STAFF,
      GUIDE,
    ],
    query: { lang: "SQL", text: TYPES_Q },
    related: ["payment.type-refunds", "payment.type-sales"],
  },

  // ---- over time
  "payment.over-time": {
    label: "Pre-unlock and full-unlock payments over time",
    what: "Paid sales per week or month by unlock type (the bars), against the survey submissions of the same days (the dotted line). It shows whether sales follow the survey traffic.",
    stat: "Count",
    per: "per payment (bars) and per finished survey (line)",
    formula: { num: "Paid sales by unlock type, and survey submissions, per period" },
    caveat:
      "Weeks for ranges up to about four months, months beyond, days under two weeks; from 1 May 2026, when paid checkout began. Sales count on the payment day and submissions on the survey day, so a bar's buyers can be earlier finishers. The line counts surveys: someone who finished twice counts twice (the table's Finishers count people).",
    tables: [PAYMENT, SUBMISSION, REPORT, STAFF],
    query: { lang: "SQL", text: OT_CHART_Q },
    related: ["payment.ot-full-sales", "payment.ot-finishers", "payment.ot-revenue"],
  },
  "payment.ot-pre-sales": {
    label: "Pre-unlock sales",
    what: "Initial-plan (pre-unlock) sales in each period, by payment day.",
    good: "up",
    stat: "Count",
    per: "per payment",
    formula: { num: "Initial-plan sales in the period" },
    caveat: PRE_RULE,
    tables: SALES_TABLES,
    query: { lang: "SQL", text: OT_TABLE_Q },
    related: ["payment.pre", "payment.ot-full-sales"],
  },
  "payment.ot-pre-avg": {
    label: "Pre-unlock avg.",
    what: "What an Initial-plan sale brought in on average in each period: €1.99 on the €1.99 page, unless a code took some off, and the prices readers chose on the Choose your price page (from 26 Nov 2026).",
    stat: "Average",
    per: "per Initial-plan sale",
    formula: { num: "Initial-plan revenue in the period", den: "Initial-plan sales in the period" },
    caveat: PRE_RULE,
    tables: SALES_TABLES,
    query: { lang: "SQL", text: OT_TABLE_Q },
    related: ["payment.ot-pre-sales", "payment.ot-full-avg"],
  },
  "payment.ot-full-sales": {
    label: "Full-unlock sales",
    what: "Full, Full All and Core sales in each period, by payment day.",
    good: "up",
    stat: "Count",
    per: "per payment",
    formula: { num: "Full-unlock sales in the period" },
    caveat: `${BY_PAYMENT_DAY} The periods add up to the Full unlocks tile from 1 May 2026.`,
    tables: SALES_TABLES,
    query: { lang: "SQL", text: OT_TABLE_Q },
    related: ["payment.full", "payment.ot-full-avg"],
  },
  "payment.ot-full-avg": {
    label: "Full-unlock avg.",
    what: "What a full unlock brought in on average in each period: the price people actually paid.",
    stat: "Average",
    per: "per full-unlock sale",
    formula: { num: "Full-unlock revenue in the period", den: "Full-unlock sales in the period" },
    caveat:
      "An average of a handful of sales in most periods; prices changed with the pricing tests.",
    tables: SALES_TABLES,
    query: { lang: "SQL", text: OT_TABLE_Q },
    related: ["payment.ot-full-sales", "payment.type-avg"],
  },
  "payment.ot-revenue": {
    label: "Revenue",
    what: "Money from every paid sale in each period, by payment day, to the cent: the body confidence guide's too, from 11 Dec 2026.",
    good: "up",
    stat: "Sum",
    per: "per payment, in euros",
    formula: { num: "Sum of real sales in the period" },
    caveat: `A retired plan's sales count here too. ${BY_PAYMENT_DAY}`,
    tables: MONEY_TABLES,
    query: { lang: "SQL", text: OT_TABLE_Q },
    related: ["payment.revenue", "payment.ot-full-sales"],
  },
  "payment.ot-finishers": {
    label: "Finishers",
    what: "The people who finished the survey in each period, each counted once however many surveys they finished.",
    stat: "Count",
    per: "per person",
    formula: { num: "People who finished the survey in the period" },
    caveat: `${PERSON_RULE} Someone who finished in two periods counts in each, so the periods can add up to a little more than the Payment CVR tile's finishers. The chart's dotted line counts surveys instead.`,
    tables: [SUBMISSION, STAFF],
    query: { lang: "SQL", text: OT_TABLE_Q },
    related: ["payment.ot-cvr", "payment.pay-cvr", "payment.over-time"],
  },
  "payment.ot-cvr": {
    label: "Payment CVR",
    what: "Of each period's finishers (people), the share who paid for a report, so far.",
    good: "up",
    stat: "Share",
    per: "per person",
    formula: {
      num: "People who finished in the period and paid (so far)",
      den: "People who finished in the period",
      mult: "× 100",
    },
    caveat: `${COHORT} Recent periods read low until their late buyers pay. ${PERSON_RULE}`,
    tables: COHORT_TABLES,
    query: { lang: "SQL", text: OT_TABLE_Q },
    related: ["payment.pay-cvr", "payment.ot-finishers"],
  },

  // ---- checkout and payment methods
  "payment.co-reached": {
    label: "a) Reached payment page",
    what: "Paid checkouts opened in the range: a reader went on to Stripe's payment page for a report.",
    stat: "Count",
    per: "per checkout",
    formula: { num: "Checkouts opened (a Stripe payment page reached)" },
    caveat: CHECKOUT_RULES,
    tables: [CHECKOUTS, REPORT, SUBMISSION, STAFF],
    query: { lang: "SQL", text: CHECKOUT_Q },
    related: ["payment.co-attempted", "payment.co-paid", "payment.checkout"],
  },
  "payment.co-attempted": {
    label: "b) Filled in and attempted",
    what: "Of those checkouts, the ones where a payment was tried: paid, or a card or a failure recorded. The rate beside it is the share of a).",
    good: "up",
    stat: "Count (and a share of a)",
    per: "per checkout",
    formula: {
      num: "Checkouts where a payment was tried",
      den: "Checkouts opened (for the rate)",
      mult: "× 100",
    },
    caveat: `A checkout left without a card typed in counts in a) only. ${CHECKOUT_RULES}`,
    tables: [CHECKOUTS, REPORT, SUBMISSION, STAFF],
    query: { lang: "SQL", text: CHECKOUT_Q },
    related: ["payment.co-reached", "payment.co-paid"],
  },
  "payment.co-paid": {
    label: "c) Payment succeeded",
    what: "Of those checkouts, the ones that ended in a payment. The rate beside it is the share of b).",
    good: "up",
    stat: "Count (and a share of b)",
    per: "per checkout",
    formula: {
      num: "Checkouts paid",
      den: "Checkouts where a payment was tried (for the rate)",
      mult: "× 100",
    },
    caveat: `A paid checkout later refunded or disputed still counts. ${CHECKOUT_RULES}`,
    tables: [CHECKOUTS, REPORT, SUBMISSION, STAFF],
    query: { lang: "SQL", text: CHECKOUT_Q },
    related: ["payment.checkout", "payment.co-attempted"],
  },
  "payment.methods": {
    label: "Payment methods",
    what: "The range's paid sales by how people paid: Stripe Link (saved details), the card's brand, or another way (a wallet such as Amazon Pay, or Klarna to pay later). A body confidence guide sale's method isn't recorded. The bar shows each method's share.",
    stat: "Count",
    per: "per payment",
    formula: { num: "Real sales by payment method" },
    caveat: `As Stripe reported the method on the payment. ${BY_PAYMENT_DAY}`,
    tables: [
      {
        ...PAYMENT,
        columns: "payment_method_type, card_brand, amount, status, is_test, created_date_time",
      },
      REPORT,
      SUBMISSION,
      STAFF,
      GUIDE,
    ],
    query: { lang: "SQL", text: METHODS_Q },
    related: ["payment.m-sales", "payment.m-share", "payment.sales"],
  },
  "payment.m-sales": {
    label: "Sales",
    what: "Paid sales made with the method in the range.",
    stat: "Count",
    per: "per payment",
    formula: { num: "Real sales paid with the method" },
    caveat: "The rows add up to the Paid sales tile.",
    tables: [
      {
        ...PAYMENT,
        columns: "payment_method_type, card_brand, amount, status, is_test, created_date_time",
      },
      REPORT,
      SUBMISSION,
      STAFF,
      GUIDE,
    ],
    query: { lang: "SQL", text: METHODS_Q },
    related: ["payment.m-share", "payment.methods"],
  },
  "payment.m-share": {
    label: "Share",
    what: "The method's part of the range's paid sales.",
    stat: "Share",
    per: "per payment",
    formula: { num: "Sales with the method", den: "All paid sales", mult: "× 100" },
    caveat: "A share of sales, not of revenue.",
    tables: [
      {
        ...PAYMENT,
        columns: "payment_method_type, card_brand, amount, status, is_test, created_date_time",
      },
      REPORT,
      SUBMISSION,
      STAFF,
      GUIDE,
    ],
    query: { lang: "SQL", text: METHODS_Q },
    related: ["payment.m-sales", "payment.m-revenue"],
  },
  "payment.m-revenue": {
    label: "Revenue",
    what: "Money from the method's sales in the range, in whole euros.",
    stat: "Sum",
    per: "per payment, in euros",
    formula: { num: "Sum of the method's real sales" },
    caveat: "Rounded to whole euros, as drawn; the rows add up to the Revenue tile.",
    tables: [
      {
        ...PAYMENT,
        columns: "payment_method_type, card_brand, amount, status, is_test, created_date_time",
      },
      REPORT,
      SUBMISSION,
      STAFF,
      GUIDE,
    ],
    query: { lang: "SQL", text: METHODS_Q },
    related: ["payment.m-aov", "payment.revenue"],
  },
  "payment.m-aov": {
    label: "AOV",
    what: "What a sale with the method brought in on average.",
    stat: "Average",
    per: "per paid sale",
    formula: { num: "Revenue of the method", den: "Sales with the method" },
    caveat: "A handful of sales per card brand: one Full All sale moves it a lot.",
    tables: [
      {
        ...PAYMENT,
        columns: "payment_method_type, card_brand, amount, status, is_test, created_date_time",
      },
      REPORT,
      SUBMISSION,
      STAFF,
      GUIDE,
    ],
    query: { lang: "SQL", text: METHODS_Q },
    related: ["payment.aov", "payment.m-revenue"],
  },

  // ---- who pays
  "payment.seg-finishers": {
    label: "Finishers",
    what: "The people in the segment who finished the survey in the range, each counted once.",
    stat: "Count",
    per: "per person",
    formula: { num: "People who finished the survey in the range, in the segment" },
    caveat: `${PERSON_RULE} Someone whose answer differed between two surveys counts under each. Relationships and countries with fewer than 15 finishers are left out of the page (the CSV keeps them).`,
    tables: [SUBMISSION, QUOTE, STAFF],
    query: { lang: "SQL", text: SEG_Q },
    related: ["payment.seg-full-cvr", "payment.seg-rev-per", "payment.pay-cvr"],
  },
  "payment.seg-share": {
    label: "Share of sales",
    what: "The segment's part of the paid sales its range's finishers made, so far.",
    stat: "Share",
    per: "per payment",
    formula: { num: "The segment's finishers' paid sales", den: "Every segment's", mult: "× 100" },
    caveat: `${COHORT} The shares are of every row, so with small groups left out the rows shown add up to less than 100%.`,
    tables: COHORT_TABLES,
    query: { lang: "SQL", text: SEG_Q },
    related: ["payment.seg-revenue", "payment.seg-finishers"],
  },
  "payment.seg-pre-cvr": {
    label: "Pre CVR",
    what: "The share of the segment's finishers (people) who pre-unlocked their Core Archetype (the Initial plan, paid), so far.",
    good: "up",
    stat: "Share",
    per: "per person",
    formula: {
      num: "People who bought the Initial plan",
      den: "People who finished",
      mult: "× 100",
    },
    caveat: `${PRE_RULE} ${COHORT}`,
    tables: COHORT_TABLES,
    query: { lang: "SQL", text: SEG_Q },
    related: ["payment.seg-full-cvr", "payment.pre-cvr"],
  },
  "payment.seg-pre-avg": {
    label: "Pre avg. €",
    what: "What the segment's Initial-plan sales brought in on average: €1.99 on the €1.99 page, unless a code took some off, and the prices readers chose on the Choose your price page (from 26 Nov 2026).",
    stat: "Average",
    per: "per Initial-plan sale",
    formula: { num: "Initial-plan revenue", den: "Initial-plan sales" },
    caveat: PRE_RULE,
    tables: COHORT_TABLES,
    query: { lang: "SQL", text: SEG_Q },
    related: ["payment.seg-full-avg", "payment.seg-pre-cvr"],
  },
  "payment.seg-full-cvr": {
    label: "Full CVR",
    what: "The share of the segment's finishers (people) who bought a full unlock, so far. Compare segments to see who to target or price differently.",
    good: "up",
    stat: "Share",
    per: "per person",
    formula: {
      num: "People in the segment who bought a full unlock (so far)",
      den: "People in the segment who finished",
      mult: "× 100",
    },
    caveat: `${COHORT} ${PERSON_RULE} Small segments swing with one sale.`,
    tables: COHORT_TABLES,
    query: { lang: "SQL", text: SEG_Q },
    related: ["payment.seg-finishers", "payment.seg-full-avg", "payment.pay-cvr"],
  },
  "payment.seg-full-avg": {
    label: "Full avg. €",
    what: "What the segment's full unlocks brought in on average: the price its buyers paid.",
    stat: "Average",
    per: "per full-unlock sale",
    formula: { num: "The segment's full-unlock revenue", den: "Its full-unlock sales" },
    caveat: "A buyer's other sales (an Essentials before the upgrade) are left out of it.",
    tables: COHORT_TABLES,
    query: { lang: "SQL", text: SEG_Q },
    related: ["payment.seg-full-cvr", "payment.ot-full-avg"],
  },
  "payment.seg-revenue": {
    label: "Revenue",
    what: "Money from the paid sales the segment's range finishers made, so far, in whole euros.",
    good: "up",
    stat: "Sum",
    per: "per payment, in euros",
    formula: { num: "Sum of the segment's finishers' real sales (so far)" },
    caveat: `${COHORT} Not the Revenue tile: that counts the range's payments, whoever made them.`,
    tables: COHORT_TABLES,
    query: { lang: "SQL", text: SEG_Q },
    related: ["payment.seg-rev-per", "payment.seg-share"],
  },
  "payment.seg-rev-per": {
    label: "Rev. / finisher",
    what: "What each person who finished in the segment has brought in so far, on average: conversion and price in one number.",
    good: "up",
    stat: "Average",
    per: "per person",
    formula: { num: "The segment's revenue (so far)", den: "People in the segment who finished" },
    caveat: `${COHORT} ${PERSON_RULE}`,
    tables: COHORT_TABLES,
    query: { lang: "SQL", text: SEG_Q },
    related: ["payment.seg-revenue", "payment.seg-finishers"],
  },

  // ---- the €1.99 page test (#11, 17 to 26 Nov 2026, ended without a call)
  "payment.gt-arm": gateTest(
    "Arm",
    "The half of the test: the €1.99 page (the control), or Mark's new page, which showed the reader's Core Archetype, its match and five aspect cards before they paid.",
    { num: "The half each free finisher was dealt, from their survey's session" },
    { related: ["payment.gt-finishers", "payment.gt-rate"] }
  ),
  "payment.gt-finishers": gateTest(
    "Free finishers",
    "The range's finishers since the switch-on who didn't pay before the survey, in this half.",
    { num: "Finished surveys since the switch-on, in the half, not pay to start" },
    { related: ["payment.gt-reached", "payment.gt-rate"] }
  ),
  "payment.gt-reached": gateTest(
    "Reached the €1.99 page",
    "Of the half's free finishers, those whose report showed them the €1.99 page. A reader who left during the report's tour, before the page, didn't reach it.",
    { num: "Free finishers whose report has initial_gate_seen_at (so far)" },
    { related: ["payment.gt-rate-reached"] }
  ),
  "payment.gt-paid": gateTest(
    "Paid €1.99",
    "Of the half's free finishers, those who paid the €1.99 for their Core Archetype, as the Pre-unlock CVR tile counts them.",
    { num: "Free finishers with a real Initial plan payment (so far)" },
    {
      good: "up",
      caveat: `${GATE_TEST_RULES} ${E07_RULE} ${LEFT_OUT}`,
      related: ["payment.gt-rate", "payment.pre-cvr"],
    }
  ),
  "payment.gt-rate": gateTest(
    "€1.99 per finisher",
    "The share of the half's free finishers who paid the €1.99: the number the test was to be decided on.",
    { num: "Paid €1.99", den: "Free finishers", mult: "× 100" },
    {
      stat: "Share",
      per: "per free finisher",
      good: "up",
      caveat: `${GATE_TEST_RULES} ${E07_RULE} ${LEFT_OUT}`,
      related: ["payment.gt-lift", "payment.gt-rate-reached"],
    }
  ),
  "payment.gt-rate-reached": gateTest(
    "€1.99 per reacher",
    "Of the half's finishers who reached the €1.99 page, the share who paid it: how well the page itself sold, read beside the decider.",
    {
      num: "Free finishers who reached the page and paid €1.99",
      den: "Reached the €1.99 page",
      mult: "× 100",
    },
    {
      stat: "Share",
      per: "per free finisher who reached the page",
      good: "up",
      caveat: `${GATE_TEST_RULES} ${E07_RULE} ${LEFT_OUT}`,
      related: ["payment.gt-rate", "payment.gt-reached"],
    }
  ),
  "payment.gt-full": gateTest(
    "Full report bought",
    "Of the half's free finishers, those who bought a full unlock (Full, Full All or Core), straight away or as an upgrade after the €1.99.",
    { num: "Free finishers with a real full-unlock payment (so far)" },
    { good: "up", related: ["payment.gt-rate", "payment.full-cvr"] }
  ),
  "payment.gt-lift": gateTest(
    "Lift · confidence",
    "How much higher the new page's €1.99 per finisher was than the €1.99 page's, and how sure that is.",
    {
      num: "The new page's €1.99 per finisher",
      den: "The €1.99 page's €1.99 per finisher",
      mult: "− 1, × 100",
    },
    {
      stat: "Ratio (and a confidence)",
      per: "per free finisher",
      caveat: `${GATE_TEST_RULES} The confidence is 1 − p from a two-sided test of the two proportions (the query gives each half's finishers and payers, the page turns them into 1 − p); 95% or more counts as credible. It is blank, with why, where the test can't be called: under 50 free finishers in all, under 30 in either half ("too early to compare"), or under 5 who paid (or 5 who didn't) in either half. The sentence under the table says the same in words, as the shared A/B readouts do.`,
      related: ["payment.gt-rate", "payment.gt-paid"],
    }
  ),

  // ---- the Choose your price test (EUR 1.99 vs EUR 3.99; it replaced the price test)
  "payment.pk-arm": gatePicker(
    "Arm · price",
    "The half of the test: today's picker (A, the control), €1.99 if money is tight, or Marcus's (B), €6.99 first and €3.99 if the money is tight. Under each half, its sales by the pick they were paid with, then the readers who took it free (€0).",
    { num: "The half stamped on each free finisher's survey (choose_199 or choose_399)" },
    { related: ["payment.pk-finishers", "payment.pk-revenue"] }
  ),
  "payment.pk-finishers": gatePicker(
    "Free finishers",
    "The range's finishers whose survey carries the test's stamp and who didn't pay before the survey, in this half.",
    { num: "Finished surveys stamped choose_199 or choose_399, in the half, not pay to start" },
    { related: ["payment.pk-reached", "payment.pk-rate"] }
  ),
  "payment.pk-reached": gatePicker(
    "Saw the page",
    "Of the half's free finishers, those whose report showed them the page. A reader who leaves during the report's tour, before the page, hasn't reached it.",
    { num: "Free finishers whose report has initial_gate_seen_at (so far)" },
    { related: ["payment.pk-rate"] }
  ),
  "payment.pk-paid": gatePicker(
    "Paid",
    "Of the half's free finishers, those who paid for the pre-unlock, above €0, as the Pre-unlock CVR tile counts them. Under each half, the same by the pick they paid with; €0 is no sale.",
    { num: "Free finishers with a real Initial plan payment above €0 (so far)" },
    {
      good: "up",
      caveat: `${GATE_PICKER_RULES} ${E07_PICKER_RULE} ${LEFT_OUT}`,
      related: ["payment.pk-rate", "payment.pre-cvr"],
    }
  ),
  "payment.pk-rate": gatePicker(
    "Pay rate",
    "The share of the half's free finishers who paid for the pre-unlock. Read beside revenue per finisher: a lower price can raise it and still earn less.",
    { num: "Paid", den: "Free finishers", mult: "× 100" },
    {
      stat: "Share",
      per: "per free finisher",
      good: "up",
      caveat: `${GATE_PICKER_RULES} ${E07_PICKER_RULE} The sentence under the table compares the two rates as the shared A/B readouts do: a two-sided test of two proportions, and nothing called under 50 free finishers in all, under 30 in either half, or under 5 who paid (or 5 who didn't) in either half. ${LEFT_OUT}`,
      related: ["payment.pk-revenue", "payment.pk-paid"],
    }
  ),
  "payment.pk-avg": gatePicker(
    "Avg. price paid",
    "What the half's payers paid for the pre-unlock, on average, at the prices they chose. €0 is left out: it is no sale.",
    { num: "What the half's payers paid", den: "Paid" },
    {
      stat: "Average",
      per: "per payer",
      caveat: `${GATE_PICKER_RULES} ${E07_PICKER_RULE} ${LEFT_OUT}`,
      related: ["payment.pk-revenue", "payment.pk-paid"],
    }
  ),
  "payment.pk-revenue": gatePicker(
    "Revenue per finisher",
    "What the half's pre-unlocks earned, over its free finishers: the number the test is decided on, with the pay rate and the €0 claims read beside it. Under it, the half's total.",
    { num: "What the half's payers paid for the pre-unlock", den: "Free finishers" },
    {
      stat: "Average",
      per: "per free finisher",
      good: "up",
      caveat: `${GATE_PICKER_RULES} ${E07_PICKER_RULE} Revenue is the price paid, before Stripe's fees and the VAT it includes; the page reports it and never calls a winner on it. Until every price has 5 paying readers in its half (each pick with a price, in both halves), the sentence under the table says the test can't be called yet, as Marcus's board does. ${LEFT_OUT}`,
      related: ["payment.pk-rate", "payment.pk-avg"],
    }
  ),
  "payment.pk-full": gatePicker(
    "Full report",
    "Of the half's free finishers, those who bought a full unlock (Full, Full All or Core), straight away or as an upgrade after the pre-unlock.",
    { num: "Free finishers with a real full-unlock payment (so far)" },
    { good: "up", related: ["payment.pk-revenue", "payment.full-cvr"] }
  ),

  // ---- the pre-unlock price test (it replaced #11 on the page; ended when the picker test began)
  "payment.gp-arm": gatePrice(
    "Arm · price",
    'The half of the test: the €1.99 page (A, the control), or the "Choose your price" page (B), €6.99 suggested. Under B, its sales by the pick they were paid with, then the readers who took it free (€0).',
    { num: "The half stamped on each free finisher's survey (fixed or choose)" },
    { related: ["payment.gp-finishers", "payment.gp-revenue"] }
  ),
  "payment.gp-finishers": gatePrice(
    "Free finishers",
    "The range's finishers whose survey carries the test's stamp and who didn't pay before the survey, in this half.",
    { num: "Finished surveys stamped fixed or choose, in the half, not pay to start" },
    { related: ["payment.gp-reached", "payment.gp-rate"] }
  ),
  "payment.gp-reached": gatePrice(
    "Saw the page",
    "Of the half's free finishers, those whose report showed them the page. A reader who left during the report's tour, before the page, didn't reach it.",
    { num: "Free finishers whose report has initial_gate_seen_at (so far)" },
    { related: ["payment.gp-rate"] }
  ),
  "payment.gp-paid": gatePrice(
    "Paid",
    "Of the half's free finishers, those who paid for the pre-unlock, above €0, as the Pre-unlock CVR tile counts them. On B, under the half, the same by the pick they paid with; €0 is no sale.",
    { num: "Free finishers with a real Initial plan payment above €0 (so far)" },
    {
      good: "up",
      caveat: `${GATE_PRICE_RULES} ${E07_RULE} ${LEFT_OUT}`,
      related: ["payment.gp-rate", "payment.pre-cvr"],
    }
  ),
  "payment.gp-rate": gatePrice(
    "Pay rate",
    "The share of the half's free finishers who paid for the pre-unlock. Read beside revenue per finisher: a lower price can raise it and still earn less.",
    { num: "Paid", den: "Free finishers", mult: "× 100" },
    {
      stat: "Share",
      per: "per free finisher",
      good: "up",
      caveat: `${GATE_PRICE_RULES} ${E07_RULE} The sentence under the table compares the two rates as the shared A/B readouts do: a two-sided test of two proportions, and nothing called under 50 free finishers in all, under 30 in either half, or under 5 who paid (or 5 who didn't) in either half. ${LEFT_OUT}`,
      related: ["payment.gp-revenue", "payment.gp-paid"],
    }
  ),
  "payment.gp-avg": gatePrice(
    "Avg. price paid",
    "What the half's payers paid for the pre-unlock, on average: €1.99 on the €1.99 page, the prices chosen on the other. €0 is left out: it is no sale.",
    { num: "What the half's payers paid", den: "Paid" },
    {
      stat: "Average",
      per: "per payer",
      caveat: `${GATE_PRICE_RULES} ${E07_RULE} ${LEFT_OUT}`,
      related: ["payment.gp-revenue", "payment.gp-paid"],
    }
  ),
  "payment.gp-revenue": gatePrice(
    "Revenue per finisher",
    "What the half's pre-unlocks earned, over its free finishers: the number the test was read on, with the pay rate and the €0 claims beside it. Under it, the half's total.",
    { num: "What the half's payers paid for the pre-unlock", den: "Free finishers" },
    {
      stat: "Average",
      per: "per free finisher",
      good: "up",
      caveat: `${GATE_PRICE_RULES} ${E07_RULE} Revenue is the price paid, before Stripe's fees and the VAT it includes; the page reports it and never calls a winner on it. ${LEFT_OUT}`,
      related: ["payment.gp-rate", "payment.gp-avg"],
    }
  ),
  "payment.gp-full": gatePrice(
    "Full report",
    "Of the half's free finishers, those who bought a full unlock (Full, Full All or Core), straight away or as an upgrade after the pre-unlock.",
    { num: "Free finishers with a real full-unlock payment (so far)" },
    { good: "up", related: ["payment.gp-revenue", "payment.full-cvr"] }
  ),
};
