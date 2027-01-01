/**
 * The Landing page's fields (Assessment A): its six headline tiles, the tests table's columns
 * and the engagement table's. Each query was run read-only for 21 Sep – 20 Oct 2026 and gave the
 * page's own figures at "Last 30 days" (checked 21 Oct 2026); the hero video block's for 14 – 28
 * Oct 2026 (checked 29 Oct 2026); the cookie banner's on its migration in a scratch database with
 * test answers, where it gave the section's own figures (4 Dec 2026). SQL reads the production
 * database, HogQL PostHog; `:from` and `:to` are the first and last Berlin day.
 */
import { addDays } from "@features/admin/server/ap/days";
import { notRedirected } from "@features/admin/server/ap/referrers";
import { BOTS_WIDENED_FROM, REAL_PAGE_LOADS_NOTE } from "@shared/http/bot-user-agent";
import {
  LANDING_HERO_LAST_DAY,
  LANDING_HERO_RESTART_DAY,
  LANDING_HERO_VIDEO_LAUNCH_DAY,
  LANDING_PAIN_POINT_LAST_DAY,
  LANDING_PAIN_POINT_START_DAY,
  LANDING_PAIN_POINT_C_LAST_DAY,
  LANDING_PAIN_POINT_C_START_DAY,
  LANDING_TEST_ID,
  LANDING_TEST_START_DAY,
} from "@shared/experiments/landingVariant";

import type { FieldDef, FieldRegistry, FieldTable } from "./types";

/** Our own test runs, by their links' tags: never counted. */
const PROBES = "('prod-verification', 'prod-e2e-check', 'staging-e2e-check', 'verify')";

const STAFF = `staff AS (                 -- the team's accounts
  SELECT id FROM ap_team_user
)`;

const TEAM_NETWORKS = `team_networks AS (         -- the networks the team's own finished surveys came from
  SELECT e.client_ip FROM survey_behavior_event e
    JOIN survey_submission s ON s.session_id = e.session_id
   WHERE s.user_id IN (SELECT id FROM staff) AND e.client_ip IS NOT NULL
  UNION
  SELECT d.client_ip FROM survey_partial_save d
    JOIN survey_submission s ON s.session_id = d.session_id
   WHERE s.user_id IN (SELECT id FROM staff) AND d.client_ip IS NOT NULL
)`;

const STARTS = `signs AS (                 -- every record of a survey run: its steps, drafts and submission
  SELECT session_id, created_at AS at, (answered OR direction = 'complete') AS answered,
         client_ip IN (SELECT client_ip FROM team_networks) AS team_network,
         NULL::text AS tracker, NULL::timestamptz AS saved_at, false AS finished,
         NULL::bigint AS user_id
    FROM survey_behavior_event
  UNION ALL
  SELECT session_id, started_at, current_index >= 1,
         client_ip IN (SELECT client_ip FROM team_networks),
         utm_tracker, saved_at, false, NULL
    FROM survey_partial_save
  UNION ALL
  SELECT session_id, start_date_time, status = 'completed', false,
         utm_tracker, 'infinity', status = 'completed', user_id
    FROM survey_submission
),
runs AS (                  -- one row per survey run
  SELECT session_id,
         min(at) AS started_at,                 -- its first record
         bool_or(answered) AS answered,         -- got past question 1
         bool_or(finished) AS finished,
         bool_or(team_network) AS team_network,
         bool_or(user_id IN (SELECT id FROM staff)) AS team_user,
         -- its link's tags and landing version: the submission's, else the latest draft's
         (array_agg(CASE WHEN pg_input_is_valid(tracker, 'jsonb') THEN tracker::jsonb END
                    ORDER BY saved_at DESC NULLS LAST)
            FILTER (WHERE tracker IS NOT NULL))[1] AS tags
    FROM signs
   WHERE session_id IS NOT NULL
   GROUP BY session_id
),
starts AS (                -- survey starts, by the Berlin day they began
  SELECT (started_at AT TIME ZONE 'Europe/Berlin')::date AS day,
         tags->>'landing_variant' AS version
    FROM runs
   WHERE answered
     AND NOT coalesce(team_user, false)
     -- an unfinished run from the team's networks is the team testing
     AND (finished OR NOT coalesce(team_network, false))
     AND coalesce(lower(trim(tags->>'utm_source')), '') NOT IN ${PROBES}
     AND coalesce(lower(trim(tags->>'utm_medium')), '') <> 'probe'
)`;

const FINISHED = `finished AS (              -- finished surveys, by the Berlin day they were submitted
  SELECT s.id, (s.created_date_time AT TIME ZONE 'Europe/Berlin')::date AS day,
         t.tags->>'landing_variant' AS version
    FROM survey_submission s
   CROSS JOIN LATERAL (SELECT CASE WHEN pg_input_is_valid(s.utm_tracker, 'jsonb')
                                   THEN s.utm_tracker::jsonb END AS tags) t
   WHERE s.status = 'completed'
     AND NOT EXISTS (SELECT 1 FROM staff WHERE staff.id = s.user_id)
     AND coalesce(lower(trim(t.tags->>'utm_source')), '') NOT IN ${PROBES}
     AND coalesce(lower(trim(t.tags->>'utm_medium')), '') <> 'probe'
)`;

const VISITS = `visits AS (                -- our visit log: one row per browser per day, on any page
  SELECT landing_variant AS version
    FROM funnel_event
   WHERE event_type = 'unique_visitor' AND coalesce(landing_variant, '') <> 'pay_to_start'
     AND day BETWEEN :from AND :to
     AND coalesce(lower(trim(utm_source)), '') NOT IN ${PROBES}
     AND ${notRedirected()}
)`;

const PAID = `paid AS (                  -- each finished survey's sales so far, on any day
  SELECT pr.survey_submission_id AS id, sum(p.amount) AS eur,
         -- a full unlock: Full, Full All or Core
         bool_or(p.metadata->>'plan' IN ('full_report', 'all_reports', 'core')) AS full_unlock,
         -- a pre-unlock: the Core Archetype (plan 'initial'), paid above EUR 0
         bool_or(p.metadata->>'plan' = 'initial') AS pre_unlock
    FROM payment p
    JOIN personal_report pr ON pr.id = p.personal_report_id
   WHERE p.status = 'succeeded' AND NOT coalesce(p.is_test, false) AND p.amount > 0
   GROUP BY 1
)`;

const SALES = `sales AS (                 -- sales paid in the range, by the Berlin day of payment
  SELECT p.amount
    FROM payment p
    JOIN personal_report pr ON pr.id = p.personal_report_id
    JOIN finished f ON f.id = pr.survey_submission_id
   WHERE p.status = 'succeeded' AND NOT coalesce(p.is_test, false) AND p.amount > 0
     AND (coalesce(p.payment_date_time, p.created_date_time) AT TIME ZONE 'Europe/Berlin')::date BETWEEN :from AND :to
)`;

const Q_START_CVR = `-- Survey start CVR: survey starts ÷ visits
WITH ${STAFF},
${TEAM_NETWORKS},
${STARTS},
${VISITS}
SELECT s.n AS survey_starts, v.n AS visits,
       round(100.0 * s.n / nullif(v.n, 0), 2) AS start_cvr_pct
  FROM (SELECT count(*) AS n FROM starts WHERE day BETWEEN :from AND :to) s,
       (SELECT count(*) AS n FROM visits) v;`;

const Q_COMPLETE_CVR = `-- Survey complete CVR: finished surveys ÷ survey starts
WITH ${STAFF},
${TEAM_NETWORKS},
${STARTS},
${FINISHED}
SELECT f.n AS finished_surveys, s.n AS survey_starts,
       round(100.0 * f.n / nullif(s.n, 0), 1) AS complete_cvr_pct
  FROM (SELECT count(*) AS n FROM finished WHERE day BETWEEN :from AND :to) f,
       (SELECT count(*) AS n FROM starts WHERE day BETWEEN :from AND :to) s;`;

const Q_PRE_CVR = `-- Pre-unlock CVR: the range's finished surveys whose Core Archetype was pre-unlocked (plan
-- 'initial', paid above EUR 0: EUR 1.99, or the price picked on Choose your price) so far ÷ all
-- of them. Blank before 23 Oct 2026, its first whole day on sale.
WITH ${STAFF},
${FINISHED},
pre AS (
  SELECT DISTINCT pr.survey_submission_id AS id
    FROM payment p
    JOIN personal_report pr ON pr.id = p.personal_report_id
   WHERE p.status = 'succeeded' AND NOT coalesce(p.is_test, false) AND p.amount > 0
     AND p.metadata->>'plan' = 'initial'
)
SELECT count(*) FILTER (WHERE x.id IS NOT NULL) AS pre_unlocked,
       count(*) AS finished_surveys,
       -- Blank for a range starting before 23 Oct 2026: nobody could pre-unlock its first days.
       CASE WHEN :from >= DATE '2026-10-23'
            THEN round(100.0 * count(*) FILTER (WHERE x.id IS NOT NULL) / nullif(count(*), 0), 2) END
         AS pre_unlock_cvr_pct
  FROM finished f
  LEFT JOIN pre x ON x.id = f.id
 WHERE f.day BETWEEN :from AND :to;`;

const Q_FULL_CVR = `-- Full-unlock CVR: the range's finished surveys with a full unlock bought so far ÷ all of them
WITH ${STAFF},
${FINISHED},
${PAID}
SELECT count(*) FILTER (WHERE p.full_unlock) AS full_unlock_buyers,
       count(*) AS finished_surveys,
       round(100.0 * count(*) FILTER (WHERE p.full_unlock) / nullif(count(*), 0), 2)
         AS full_unlock_cvr_pct
  FROM finished f
  LEFT JOIN paid p ON p.id = f.id
 WHERE f.day BETWEEN :from AND :to;`;

const Q_REV_VISIT = `-- Revenue / visitor: sales paid in the range ÷ visits
WITH ${STAFF},
${FINISHED},
${SALES},
${VISITS}
SELECT r.eur AS revenue, v.n AS visits, round(r.eur / nullif(v.n, 0), 4) AS revenue_per_visit
  FROM (SELECT coalesce(sum(amount), 0) AS eur FROM sales) r,
       (SELECT count(*) AS n FROM visits) v;`;

const Q_REV_SUB = `-- Revenue / survey complete: sales paid in the range ÷ finished surveys
WITH ${STAFF},
${FINISHED},
${SALES}
SELECT r.eur AS revenue, f.n AS finished_surveys,
       round(r.eur / nullif(f.n, 0), 2) AS revenue_per_finished_survey
  FROM (SELECT coalesce(sum(amount), 0) AS eur FROM sales) r,
       (SELECT count(*) AS n FROM finished WHERE day BETWEEN :from AND :to) f;`;

const Q_ARMS = `-- Each version of each landing test run, over the run's days inside the range (one table
-- row each). In #${LANDING_TEST_ID}, the control is the pain-point page (lp_shown) and the variants no
-- landing page, straight to the survey (lp_skipped) or to its first question, past the wizard
-- (lp_wizard_skipped), each visit counted before the visitor is sent on; in #12, the control is
-- the video page (video) and the variant the pain-point page's version C (pain_point_c); in #10,
-- the control the video page and the variant the pain-point page (pain_point), until B was
-- paused; in #6, the control the question card (white_card) and the variant the presenter video
-- (white_video).
WITH ${STAFF},
${TEAM_NETWORKS},
${STARTS},
${FINISHED},
${PAID},
test_runs AS (             -- each run's versions and days inside the range; the running one to today
  SELECT run, version, greatest(r_from, :from) AS r_from, least(r_to, :to) AS r_to
    FROM (VALUES ('#${LANDING_TEST_ID}', 'lp_shown', DATE '${LANDING_TEST_START_DAY}', (now() AT TIME ZONE 'Europe/Berlin')::date),
                 ('#${LANDING_TEST_ID}', 'lp_skipped', DATE '${LANDING_TEST_START_DAY}', (now() AT TIME ZONE 'Europe/Berlin')::date),
                 ('#${LANDING_TEST_ID}', 'lp_wizard_skipped', DATE '${LANDING_TEST_START_DAY}', (now() AT TIME ZONE 'Europe/Berlin')::date),
                 ('#12', 'video', DATE '${LANDING_PAIN_POINT_C_START_DAY}', DATE '${LANDING_PAIN_POINT_C_LAST_DAY}'),
                 ('#12', 'pain_point_c', DATE '${LANDING_PAIN_POINT_C_START_DAY}', DATE '${LANDING_PAIN_POINT_C_LAST_DAY}'),
                 ('#10', 'video', DATE '${LANDING_PAIN_POINT_START_DAY}', DATE '${LANDING_PAIN_POINT_LAST_DAY}'),
                 ('#10', 'pain_point', DATE '${LANDING_PAIN_POINT_START_DAY}', DATE '${LANDING_PAIN_POINT_LAST_DAY}'),
                 ('#6', 'white_card', DATE '${LANDING_HERO_RESTART_DAY}', DATE '${LANDING_HERO_LAST_DAY}'),
                 ('#6', 'white_video', DATE '${LANDING_HERO_RESTART_DAY}', DATE '${LANDING_HERO_LAST_DAY}'),
                 ('#6 run 1', 'white_card', DATE '${LANDING_HERO_VIDEO_LAUNCH_DAY}', DATE '${addDays(LANDING_HERO_RESTART_DAY, -1)}'),
                 ('#6 run 1', 'white_video', DATE '${LANDING_HERO_VIDEO_LAUNCH_DAY}', DATE '${addDays(LANDING_HERO_RESTART_DAY, -1)}'))
         AS t(run, version, r_from, r_to)
),
day_visits AS (            -- our visit log: one row per browser per day, on any page
  SELECT day, landing_variant AS version
    FROM funnel_event
   WHERE event_type = 'unique_visitor' AND coalesce(landing_variant, '') <> 'pay_to_start'
     AND coalesce(lower(trim(utm_source)), '') NOT IN ${PROBES}
     AND ${notRedirected()}
)
SELECT r.run, r.r_from AS first_day, r.r_to AS last_day, r.version,
       v.n AS visits,
       s.n AS survey_starts,
       round(100.0 * s.n / nullif(v.n, 0), 1) AS start_cvr_pct,
       f.n AS finished_surveys,
       round(100.0 * f.n / nullif(v.n, 0), 1) AS submit_cvr_pct,
       -- blank for a run whose days here reach back before 23 Oct 2026 (the pre-unlock on sale)
       CASE WHEN r.r_from >= DATE '2026-10-23' THEN f.pre_unlocks END AS pre_unlocks,
       CASE WHEN r.r_from >= DATE '2026-10-23'
            THEN round(100.0 * f.pre_unlocks / nullif(v.n, 0), 2) END AS pre_unlock_cvr_pct,
       f.full_unlocks,
       round(100.0 * f.full_unlocks / nullif(v.n, 0), 2) AS full_unlock_cvr_pct,
       f.eur AS revenue,
       round(f.eur / nullif(v.n, 0), 3) AS eur_per_visit
  FROM test_runs r
 CROSS JOIN LATERAL (SELECT count(*) AS n FROM day_visits
                      WHERE version = r.version AND day BETWEEN r.r_from AND r.r_to) v
 CROSS JOIN LATERAL (SELECT count(*) AS n FROM starts
                      WHERE version = r.version AND day BETWEEN r.r_from AND r.r_to) s
 CROSS JOIN LATERAL (SELECT count(*) AS n, count(*) FILTER (WHERE p.full_unlock) AS full_unlocks,
                            count(*) FILTER (WHERE p.pre_unlock) AS pre_unlocks,
                            coalesce(sum(p.eur), 0) AS eur
                       FROM finished x LEFT JOIN paid p ON p.id = x.id
                      WHERE x.version = r.version AND x.day BETWEEN r.r_from AND r.r_to) f
 WHERE r.r_from <= r.r_to
 ORDER BY r.r_from DESC, r.version;`;

/** Pay to start's two pages, step by step (switched off on 27 Nov 2026). */
const Q_PAY_FIRST = `-- Each pay-to-start page's steps over the range, a row each: 'full' (/sexual-archetype,
-- €29.99) and 'pre' (/sexual-archetype/initial, €1.99). Test purchases, the team's and our own
-- probes are left out. The pages ran from 22 Oct 2026 until pay to start was switched off on
-- 27 Nov 2026 (05:59 Berlin): a range ending before 22 Oct has no row.
WITH b AS (
  SELECT (:from::date::timestamp AT TIME ZONE 'Europe/Berlin') AS since_ts,
         ((:to::date + 1)::timestamp AT TIME ZONE 'Europe/Berlin') AS until_ts
),
pages (offer, page) AS (VALUES ('full', '/sexual-archetype · €29.99'),
                               ('pre', '/sexual-archetype/initial · €1.99')),
buy AS (
  SELECT p.* FROM prepaid_report_access p
   WHERE p.offer IN ('full', 'pre') AND NOT coalesce(p.is_test, false)
     AND NOT coalesce(p.customer_email ~* '@loveiq\\.org$', false)
     AND coalesce(lower(trim(CASE WHEN pg_input_is_valid(p.utm_tracker, 'jsonb')
                                  THEN p.utm_tracker::jsonb->>'utm_source' END)), '') NOT IN ${PROBES}
     AND NOT EXISTS (SELECT 1 FROM survey_submission s JOIN ap_team_user t ON t.id = s.user_id
                      WHERE s.id = p.consumed_submission_id)
)
SELECT pg.page,
  -- the page's visitors, counted apart by page from 24 Oct 2026
  (SELECT count(*) FROM funnel_event
    WHERE event_type = 'unique_visitor' AND landing_variant = 'pay_to_start' AND offer = pg.offer
      AND day BETWEEN :from AND :to
      AND coalesce(lower(trim(utm_source)), '') NOT IN ${PROBES}) AS visitors,
  -- a checkout opened, or paid, in the range
  (SELECT count(*) FROM buy, b
    WHERE buy.offer = pg.offer
      AND ((buy.created_at >= b.since_ts AND buy.created_at < b.until_ts)
           OR (buy.paid_at >= b.since_ts AND buy.paid_at < b.until_ts))) AS started_checkout,
  -- paid more than EUR 0 in the range, and kept (not refunded)
  (SELECT count(*) FROM buy, b
    WHERE buy.offer = pg.offer AND buy.paid_at >= b.since_ts AND buy.paid_at < b.until_ts
      AND buy.status = 'succeeded' AND coalesce(buy.amount_cents, 0) > 0) AS paid,
  -- of those who paid (as above), those who started the survey: a saved answer stamped the
  -- purchase (from 28 Oct 2026), or a finished survey claimed it
  (SELECT count(*) FROM buy, b
    WHERE buy.offer = pg.offer AND buy.paid_at >= b.since_ts AND buy.paid_at < b.until_ts
      AND buy.status = 'succeeded' AND coalesce(buy.amount_cents, 0) > 0
      AND (buy.survey_started_at IS NOT NULL OR buy.consumed_submission_id IS NOT NULL)) AS started_survey,
  -- of those who paid (as above), the share who then finished the survey
  (SELECT round(100.0 * count(*) FILTER (WHERE s.id IS NOT NULL) / nullif(count(*), 0))
     FROM buy
     LEFT JOIN survey_submission s ON s.id = buy.consumed_submission_id AND s.status = 'completed', b
    WHERE buy.offer = pg.offer AND buy.paid_at >= b.since_ts AND buy.paid_at < b.until_ts
      AND buy.status = 'succeeded' AND coalesce(buy.amount_cents, 0) > 0) AS paid_to_completed_pct
  FROM pages pg
 WHERE :to >= DATE '2026-10-22'
 ORDER BY pg.offer;`;

const T_PREPAID: FieldTable = {
  source: "production",
  table: "prepaid_report_access",
  columns:
    "offer, status, amount_cents, created_at, paid_at, consumed_submission_id, survey_started_at, is_test, customer_email, utm_tracker",
  filters: "Period (created_at, paid_at; Berlin days). Nothing else: all traffic.",
  watch:
    "A checkout left unpaid is bound to the survey too: only a completed purchase (paid, kept or refunded) is a buyer.",
};
const T_PTS_VISITS: FieldTable = {
  source: "production",
  table: "funnel_event",
  columns:
    "event_type (unique_visitor), landing_variant ('pay_to_start'), offer ('full' or 'pre'), day, utm_source",
  filters: "Period, by day (Berlin). Nothing else: all traffic.",
  watch:
    "The two pages are counted apart from 24 Oct 2026 (offer); earlier visits to them are in neither page's figure, and an offer that sold on such a day has no rate per visit.",
};

/** PostHog's range and the team left out, as every PostHog figure on the page reads them. */
const PH_RANGE = `properties.$host = 'www.loveiq.org'
    AND timestamp >= toDateTime(':from 00:00:00', 'Europe/Berlin')
    AND timestamp < toDateTime(':to 00:00:00', 'Europe/Berlin') + INTERVAL 1 DAY
    AND person_id NOT IN (SELECT person_id FROM events WHERE $session_id IN :team_visits)`;

/**
 * A PostHog row's version: each landing test run's own, by the day it happened (none between
 * #6's last day and #10's first, nor on 26 Nov 2026, the day C took B's half: #10 stops on B's
 * last whole day and #12 starts the day after, nor between #12's last day and the running test's
 * first), and only for that run's own versions. The running test's other versions (lp_skipped and
 * lp_wizard_skipped) open the page only on the way back from the survey, so they have no row here,
 * as on the page.
 */
const PH_RUN = (
  at: string
) => `multiIf(${at} >= toDateTime('${LANDING_TEST_START_DAY}', 'Europe/Berlin'), '#${LANDING_TEST_ID}',
                    ${at} >= toDateTime('${addDays(LANDING_PAIN_POINT_C_LAST_DAY, 1)}', 'Europe/Berlin'), '',
                    ${at} >= toDateTime('${LANDING_PAIN_POINT_C_START_DAY}', 'Europe/Berlin'), '#12',
                    ${at} >= toDateTime('${addDays(LANDING_PAIN_POINT_LAST_DAY, 1)}', 'Europe/Berlin'), '',
                    ${at} >= toDateTime('${LANDING_PAIN_POINT_START_DAY}', 'Europe/Berlin'), '#10',
                    ${at} >= toDateTime('${addDays(LANDING_HERO_LAST_DAY, 1)}', 'Europe/Berlin'), '',
                    ${at} >= toDateTime('${LANDING_HERO_RESTART_DAY}', 'Europe/Berlin'), '#6',
                    ${at} >= toDateTime('${LANDING_HERO_VIDEO_LAUNCH_DAY}', 'Europe/Berlin'), '#6 run 1', '')`;
const PH_VERSION = `arrayJoin([if((run = '#${LANDING_TEST_ID}' AND arm = 'lp_shown')
                             OR (run = '#12' AND arm IN ('video', 'pain_point_c'))
                             OR (run = '#10' AND arm IN ('video', 'pain_point'))
                             OR (run IN ('#6', '#6 run 1') AND arm IN ('white_card', 'white_video')),
                          concat(run, ' · ', arm), ''), 'All landing pages'])`;

const Q_PH_VISITS = `-- PostHog's visits that saw the landing page: per version of each run of the landing test
-- (the table's rows, over the run's days inside the range), and every one of them over the
-- whole range ("All landing pages"). The team's own people are left out.
SELECT version,
       count() AS visits,
       countIf(clicks = 0 AND ctas = 0 AND other_pages = 0) AS bounced,
       round(100 * bounced / visits, 1) AS bounce_pct,
       countIf(ctas > 0) AS clicked_cta,
       round(100 * clicked_cta / visits, 1) AS cta_pct
FROM (
  SELECT clicks, ctas, other_pages, ${PH_VERSION} AS version
  FROM (
    SELECT $session_id AS visit,
           argMax(properties.landing_variant, timestamp) AS arm,
           ${PH_RUN("min(timestamp)")} AS run,
           -- clicks on the page; the cookie banner's own buttons don't count
           countIf(event = '$autocapture' AND NOT match(elements_chain, '(^|[^a-zA-Z-])(cky-|liq-consent)')) AS clicks,
           countIf(event = 'cta_click') AS ctas,
           countIf(event = '$pageview' AND properties.$pathname != '/') AS other_pages,
           countIf(event = 'landing_page_view') AS landings
    FROM events
    WHERE ${PH_RANGE}
    GROUP BY visit
    HAVING landings > 0
  )
)
WHERE version != ''
GROUP BY version
ORDER BY version
LIMIT 20`;

const Q_PH_VIEWS = `-- Views of the landing page that ended (the visitor left, or opened the next page, which
-- records how long the page was open and how far down it was scrolled): per version of each
-- run, and all of them ("All landing pages"), as for Bounce.
SELECT version,
       count() AS views,
       quantile(0.5)(secs) AS median_seconds,
       round(100 * countIf(scrolled >= 0.25) / views, 1) AS scrolled_25_pct,
       round(100 * countIf(scrolled >= 0.5) / views, 1) AS scrolled_50_pct,
       round(100 * countIf(scrolled >= 0.75) / views, 1) AS scrolled_75_pct,
       round(100 * countIf(scrolled >= 0.99) / views, 1) AS scrolled_100_pct
FROM (
  SELECT secs, scrolled, ${PH_VERSION} AS version
  FROM (
    SELECT properties.$prev_pageview_duration AS secs,
           properties.$prev_pageview_max_scroll_percentage AS scrolled,
           properties.landing_variant AS arm,
           ${PH_RUN("timestamp")} AS run
    FROM events
    WHERE event IN ('$pageleave', '$pageview') AND properties.$prev_pageview_pathname = '/'
      AND ${PH_RANGE}
  )
)
WHERE version != ''
GROUP BY version
ORDER BY version
LIMIT 20`;

/**
 * Everyone who ever forced a version with ?variant= in the address: the override re-stamps the
 * version's cookie, so their later visits are forced too, with nothing in the address to tell.
 */
const PH_NOT_FORCED = `person_id NOT IN (SELECT person_id FROM events
                          WHERE properties.$host = 'www.loveiq.org'
                            AND timestamp >= toDateTime('2026-08-23 00:00:00', 'UTC')
                            AND match(toString(properties.$current_url), '[?&]variant='))`;

/** The hero video block's query: run read-only for 14 – 28 Oct 2026 on 29 Oct, 8 of 364 started. */
const Q_PH_VIDEO = `-- The video page's presenter video (#6's version B, white_video; the control, A, of #10 and
-- #12, video), step by step: the people
-- PostHog recorded at each step in the range, and each step's share of the people who saw it
-- (half of its box on screen). Read from 13 Oct 2026, the first whole day PostHog recorded who
-- saw it. The team's own people are left out, and so is anyone who ever forced a version with
-- ?variant= in the address: it sticks to their later visits.
SELECT saw,
       tapped_play, round(100 * tapped_play / nullIf(saw, 0), 1) AS tapped_play_pct,
       started, round(100 * started / nullIf(saw, 0), 1) AS started_pct,
       reached_25, round(100 * reached_25 / nullIf(saw, 0), 1) AS reached_25_pct,
       reached_50, round(100 * reached_50 / nullIf(saw, 0), 1) AS reached_50_pct,
       reached_75, round(100 * reached_75 / nullIf(saw, 0), 1) AS reached_75_pct,
       finished, round(100 * finished / nullIf(saw, 0), 1) AS finished_pct,
       failed_start, round(100 * failed_start / nullIf(saw, 0), 1) AS failed_start_pct
FROM (
  SELECT uniqExactIf(person_id, event = 'cta_seen' AND properties.cta = 'hero_video') AS saw,
         -- recorded from 5 Nov 2026: none on the days before
         uniqExactIf(person_id, event = 'hero_video_tap') AS tapped_play,
         uniqExactIf(person_id, event = 'hero_video_play') AS started,
         uniqExactIf(person_id, event = 'hero_video_progress' AND properties.percent = 25) AS reached_25,
         uniqExactIf(person_id, event = 'hero_video_progress' AND properties.percent = 50) AS reached_50,
         uniqExactIf(person_id, event = 'hero_video_progress' AND properties.percent = 75) AS reached_75,
         uniqExactIf(person_id, event = 'hero_video_complete') AS finished,
         -- the film's own: the muted loop the page used to have sent 'preview' errors, no tap's;
         -- and only people whose film never started (a tap again that played is a start)
         uniqExactIf(person_id, event = 'hero_video_error' AND properties.video = 'full'
           AND person_id NOT IN (SELECT person_id FROM events WHERE event = 'hero_video_play'
             AND ${PH_RANGE})) AS failed_start
  FROM events
  WHERE event IN ('cta_seen', 'hero_video_tap', 'hero_video_play', 'hero_video_progress',
                  'hero_video_complete', 'hero_video_error')
    AND ${PH_RANGE}
    AND timestamp >= toDateTime('2026-10-13 00:00:00', 'Europe/Berlin')
    -- the video page's hero alone: the pain-point pages (pain_point, pain_point_c) play the same
    -- film in a card
    AND properties.landing_variant IN ('white_video', 'video')
    AND ${PH_NOT_FORCED}
)`;

const ALL_TRAFFIC =
  "Nothing else: this page reads all traffic (source, device, tier and visitor are fixed). Under the Funnel filter's Free survey, surveys bought before they were taken (pay to start) are left out with their money.";

const T_VISITS: FieldTable = {
  source: "production",
  table: "funnel_event",
  columns:
    "event_type (unique_visitor), day, utm_source, landing_variant (pay to start's pages are left out: its own page counts them)",
  filters: `Period, by day (Berlin). ${ALL_TRAFFIC}`,
  watch:
    "One row per browser per day, on any page of the site (the landing page, the survey, a report). Our test runs are left out by their utm_source.",
};
const T_VISITS_ARM: FieldTable = {
  ...T_VISITS,
  columns: "event_type (unique_visitor), day, landing_variant, utm_source",
  filters: `The test's days inside the period, by day (Berlin), and the version (landing_variant). ${ALL_TRAFFIC}`,
  watch:
    "One row per browser per day, on any page, in the version its cookie holds. Our test runs are left out by their utm_source.",
};
const T_STEPS: FieldTable = {
  source: "production",
  table: "survey_behavior_event",
  columns: "session_id, created_at, answered, direction, client_ip",
  filters: `Period, by the run's first record (Berlin day). ${ALL_TRAFFIC}`,
  watch:
    "Holds everyone's survey steps from 18 Sep 2026; before, only those of people who accepted cookies.",
};
const T_DRAFTS: FieldTable = {
  source: "production",
  table: "survey_partial_save",
  columns:
    "session_id, started_at, saved_at, current_index, utm_tracker (landing_variant), client_ip",
  filters: `Period, by the run's first record (Berlin day). ${ALL_TRAFFIC}`,
  watch:
    "Drafts of unfinished surveys are deleted after 30 days: an older unfinished start keeps no source or landing version.",
};
const T_SUBS: FieldTable = {
  source: "production",
  table: "survey_submission",
  columns: "id, session_id, status, start_date_time, created_date_time, user_id, utm_tracker",
  filters: `Period: a finished survey by created_date_time, a start by the run's first record (Berlin days). ${ALL_TRAFFIC}`,
};
const T_USERS: FieldTable = {
  source: "production",
  table: "ap_team_user",
  columns:
    "id (the team's own accounts: an @loveiq.org address, or one that used the team's test code)",
  filters: "None: it only tells the team's accounts apart.",
};
const T_PAYMENTS: FieldTable = {
  source: "production",
  table: "payment",
  columns:
    "amount, status, is_test, metadata (plan), payment_date_time, created_date_time, personal_report_id",
  filters: `Period, by the Berlin day it was paid (payment_date_time, else the row's created_date_time) for revenue in the range; any day for what a finished survey bought. ${ALL_TRAFFIC}`,
  watch:
    "Real payments over €0 only (succeeded, not is_test). A fully refunded payment turns 'refunded' and drops out; a partial refund is not taken off.",
};
const T_REPORTS: FieldTable = {
  source: "production",
  table: "personal_report",
  columns: "id, survey_submission_id",
  filters: "None: it links a payment to its finished survey.",
};
const T_PH_VISITS: FieldTable = {
  source: "posthog",
  table: "events",
  columns:
    "event (landing_page_view, cta_click, $autocapture, $pageview), timestamp, $session_id, person_id, properties.landing_variant, properties.$pathname, elements_chain",
  filters: `Period, by timestamp (Berlin days); a version's row reads its test's days. ${ALL_TRAFFIC}`,
  watch:
    "PostHog records only part of the visits: nearly every Google Ads visit, far fewer of the rest (blockers, declined cookies). Its version tag is reliable from 7 Oct 2026.",
};
const T_PH_VIEWS: FieldTable = {
  ...T_PH_VISITS,
  columns:
    "event ($pageleave, $pageview), timestamp, person_id, properties.$prev_pageview_pathname, $prev_pageview_duration, $prev_pageview_max_scroll_percentage, landing_variant",
};
const T_PH_VIDEO: FieldTable = {
  source: "posthog",
  table: "events",
  columns:
    "event (cta_seen, hero_video_tap, hero_video_play, hero_video_progress, hero_video_complete, hero_video_error), properties.cta, properties.percent, properties.video, properties.landing_variant, timestamp, person_id, $session_id, properties.$host, properties.$current_url",
  filters:
    "Period, by timestamp (Berlin days), from 13 Oct 2026 at the earliest, and the video page's versions (white_video, video). Nothing else: source, device, tier and visitor are fixed on this page, and the Funnel filter doesn't reach it.",
  watch:
    "The video page has the film in its hero: #6's version B (white_video), then the control, A, of #10 and #12 (video). The pain-point pages (pain_point, pain_point_c) play the same film in a card lower down, with the same events: left out here. A person counts once in the range, however often they came back.",
};

const PER_VISIT = "per visit (a browser counts once a day)";
const POSTHOG_PART =
  "From PostHog, which records only part of the visits: nearly every Google Ads visit, far fewer of the rest (about a third of all visits lately).";
const UNDER_30 = "A version shows no figure where PostHog saw fewer than 30 of its visits.";
const STARTS_GAP =
  "Survey starts before 18 Sep 2026 are incomplete once their drafts are cleared (30 days on): blank for a range that starts earlier, and “No comparison: earlier starts incomplete” while the period before does.";
const LEFT_OUT = "The team's own surveys and our test runs are left out.";
const PF_RULES =
  "The page's own figure, all traffic; the query gives a row for each page. Test purchases, the team's and our probes are left out. The pages ran from 22 Oct 2026 until pay to start was switched off on 27 Nov 2026: a range ending before 22 Oct is blank, a range starting after 27 Nov has no section, and the Free survey filter leaves pay to start out.";
const SALES_RULES =
  "A fully refunded sale drops out, a partial refund isn't taken off; test payments and €0 unlocks are never revenue.";

const SCROLL_KEYS = [
  "landing.scroll-25",
  "landing.scroll-50",
  "landing.scroll-75",
  "landing.scroll-100",
];

/** What every hero video figure counts, reads and leaves out. */
const VIDEO_PEOPLE =
  "People, not visits: PostHog's person, counted once in the range however often they came back. From PostHog, which records only part of the visits: nearly every Google Ads visit, far fewer of the rest.";
const VIDEO_FROM =
  "Read from 13 Oct 2026, the first whole day PostHog recorded who saw the video: a range starting earlier is read from then.";
const VIDEO_LEFT_OUT =
  "The team's own people are left out, and so is anyone who ever forced a version with ?variant= in the address: the override sticks to their later visits.";
const VIDEO_BOTS =
  "About 11% of the video page's visitors looked like bots when it was #6's version B (no click at all, on Linux and Chrome; 14–28 Oct 2026): those among the people who saw the video never play it, so every share here reads a little low.";
const VIDEO_WATCH = `${VIDEO_PEOPLE} ${VIDEO_FROM} ${VIDEO_LEFT_OUT} ${VIDEO_BOTS}`;

/** Every hero video card's table and query: the block reads all its steps at once. */
const VIDEO_SOURCE: Pick<FieldDef, "tables" | "query"> = {
  tables: [T_PH_VIDEO],
  query: { lang: "HogQL", text: Q_PH_VIDEO },
};

const VIDEO_QUARTERS = ["landing.video-25", "landing.video-50", "landing.video-75"];

/** The video's quarter marks, each its own row. */
function reached(pct: 25 | 50 | 75, how: string): FieldDef {
  return {
    label: `Reached ${pct}%`,
    what: `The share of the people who saw the presenter video who watched at least ${how} of it. With the quarters after it, it shows how long the video holds the people who start it.`,
    good: "up",
    stat: "Share",
    per: "per person PostHog recorded",
    formula: {
      num: `People who reached ${pct}% (hero_video_progress)`,
      den: "People who saw the video",
      mult: "× 100",
    },
    caveat: `A person counts once, whichever of their watches passed ${pct}%: a replay is the same person. Its share of the people whose film started is in the row's read-out. ${VIDEO_WATCH}`,
    ...VIDEO_SOURCE,
    related: [
      ...VIDEO_QUARTERS.filter((k) => k !== `landing.video-${pct}`),
      "landing.video-finished",
    ],
  };
}

/** The engagement table's four scroll columns, each its own depth. */
function scroll(pct: 25 | 50 | 75 | 100, how: string, at: string): FieldDef {
  return {
    label: `Scroll depth reached · ${pct}%`,
    what: `The share of the landing page's views scrolled ${how} before the visitor left or opened the next page. It shows how much of the page people see.`,
    good: "up",
    stat: "Share",
    per: "per view of the landing page",
    formula: {
      num: `Views scrolled at least ${at} down`,
      den: "Views of the landing page that ended",
      mult: "× 100",
    },
    caveat: `${POSTHOG_PART} A view counts once it ends: the visitor leaves, or opens the next page. ${UNDER_30} The All landing pages row is every view in the range, all versions together.`,
    tables: [T_PH_VIEWS],
    query: { lang: "HogQL", text: Q_PH_VIEWS },
    related: [...SCROLL_KEYS.filter((k) => k !== `landing.scroll-${pct}`), "landing.median-time"],
  };
}

/**
 * The Cookie banner section: our own banner's answers on loveiq.org (4 Dec 2026, in CookieYes's
 * place), from cookie_consent_log as ap_cookie_consent reads it.
 */
const T_COOKIES: FieldTable = {
  source: "production",
  table: "cookie_consent_log",
  columns:
    "id, site, consent_id, choice (accept_all, reject_all, custom), analytics, advertisement, created_at",
  filters:
    "Period, by created_at (Berlin day), and the site (loveiq.org). Nothing else: an answer carries no source, device, tier, visitor or funnel, so those filters don't reach it.",
  watch:
    "One row per answer: a browser's first, then each change made later in Cookie settings, told apart by the id in the browser's consent cookie (consent_id). No IP address and no user agent. Written by /api/consent, which skips our probes.",
};

const COOKIE_RULES =
  "Counted from 4 Dec 2026, when our own banner replaced CookieYes. CookieYes's answers weren't brought over, and a visitor who answered it keeps that answer and isn't asked again: they count only if they answer again in Cookie settings, and that answer is then their first. Our probes aren't recorded; the team's own answers can't be told apart, so they're in. loveiq.org only: the banners of novutalent.com and appliedpsychometrics.org write to the same table.";

const Q_COOKIES = `-- The cookie banner on loveiq.org: first answers, their choices and what they allowed, and the
-- later answers (Cookie settings). A browser's first answer is its first row (consent_id), so
-- its later answers count apart and the shares are of browsers, not of clicks.
WITH ranked AS (
  SELECT choice, analytics, advertisement,
         (created_at AT TIME ZONE 'Europe/Berlin')::date AS day,
         row_number() OVER (PARTITION BY consent_id ORDER BY id) = 1 AS first
    FROM cookie_consent_log
   WHERE site = 'loveiq.org'
)
SELECT count(*) FILTER (WHERE first) AS answers,
       round(100.0 * count(*) FILTER (WHERE first AND choice = 'accept_all')
             / nullif(count(*) FILTER (WHERE first), 0), 1) AS accept_all_pct,
       round(100.0 * count(*) FILTER (WHERE first AND choice = 'reject_all')
             / nullif(count(*) FILTER (WHERE first), 0), 1) AS reject_all_pct,
       round(100.0 * count(*) FILTER (WHERE first AND choice = 'custom')
             / nullif(count(*) FILTER (WHERE first), 0), 1) AS own_choice_pct,
       round(100.0 * count(*) FILTER (WHERE first AND analytics)
             / nullif(count(*) FILTER (WHERE first), 0), 1) AS analytics_allowed_pct,
       round(100.0 * count(*) FILTER (WHERE first AND advertisement)
             / nullif(count(*) FILTER (WHERE first), 0), 1) AS ads_allowed_pct,
       count(*) FILTER (WHERE NOT first) AS later_changes
  FROM ranked
 WHERE day BETWEEN :from AND :to;`;

const COOKIE_SOURCE: Pick<FieldDef, "tables" | "query"> = {
  tables: [T_COOKIES],
  query: { lang: "SQL", text: Q_COOKIES },
};

const COOKIE_PER = "per browser, its first answer";

/** The banner's reach: PostHog's people who saw it, and of them who answered and accepted all. */
const T_PH_COOKIE: FieldTable = {
  source: "posthog",
  table: "events",
  columns:
    "event (consent_banner_shown, consent_banner_answer), properties.choice, timestamp, person_id, properties.$host",
  filters:
    "Period, by timestamp (Berlin days), on loveiq.org. Nothing else: the banner's events carry no source, device, tier or funnel, so those filters don't reach them.",
  watch:
    "PostHog records only part of the visits (nearly every Google Ads one, fewer of the rest: blockers, bots it drops). A person counts once in the range, on the day they first saw the banner.",
};

const Q_PH_COOKIE = `-- The cookie banner's reach on loveiq.org: the people who saw it, and of them who answered it
-- and who chose Accept all, by the Berlin day they first saw it. The team's own people are left
-- out.
SELECT toDate(toTimeZone(first_shown, 'Europe/Berlin')) AS day,
       count() AS shown, countIf(answered) AS answered, countIf(accepted) AS accepted
FROM (
  SELECT person_id,
         minIf(timestamp, event = 'consent_banner_shown') AS first_shown,
         countIf(event = 'consent_banner_shown') > 0 AS saw,
         countIf(event = 'consent_banner_answer') > 0 AS answered,
         countIf(event = 'consent_banner_answer' AND properties.choice = 'accept_all') > 0 AS accepted
  FROM events
  WHERE event IN ('consent_banner_shown', 'consent_banner_answer')
    AND ${PH_RANGE}
  GROUP BY person_id
)
WHERE saw
GROUP BY day
ORDER BY day`;

const COOKIE_REACH_SOURCE: Pick<FieldDef, "tables" | "query"> = {
  tables: [T_PH_COOKIE],
  query: { lang: "HogQL", text: Q_PH_COOKIE },
};

const COOKIE_REACH_PER = "per person PostHog recorded";

const COOKIE_REACH_RULES =
  "Recorded from 20:20 on 4 Dec 2026 (Berlin), when the banner began telling PostHog it came up and how it was answered, so that day is only part of one. The team's own people are left out. A visitor who answered CookieYes before isn't asked again, so isn't counted here.";

/** One of the section's shares of the first answers. */
function cookieShare(label: string, what: string, num: string, related: string[]): FieldDef {
  return {
    label,
    what,
    stat: "Share",
    per: COOKIE_PER,
    formula: { num, den: "First answers", mult: "× 100" },
    caveat: COOKIE_RULES,
    ...COOKIE_SOURCE,
    related,
  };
}

export const fields: FieldRegistry = {
  "landing.start-cvr": {
    label: "Survey start CVR",
    what: "The share of visits that started the survey, that is answered at least its first question. It shows how well the site turns visitors into survey takers.",
    good: "up",
    stat: "Share",
    per: PER_VISIT,
    formula: { num: "Survey starts", den: "Visits", mult: "× 100" },
    caveat: `Visits are our own visit log: one per browser per day on any page of the site, so a visitor who comes back on another day counts again. ${STARTS_GAP} The team's own runs (their accounts, and unfinished runs from the networks their surveys came from) and our test runs are left out.`,
    tables: [T_VISITS, T_STEPS, T_DRAFTS, T_SUBS, T_USERS],
    query: { lang: "SQL", text: Q_START_CVR },
    related: ["landing.complete-cvr", "landing.arm-start-cvr", "landing.rev-visit"],
  },
  "landing.complete-cvr": {
    label: "Survey complete CVR",
    what: "Finished surveys for every survey started in the range. It shows how many of the people who begin the survey see it through to their free report.",
    good: "up",
    stat: "Share",
    per: "per survey start",
    formula: { num: "Finished surveys", den: "Survey starts", mult: "× 100" },
    caveat: `A finished survey counts on the day it was sent, a start on the day it began, so a survey begun just before the range and finished in it counts only as finished. ${STARTS_GAP} ${LEFT_OUT}`,
    tables: [T_SUBS, T_STEPS, T_DRAFTS, T_USERS],
    query: { lang: "SQL", text: Q_COMPLETE_CVR },
    related: ["landing.start-cvr", "landing.full-cvr", "landing.arm-submit-cvr"],
  },
  "landing.pf-visitors": {
    label: "Visitors",
    what: "Visitors to the pay-to-start page in the range: the top of its funnel.",
    stat: "Count",
    per: "per visitor-day (a visitor counts once a day)",
    formula: { num: "The page's visitors each day, added up over the range" },
    caveat: `${PF_RULES} Counted apart by page from 24 Oct 2026.`,
    tables: [T_PTS_VISITS],
    query: { lang: "SQL", text: Q_PAY_FIRST },
    related: ["landing.pf-v2p", "landing.pf-checkout"],
  },
  "landing.pf-checkout": {
    label: "Started checkout",
    what: "Checkouts opened on the page in the range: people who pressed to pay.",
    stat: "Count",
    per: "per checkout",
    formula: { num: "The page's checkouts opened, or paid, in the range" },
    caveat: `${PF_RULES} A checkout reopened later keeps its first day, so one paid in the range counts too.`,
    tables: [T_PREPAID],
    query: { lang: "SQL", text: Q_PAY_FIRST },
    related: ["landing.pf-paid", "landing.pf-visitors"],
  },
  "landing.pf-paid": {
    label: "Paid",
    what: "Purchases on the page paid in the range and kept: the page's price paid, not refunded.",
    good: "up",
    stat: "Count",
    per: "per purchase",
    formula: { num: "Purchases paid in the range, above €0, not refunded" },
    caveat: `${PF_RULES} A 100% code's €0 purchase is no sale here.`,
    tables: [T_PREPAID],
    query: { lang: "SQL", text: Q_PAY_FIRST },
    related: ["landing.pf-v2p", "landing.pf-p2c"],
  },
  "landing.pf-v2p": {
    label: "Visitor → paid",
    what: "The share of the page's visitors who paid: its conversion, before anyone has taken the survey.",
    good: "up",
    stat: "Share",
    per: "per visitor-day",
    formula: { num: "Paid", den: "Visitors", mult: "× 100" },
    caveat: `${PF_RULES} Blank when the page sold on a day its visitors weren't counted apart yet.`,
    tables: [T_PTS_VISITS, T_PREPAID],
    query: { lang: "SQL", text: Q_PAY_FIRST },
    related: ["landing.pf-paid", "landing.pf-visitors"],
  },
  "landing.pf-started": {
    label: "Started survey",
    what: "Of the page's buyers who paid and kept their purchase, those who started the survey it unlocks.",
    good: "up",
    stat: "Count",
    per: "per purchase",
    formula: { num: "Paid purchases whose survey saved an answer, or was finished" },
    caveat: `${PF_RULES} A buyer's first saved answer stamps the purchase from 28 Oct 2026 (survey_started_at); before then only a finished survey shows a start, so a range with a paying buyer from before who hasn't finished is blank.`,
    tables: [T_PREPAID],
    query: { lang: "SQL", text: Q_PAY_FIRST },
    related: ["landing.pf-paid", "landing.pf-p2c"],
  },
  "landing.pf-p2c": {
    label: "Paid → completed",
    what: "Of the page's buyers who paid and kept their purchase, the share who then finished the survey it unlocks.",
    good: "up",
    stat: "Share",
    per: "per purchase",
    formula: { num: "Paid purchases whose survey was finished", den: "Paid", mult: "× 100" },
    caveat: `${PF_RULES} Paid purchases only (above €0, not refunded), so it is a share of Paid: a 100% code's €0 buyer isn't in it. A buyer who hasn't taken the survey yet may still finish it, so a recent range reads low.`,
    tables: [T_PREPAID, T_SUBS],
    query: { lang: "SQL", text: Q_PAY_FIRST },
    related: ["landing.pf-paid", "landing.pf-checkout"],
  },
  "landing.pre-cvr": {
    label: "Pre-unlock CVR",
    what: "The share of the range's finished surveys whose Core Archetype was pre-unlocked (the Initial plan, paid above €0), so far.",
    good: "up",
    stat: "Share",
    per: "per finished survey",
    formula: {
      num: "Finished surveys that bought the Initial plan",
      den: "Finished surveys",
      mult: "× 100",
    },
    caveat: `Sold from the evening of 22 Oct 2026, so counted from 23 Oct, its first whole day. Pay to start's €1.99 page sold it until pay to start was switched off on 27 Nov 2026. After the survey, the pre-unlock page has sold it since 27 Oct 2026: the €1.99 page at first, then Choose your price (for half the readers from 26 Nov 2026, for everyone from 9 Dec 2026), where the reader picks the price. A €0 choice and the €0 gift are no pre-unlock. A range starting before 23 Oct is blank, never 0%, and a period before that starts earlier gives no comparison. It counts the range's own finishers, whenever they bought. ${LEFT_OUT}`,
    tables: [T_SUBS, T_PAYMENTS, T_USERS],
    query: { lang: "SQL", text: Q_PRE_CVR },
    related: ["landing.full-cvr", "landing.arm-pre-cvr"],
  },
  "landing.full-cvr": {
    label: "Full-unlock CVR",
    what: "The share of the range's finished surveys whose person has bought a full unlock (Full, Full All or Core) so far. It shows how well the free report and its paywall sell the full report.",
    good: "up",
    stat: "Share",
    per: "per finished survey",
    formula: {
      num: "Finished surveys with a full unlock bought",
      den: "Finished surveys",
      mult: "× 100",
    },
    caveat: `Counts the range's finishers whenever they paid, so a recent range still grows as people buy; the period before is read at the same age. A sale in the range to someone who finished earlier isn't counted here (it is in Revenue / visitor). An upgrade from Essentials counts. Test payments and €0 unlocks never count. ${LEFT_OUT}`,
    tables: [T_SUBS, T_PAYMENTS, T_REPORTS, T_USERS],
    query: { lang: "SQL", text: Q_FULL_CVR },
    related: ["landing.pre-cvr", "landing.rev-sub", "landing.arm-full-cvr"],
  },
  "landing.rev-visit": {
    label: "Revenue / visitor",
    what: "The money taken in the range for every visit. It puts how many visitors buy and what they pay into one number, so periods can be compared fairly.",
    good: "up",
    stat: "Average",
    per: PER_VISIT,
    formula: { num: "Revenue (sales paid in the range)", den: "Visits" },
    caveat: `Visitors here are visits: the visit log counts a browser once a day (the count Survey start CVR divides by), so a visitor who comes back on another day counts again; it isn't people over the whole range. Revenue is every sale paid in the range, by the payment's day, including sales to people who finished earlier. ${SALES_RULES} ${LEFT_OUT}`,
    tables: [T_PAYMENTS, T_REPORTS, T_SUBS, T_VISITS, T_USERS],
    query: { lang: "SQL", text: Q_REV_VISIT },
    related: ["landing.rev-sub", "landing.start-cvr", "landing.arm-rev-visit"],
  },
  "landing.rev-sub": {
    label: "Revenue / survey complete",
    what: "The money taken in the range for every survey finished in it. It shows what a finished survey is worth.",
    good: "up",
    stat: "Average",
    per: "per finished survey",
    formula: { num: "Revenue (sales paid in the range)", den: "Finished surveys" },
    caveat: `Revenue is by the payment's day and includes sales to people who finished before the range, so it isn't only what these finishers paid. ${SALES_RULES} ${LEFT_OUT}`,
    tables: [T_PAYMENTS, T_REPORTS, T_SUBS, T_USERS],
    query: { lang: "SQL", text: Q_REV_SUB },
    related: ["landing.rev-visit", "landing.full-cvr", "landing.complete-cvr"],
  },
  "landing.visits": {
    label: "Visits",
    what: "Visits from browsers that were given this version of the landing page, over the test's days in the range. Every other figure of the version is divided by it.",
    stat: "Count",
    per: PER_VISIT,
    formula: { num: "Visits of this version" },
    caveat:
      "Our own visit log: one per browser per day on any page, in the version its cookie holds, so a visitor who comes back on another day counts again. Only the test's days inside the range are read; a running test's last day is yesterday (today too in a range that runs through today). Our test runs are left out." +
      ` From ${BOTS_WIDENED_FROM} four more tools count as robots, not visitors: Google's URL inspection and research crawlers, Lighthouse and Claude-User. Each version's visits read slightly lower from that day, by about as much: those tools were given a version at random.` +
      ` ${REAL_PAGE_LOADS_NOTE}`,
    tables: [T_VISITS_ARM],
    query: { lang: "SQL", text: Q_ARMS },
    related: ["landing.arm-start-cvr", "landing.arm-submit-cvr", "landing.arm-rev-visit"],
  },
  "landing.arm-start-cvr": {
    label: "Start CVR",
    what: "The share of this version's visits that started the survey (answered at least its first question). It shows which version gets more visitors into the survey.",
    good: "up",
    stat: "Share",
    per: PER_VISIT,
    formula: {
      num: "Survey starts of this version",
      den: "Visits of this version",
      mult: "× 100",
    },
    caveat:
      "A start's version comes from its saved draft or its finished survey, which keep it from 20 Sep 2026; unfinished drafts are deleted after 30 days, so a test's days more than 30 days back show no start CVR. The team's runs and our test runs are left out.",
    tables: [T_VISITS_ARM, T_DRAFTS, T_SUBS, T_STEPS, T_USERS],
    query: { lang: "SQL", text: Q_ARMS },
    related: ["landing.start-cvr", "landing.visits", "landing.arm-submit-cvr"],
  },
  "landing.arm-submit-cvr": {
    label: "Submit CVR",
    what: "The share of this version's visits that ended in a finished survey over the test's days. It shows which version brings more people all the way to their free report.",
    good: "up",
    stat: "Share",
    per: PER_VISIT,
    formula: {
      num: "Finished surveys of this version",
      den: "Visits of this version",
      mult: "× 100",
    },
    caveat: `Per visit, not per start: the Survey complete CVR tile divides by starts. A finished survey's version is the one its browser held when it was sent. ${LEFT_OUT}`,
    tables: [T_SUBS, T_VISITS_ARM, T_USERS],
    query: { lang: "SQL", text: Q_ARMS },
    related: ["landing.complete-cvr", "landing.arm-start-cvr", "landing.visits"],
  },
  "landing.arm-pre-cvr": {
    label: "Pre-unlock CVR",
    what: "The share of this version's visits whose finished survey pre-unlocked its Core Archetype (the Initial plan, paid above €0), so far.",
    good: "up",
    stat: "Share",
    per: PER_VISIT,
    formula: {
      num: "Initial-plan buyers of this version",
      den: "Visits of this version",
      mult: "× 100",
    },
    caveat:
      "Per visit here; the Pre-unlock CVR tile is per finished survey. Blank for a test run whose days in the range reach back before 23 Oct 2026, the pre-unlock's first whole day on sale.",
    tables: [T_SUBS, T_VISITS_ARM, T_PAYMENTS],
    query: { lang: "SQL", text: Q_ARMS },
    related: ["landing.pre-cvr", "landing.arm-full-cvr"],
  },
  "landing.arm-full-cvr": {
    label: "Full-unlock CVR",
    what: "The share of this version's visits whose finished survey has bought a full unlock (Full, Full All or Core) so far. It shows which version sells more full reports.",
    good: "up",
    stat: "Share",
    per: PER_VISIT,
    formula: {
      num: "Finished surveys of this version with a full unlock bought",
      den: "Visits of this version",
      mult: "× 100",
    },
    caveat:
      "Per visit here; the Full-unlock CVR tile is per finished survey. Purchases count whenever they came, so a running test's figure still grows. Test payments, €0 unlocks and the team never count.",
    tables: [T_SUBS, T_PAYMENTS, T_REPORTS, T_VISITS_ARM],
    query: { lang: "SQL", text: Q_ARMS },
    related: ["landing.full-cvr", "landing.arm-rev-visit", "landing.visits"],
  },
  "landing.arm-rev-visit": {
    label: "€ / visit",
    what: "The money paid by the people this version brought, for every visit of this version. It compares the versions on what they earn.",
    good: "up",
    stat: "Average",
    per: PER_VISIT,
    formula: {
      num: "Revenue from this version's finished surveys (paid on any day)",
      den: "Visits of this version",
    },
    caveat: `What this version's finishers have paid so far, on any day: not the sales paid in the range (that is the Revenue / visitor tile). A running test's figure still grows as people buy. ${SALES_RULES}`,
    tables: [T_PAYMENTS, T_REPORTS, T_SUBS, T_VISITS_ARM],
    query: { lang: "SQL", text: Q_ARMS },
    related: ["landing.rev-visit", "landing.arm-full-cvr", "landing.visits"],
  },
  "landing.bounce": {
    label: "Bounce",
    what: "The share of PostHog's visits to the landing page that left without a click, a survey button or another page. Lower is better: fewer visitors leave without doing anything.",
    good: "down",
    stat: "Share",
    per: "per visit PostHog recorded",
    formula: {
      num: "Visits that left without a click",
      den: "Visits that saw the landing page",
      mult: "× 100",
    },
    caveat: `${POSTHOG_PART} ${UNDER_30} The version is PostHog's own tag (reliable from 7 Oct 2026). Clicks on the cookie banner don't count. The All landing pages row is every landing visit PostHog recorded in the range, all versions together.`,
    tables: [T_PH_VISITS],
    query: { lang: "HogQL", text: Q_PH_VISITS },
    related: ["landing.cta", "landing.median-time"],
  },
  "landing.median-time": {
    label: "Median time",
    what: "How long the typical view of the landing page lasts before the visitor leaves or opens the next page: half the views are shorter, half longer. In whole seconds.",
    good: "up",
    stat: "Median",
    per: "per view of the landing page",
    formula: { num: "The middle value of the views' seconds on the landing page" },
    caveat: `A median, not an average: a few tabs left open for a long time pull the average far up (about 7 times the median from 12 Nov to 11 Dec 2026), so the average is in the export only, each view counted up to 30 minutes. ${POSTHOG_PART} ${UNDER_30} The All landing pages row is the median of every view in the range, not an average of the versions.`,
    tables: [T_PH_VIEWS],
    query: { lang: "HogQL", text: Q_PH_VIEWS },
    related: ["landing.bounce", "landing.cta", "landing.scroll-50"],
  },
  "landing.cta": {
    label: "CTA clicks",
    what: "The share of PostHog's visits to the landing page that pressed a button to the survey. It shows how many visitors the page moves to act.",
    good: "up",
    stat: "Share",
    per: "per visit PostHog recorded",
    formula: {
      num: "Visits that pressed a survey button",
      den: "Visits that saw the landing page",
      mult: "× 100",
    },
    caveat: `A visit counts once, however many buttons it pressed. ${POSTHOG_PART} ${UNDER_30} The All landing pages row is every landing visit PostHog recorded in the range.`,
    tables: [T_PH_VISITS],
    query: { lang: "HogQL", text: Q_PH_VISITS },
    related: ["landing.bounce", "landing.arm-start-cvr"],
  },
  "landing.tests": {
    label: "Tests and variants",
    what: "Every landing test that ran in the range, its versions side by side: how many visits each got and how many of them started, finished and paid. It shows which version of the page brings more people through.",
    stat: "Count",
    per: "per visit (a browser counts once a day), per version of the page; its rates are shares of those visits",
    formula: {
      num: "Each version's visits, starts, finished surveys and sales",
      den: "That version's visits",
    },
    caveat: `Each test is read over its own days inside the range, and its versions are shaded against each other, never against another test's. A version's visits are those the visit log tagged with it. Under the table, each test's registry number and its state, dated: running since its first day, or ended or paused, with what became of it. ${LEFT_OUT} Bounce, CTA clicks, time and scroll are PostHog's, which sees only part of the visits.`,
    tables: [T_VISITS_ARM, T_STEPS, T_DRAFTS, T_SUBS, T_PAYMENTS],
    query: { lang: "SQL", text: Q_ARMS },
    related: ["landing.arm-start-cvr", "landing.engagement"],
  },
  "landing.engagement": {
    label: "Engagement per landing page",
    what: "How visitors behave on each version of the landing page: who leaves at once, who presses a survey button, how long a view lasts and how far down they scroll.",
    stat: "Share",
    per: "per visit PostHog recorded (its time column is a median, per view)",
    formula: {
      num: "Visits that bounced or pressed a survey button",
      den: "Visits PostHog recorded that saw the landing page",
    },
    caveat: `${POSTHOG_PART} ${UNDER_30} The All landing pages row is every landing visit PostHog recorded in the range, not an average of the versions. Time and scroll are read from the page's views, not its visits: the query below is the visits'; their own columns' cards hold the views' query.`,
    tables: [
      {
        ...T_PH_VISITS,
        columns: `${T_PH_VISITS.columns}; for the views: $pageleave, properties.$prev_pageview_pathname, $prev_pageview_duration, $prev_pageview_max_scroll_percentage`,
      },
    ],
    query: { lang: "HogQL", text: Q_PH_VISITS },
    related: ["landing.bounce", "landing.cta", "landing.median-time"],
  },
  "landing.scroll-25": scroll(25, "at least a quarter of the way down", "25%"),
  "landing.scroll-50": scroll(50, "at least half way down", "50%"),
  "landing.scroll-75": scroll(75, "at least three quarters of the way down", "75%"),
  "landing.scroll-100": scroll(100, "to the bottom (99% or more)", "99%"),
  "landing.hero-video": {
    label: "Hero video",
    what: "How far the people who saw the video page's presenter video (#6's version B; the control, A, of #10 and #12) got with it: how many tapped play, saw it start, reached each quarter and watched it to the end, and whose start failed. Each step is a share of the people who saw it.",
    stat: "Share",
    per: "per person PostHog recorded",
    formula: { num: "People at the step", den: "People who saw the video", mult: "× 100" },
    caveat: VIDEO_WATCH,
    ...VIDEO_SOURCE,
    related: ["landing.video-saw", "landing.video-tapped", "landing.video-started"],
  },
  "landing.video-saw": {
    label: "Saw the video",
    what: "People who had at least half of the presenter video's box on screen. Every other step of the video is a share of them.",
    stat: "Count",
    per: "per person PostHog recorded",
    formula: { num: "People with half of the video's box on screen (cta_seen 'hero_video')" },
    caveat: `Sent once a page, the first time half of the box is in view: a page view alone isn't enough, as the video can sit below a small phone's first screen and a visitor can leave before it shows. Only the video page's hero counts, not the pain-point pages' film card. ${VIDEO_WATCH}`,
    ...VIDEO_SOURCE,
    related: ["landing.video-tapped", "landing.video-started", "landing.hero-video"],
  },
  "landing.video-tapped": {
    label: "Tapped play",
    what: "The share of the people who saw the presenter video who tapped play: the video's click-through. It shows how many of the people who see the video it makes curious enough to start it.",
    good: "up",
    stat: "Share",
    per: "per person PostHog recorded",
    formula: {
      num: "People who tapped play (hero_video_tap)",
      den: "People who saw the video",
      mult: "× 100",
    },
    caveat: `Recorded from 5 Nov 2026, the release that added it, so a range before then reads 0, and one reaching back before it reads low. Until then Started is the closest measure: a tap whose film began. A tap counts at once, whether or not the film then starts. ${VIDEO_WATCH}`,
    ...VIDEO_SOURCE,
    related: ["landing.video-started", "landing.video-saw", "landing.video-failed"],
  },
  "landing.video-started": {
    label: "Started",
    what: "The share of the people who saw the presenter video whose film showed its first frame after they tapped play.",
    good: "up",
    stat: "Share",
    per: "per person PostHog recorded",
    formula: {
      num: "People whose film started (hero_video_play)",
      den: "People who saw the video",
      mult: "× 100",
    },
    caveat: `Counted when the first frame shows, not at the tap: a start that failed is under Failed to start instead. Until Tapped play was recorded, it is the closest measure of a tap. A second watch is the same person. ${VIDEO_WATCH}`,
    ...VIDEO_SOURCE,
    related: ["landing.video-tapped", "landing.video-25", "landing.video-failed"],
  },
  "landing.video-25": reached(25, "a quarter"),
  "landing.video-50": reached(50, "half"),
  "landing.video-75": reached(75, "three quarters"),
  "landing.video-finished": {
    label: "Finished",
    what: "The share of the people who saw the presenter video who watched it to the end.",
    good: "up",
    stat: "Share",
    per: "per person PostHog recorded",
    formula: {
      num: "People who watched to the end (hero_video_complete)",
      den: "People who saw the video",
      mult: "× 100",
    },
    caveat: `A replay watched to the end counts too: it is the same person. Its share of the people whose film started is in the row's read-out. ${VIDEO_WATCH}`,
    ...VIDEO_SOURCE,
    related: ["landing.video-75", "landing.video-started"],
  },
  "landing.video-failed": {
    label: "Failed to start",
    what: "The share of the people who saw the presenter video who tapped play and whose film never started. Lower is better: it points at the film or the connection (a broken file, a codec, a slow start), not at a lack of interest.",
    good: "down",
    stat: "Share",
    per: "per person PostHog recorded",
    formula: {
      num: "People with a start that failed (hero_video_error, the film's) and no film that started (hero_video_play)",
      den: "People who saw the video",
      mult: "× 100",
    },
    caveat: `Its reason says why: the browser's own error name, media-error-N (the file or its codec), paused-before-playing, timeout, or abandoned, the visitor leaving while it was still starting. abandoned is recorded from 5 Nov 2026, the release that added Tapped play, so before then a visitor who left mid-start isn't counted here. The muted loop the page used to have sent its own errors (video 'preview'): no tap started it, so they are left out. ${VIDEO_WATCH}`,
    ...VIDEO_SOURCE,
    related: ["landing.video-started", "landing.video-tapped"],
  },
  "landing.cookie-banner": {
    label: "Cookie banner",
    what: "What visitors answer on our own cookie banner: how many answered, how many chose Accept all, Reject all or their own choice, what they allowed, and how often they answered again later.",
    stat: "Share",
    per: COOKIE_PER,
    formula: {
      num: "First answers with that choice, or with that category allowed",
      den: "First answers",
      mult: "× 100",
    },
    caveat: `Per day for a range up to two weeks, per week up to about four months, per month beyond, as AP's charts. ${COOKIE_RULES}`,
    ...COOKIE_SOURCE,
    related: [
      "landing.cookie-shown",
      "landing.cookie-answered",
      "landing.cookie-accepted",
      "landing.cookie-answers",
      "landing.cookie-accept-all",
      "landing.cookie-changes",
    ],
  },
  "landing.cookie-shown": {
    label: "Saw the banner",
    what: "People who saw the cookie banner in the range: it came up on a page they opened before they had answered it. It is the base of Answered and Accepted all.",
    stat: "Count",
    per: COOKIE_REACH_PER,
    formula: { num: "People with consent_banner_shown in the range" },
    caveat: COOKIE_REACH_RULES,
    ...COOKIE_REACH_SOURCE,
    related: ["landing.cookie-answered", "landing.cookie-accepted"],
  },
  "landing.cookie-answered": {
    label: "Answered",
    what: "The share of the people who saw the cookie banner who answered it, with Accept all, Reject all or their own choice. The rest kept browsing without answering: Google then counts them without cookies, and an ad conversion of theirs is never sent.",
    good: "up",
    stat: "Share",
    per: COOKIE_REACH_PER,
    formula: {
      num: "People who saw the banner and answered it (consent_banner_answer)",
      den: "People who saw the banner",
      mult: "× 100",
    },
    caveat: COOKIE_REACH_RULES,
    ...COOKIE_REACH_SOURCE,
    related: ["landing.cookie-shown", "landing.cookie-accepted"],
  },
  "landing.cookie-accepted": {
    label: "Accepted all",
    what: "The share of the people who saw the cookie banner who chose Accept all. Only they reach Google Ads as a conversion and Google Analytics with cookies, so this is the banner's figure to watch.",
    good: "up",
    stat: "Share",
    per: COOKIE_REACH_PER,
    formula: {
      num: "People who saw the banner and chose Accept all",
      den: "People who saw the banner",
      mult: "× 100",
    },
    caveat: COOKIE_REACH_RULES,
    ...COOKIE_REACH_SOURCE,
    related: ["landing.cookie-shown", "landing.cookie-answered", "landing.cookie-accept-all"],
  },
  "landing.cookie-answers": {
    label: "Answers",
    what: "Browsers that answered the cookie banner for the first time in the range. Every share in the section is a share of them.",
    stat: "Count",
    per: COOKIE_PER,
    formula: { num: "First answers in the range: each browser's first row in cookie_consent_log" },
    caveat: `A browser counts once, on the day of its first answer; an answer after it is under Later answers. A browser isn't a person: someone on a phone and a laptop answers twice, and someone who clears their cookies is asked again. ${COOKIE_RULES}`,
    ...COOKIE_SOURCE,
    related: ["landing.cookie-accept-all", "landing.cookie-changes"],
  },
  "landing.cookie-accept-all": cookieShare(
    "Accept all",
    "The share of first answers that chose Accept all: every category on, analytics and ads included.",
    "First answers that chose Accept all",
    ["landing.cookie-reject-all", "landing.cookie-custom"]
  ),
  "landing.cookie-reject-all": cookieShare(
    "Reject all",
    "The share of first answers that chose Reject all: only the cookies the site needs to work.",
    "First answers that chose Reject all",
    ["landing.cookie-accept-all", "landing.cookie-custom"]
  ),
  "landing.cookie-custom": cookieShare(
    "Own choice",
    "The share of first answers that picked their own categories in the banner's settings and saved them.",
    "First answers that saved their own choice",
    ["landing.cookie-accept-all", "landing.cookie-analytics", "landing.cookie-ads"]
  ),
  "landing.cookie-analytics": cookieShare(
    "Analytics allowed",
    "The share of first answers that allowed analytics cookies, by Accept all or by their own choice.",
    "First answers with analytics allowed",
    ["landing.cookie-ads", "landing.cookie-accept-all"]
  ),
  "landing.cookie-ads": cookieShare(
    "Ads allowed",
    "The share of first answers that allowed advertising cookies, by Accept all or by their own choice.",
    "First answers with advertising allowed",
    ["landing.cookie-analytics", "landing.cookie-accept-all"]
  ),
  "landing.cookie-changes": {
    label: "Later answers",
    what: "Answers saved after a browser's first one, in Cookie settings (in every footer and on the cookie policy), whether the choice changed or stayed the same. It shows how often people come back to their choice.",
    stat: "Count",
    per: "per answer",
    formula: { num: "Answers in the range that weren't their browser's first" },
    caveat: `Every later answer counts, the same choice saved again too, so one browser can count more than once; one in the range from a browser that first answered before it counts too. ${COOKIE_RULES}`,
    ...COOKIE_SOURCE,
    related: ["landing.cookie-answers"],
  },
};
