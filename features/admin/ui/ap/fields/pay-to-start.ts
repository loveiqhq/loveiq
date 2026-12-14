/**
 * The Funnel and paywall page's fields (Pay to start until Marcus's rename of 19 Nov 2026): each
 * measure of "Funnel metrics compared", each step of the step cards and the week-by-week chart
 * (Eman, 25 Oct 2026: the rows had only a hover hint). Each query was run read-only on production
 * for 10–24 Oct and 1 May – 24 Oct 2026 and gave the page's own figures; the queries rewritten
 * for the two free funnels the page shows (12 Dec 2026) were run for 1–22 Oct and 12 Nov – 11 Dec
 * 2026.
 */
import { ADS_LANDING, FC_FREE, REPORTS, USERS } from "./focus";
import { STARTS_CTES } from "./survey";
import type { FieldRegistry, FieldTable } from "./types";

/** Said on the cards that read the filters: the page doesn't take the filter bar's narrowing. */
const WHOLE =
  "Each funnel is read whole: the Funnel filter, source, device, country tier and visitor type don't narrow this page.";
/**
 * Said on every card (added at the export below): the queries name the free survey's two funnels
 * by their own names, so each card maps them to the page's.
 */
const NAMES =
  "Where the query names Pay after the report, that is Before the paywall here, read over 1–22 Oct 2026 whatever the range; Pre-unlock page after the survey is the funnel since the report's pre-unlock page went on (27 Oct 2026), over the range, named €1.99 or Choose your price after the survey for a range with only that page. Pay to start (retired 27 Nov 2026) isn't on this page.";
/** The table's second view, said once. */
const PAID_VIEW =
  "With Paid traffic only, it counts those whose survey came through a Google Ads click.";
const COHORT =
  "A cohort figure: the stretch's finishers, with what they paid so far, so a recent range still rises.";
const NOT_SPLIT = "None: the page reads each funnel whole";

const T_VISITS: FieldTable = {
  source: "production",
  table: "funnel_event",
  columns:
    "event_type ('unique_visitor'), day, landing_variant ('pay_to_start' on pay to start's two pages, left out), utm_source",
  filters: `Period (day). ${NOT_SPLIT}`,
  watch:
    "One row per visitor per day, written by the server for every visitor of every public page. The free survey's visitors are all of them but pay to start's two pages (retired 27 Nov 2026). Our own probe visits are left out.",
};
const T_SUBS: FieldTable = {
  source: "production",
  table: "survey_submission",
  columns: "id, status ('completed'), created_date_time, user_id, utm_tracker",
  filters: `Period (created_date_time, Berlin day): the free survey's finishers. ${NOT_SPLIT}`,
  watch:
    "A survey a completed purchase on a pay-to-start page claimed (retired 27 Nov 2026) is left out of the free survey's funnels, and so are the team's own and our probes.",
};
const T_GATE_EVENTS: FieldTable = {
  source: "production",
  table: "analytics_event",
  columns:
    "survey_submission_id, event_type ('initial_gate_cta_click', 'initial_gate_back', 'initial_gate_browser_back'), metadata->>'place' ('card', 'sticky', and from 28 Oct 2026 'exit_card', 'exit_sticky'; from the Choose your price test 'zero_sheet', the “Are you sure?” sheet's buttons, after the press that opened it; from Marcus's €0 card, 'exit_zero', the exit page's “Unlock for €0”, which opens that sheet)",
  filters: `Period: through the finishers it belongs to (their survey's day). ${NOT_SPLIT}`,
  watch:
    "One row a press on the report's pre-unlock page, written by the page. “Not ready to unlock yet” (initial_gate_back) is stored from 27 Oct 2026; from 28 Oct 2026 it opens the page's exit page, whose Unlock presses are the 'exit_' places. The browser's or phone's own Back on the page opens that exit page too, and is stored (initial_gate_browser_back, once a page load) from 5 Nov 2026; before, it left the report unrecorded.",
};
const T_PREPAID: FieldTable = {
  source: "production",
  table: "prepaid_report_access",
  columns:
    "offer ('full', 'pre'), status, amount_cents, paid_at, created_at, consumed_submission_id, is_test, customer_email, utm_tracker",
  filters: `None of its own: a survey a completed purchase on a pay-to-start page claimed is left out of the free survey's funnels. ${NOT_SPLIT}`,
  watch:
    "Pay to start was retired on 27 Nov 2026. A purchase counts once its checkout completed, a 100% code's €0 one too.",
};
const T_PAYMENTS: FieldTable = {
  source: "production",
  table: "payment",
  columns: "amount, status ('succeeded'), is_test, personal_report_id, metadata (plan, journey)",
  filters: "None: everything the funnel's customers paid, whenever",
  watch:
    "Test payments are left out, and €0 unlocks are no payment (the pre-unlock page's “Unlocked for €0” counts them); a payment refunded in full is no longer 'succeeded'.",
};
const T_SESSIONS: FieldTable = {
  source: "production",
  table: "report_session",
  columns: "personal_report_id, started_at",
  filters: "Through the finisher whose report it is",
  watch: "Every visit is recorded from 18 Sep 2026; before, only with cookie consent.",
};
const T_QUOTES: FieldTable = {
  source: "production",
  table: "report_price_quote",
  columns: "survey_submission_id, paywall_reached_at, checkout_started_at",
  filters: "Through the finisher whose report it priced",
};

/** A tracker's JSON, or null where it isn't JSON. */
const json = (col: string) => `CASE WHEN pg_input_is_valid(${col}, 'jsonb') THEN ${col}::jsonb END`;
/** Our own probes (utm_medium=probe, or a verification source). */
const ours = (j: string) => `coalesce(jsonb_typeof(${j}) = 'object'
         AND (lower(btrim(${j}->>'utm_medium')) = 'probe'
              OR lower(btrim(${j}->>'utm_source')) IN ('prod-verification', 'prod-e2e-check', 'staging-e2e-check', 'verify')), false)`;
/** A Google Ads click: Google's click id, or a Google cpc tag. */
const ad = (j: string) => `coalesce(jsonb_typeof(${j}) = 'object'
         AND (coalesce(${j}->>'gclid', '') <> '' OR coalesce(${j}->>'gbraid', '') <> '' OR coalesce(${j}->>'wbraid', '') <> ''
              OR (lower(btrim(${j}->>'utm_source')) = 'google'
                  AND lower(btrim(${j}->>'utm_medium')) IN ('cpc', 'ppc', 'paid', 'ads'))), false)`;
/** A purchase that counts: not a test, not the team's address, not our probe. */
const PURCHASE_COUNTS = `NOT coalesce(e.is_test, false)
     AND coalesce(e.customer_email, '') !~* '^.+@loveiq\\.org$'
     AND NOT ${ours("t.j")}
     -- nor one whose survey the team or our probe took
     AND NOT EXISTS (SELECT 1 FROM survey_submission s, LATERAL (SELECT ${json("s.utm_tracker")} AS j) u
                      WHERE s.id = e.consumed_submission_id AND s.status = 'completed'
                        AND (EXISTS (SELECT 1 FROM ap_team_user tu WHERE tu.id = s.user_id)
                             OR ${ours("u.j")}))`;

/** The free survey's ad finishers and each finisher's payments, after its row (FC_FREE). */
const FREE_PARTS = `,
-- The free survey's finishers whose link was a Google Ads click (the Paid traffic only view).
free_ad AS (
  SELECT f.id FROM free f JOIN survey_submission s ON s.id = f.id
   WHERE ${ad(json("s.utm_tracker"))}
),
-- Each finisher's payments so far: the card fee is per payment.
free_sales AS (
  SELECT pr.survey_submission_id AS sid, count(*) AS n
    FROM payment p JOIN personal_report pr ON pr.id = p.personal_report_id
   WHERE p.status = 'succeeded' AND NOT coalesce(p.is_test, false) AND p.amount > 0
     AND pr.survey_submission_id IN (SELECT id FROM free)
   GROUP BY 1
)`;

/** The pre-unlock page's funnel as the queries name it (gatePageOf names it by the range). */
const GATE = "Pre-unlock page after the survey";

/** Both funnels' counts, both views: what the table's measures are worked out from. */
const METRICS =
  FC_FREE +
  FREE_PARTS +
  `
-- Each funnel's counts, all traffic, then (ad_) those who came through a Google Ads click. With
-- the Ad spend and Ad clicks rows they give every measure of the table.
SELECT funnel, visits, survey_completions, paying_customers, revenue, finishers_revenue,
       payments, finishers_payments, ad_survey_completions, ad_paying_customers, ad_revenue
  FROM (
  SELECT 1 AS o, 'Pay after the report' AS funnel, (SELECT visitors FROM after) AS visits,
         count(*) AS survey_completions,
         count(*) FILTER (WHERE p.eur > 0) AS paying_customers,
         round(coalesce(sum(p.eur), 0), 2) AS revenue,
         round(coalesce(sum(p.eur), 0), 2) AS finishers_revenue,
         coalesce(sum(fs.n), 0) AS payments, coalesce(sum(fs.n), 0) AS finishers_payments,
         count(a.id) AS ad_survey_completions,
         count(a.id) FILTER (WHERE p.eur > 0) AS ad_paying_customers,
         round(coalesce(sum(p.eur) FILTER (WHERE a.id IS NOT NULL), 0), 2) AS ad_revenue
    FROM free f LEFT JOIN paid p ON p.sid = f.id LEFT JOIN free_sales fs ON fs.sid = f.id
    LEFT JOIN free_ad a ON a.id = f.id
   WHERE NOT f.gate
  UNION ALL
  -- The report's own pre-unlock page, while it runs: its daily share of the free survey.
  SELECT 2, '${GATE}',
         (SELECT round(sum(v.n * coalesce(sh.gate, 0))) FROM visits v LEFT JOIN share sh ON sh.day = v.day),
         count(*), count(*) FILTER (WHERE p.eur > 0),
         round(coalesce(sum(p.eur), 0), 2), round(coalesce(sum(p.eur), 0), 2),
         coalesce(sum(fs.n), 0), coalesce(sum(fs.n), 0),
         count(a.id), count(a.id) FILTER (WHERE p.eur > 0),
         round(coalesce(sum(p.eur) FILTER (WHERE a.id IS NOT NULL), 0), 2)
    FROM free f LEFT JOIN paid p ON p.sid = f.id LEFT JOIN free_sales fs ON fs.sid = f.id
    LEFT JOIN free_ad a ON a.id = f.id
   WHERE f.gate
) x
 ORDER BY o;
`;

/** A finisher's real payments (succeeded, not a test) matching `cond`, on their report. */
const pays = (
  cond: string
) => `EXISTS (SELECT 1 FROM payment x JOIN personal_report pr ON pr.id = x.personal_report_id
                   WHERE pr.survey_submission_id = f.id AND x.status = 'succeeded'
                     AND NOT coalesce(x.is_test, false) AND ${cond})`;

/** The step cards' counts, besides the starts (their own query) and the page's own presses. */
const STEPS =
  FC_FREE +
  `,
-- Opened: a reading session (the team's and robots' left out) or, where none was recorded,
-- another sign the report was open: the paywall reached or clicked, a checkout or a payment. On
-- the pre-unlock page's funnel only a reading session counts: a view of the page is none.
free_steps AS (
  SELECT f.id, f.gate,
         EXISTS (SELECT 1 FROM personal_report pr JOIN report_session rs ON rs.personal_report_id = pr.id
                  WHERE pr.survey_submission_id = f.id
                    AND NOT EXISTS (SELECT 1 FROM ap_team_user tu WHERE tu.id = rs.user_id)
                    AND coalesce(rs.user_agent, '') !~* '(adsbot|headless|bot[/;) ]|crawler|spider|^curl/|^wget/|python-requests|go-http-client|okhttp|node-fetch|axios/)') AS session,
         EXISTS (SELECT 1 FROM report_price_quote q
                  WHERE q.survey_submission_id = f.id
                    AND (q.checkout_started_at IS NOT NULL
                         -- the paywall seen, unless Google's ad crawler stamped it: within two
                         -- minutes after its own report session began
                         OR (q.paywall_reached_at IS NOT NULL
                             AND NOT EXISTS (SELECT 1 FROM report_session rs
                                              WHERE rs.personal_report_id = q.personal_report_id
                                                AND coalesce(rs.user_agent, '') ~* '(adsbot|headless|bot[/;) ]|crawler|spider|^curl/|^wget/|python-requests|go-http-client|okhttp|node-fetch|axios/)'
                                                AND q.paywall_reached_at BETWEEN rs.started_at
                                                    AND rs.started_at + interval '2 minutes'))))
           OR EXISTS (SELECT 1 FROM analytics_event a
                       WHERE a.survey_submission_id = f.id AND a.event_type = 'paywall_initiated'
                         AND coalesce(a.metadata->>'source', '') <> 'offer_link')
           OR coalesce(p.eur, 0) > 0 AS other_sign,
         EXISTS (SELECT 1 FROM report_price_quote q
                  WHERE q.survey_submission_id = f.id AND q.checkout_started_at IS NOT NULL) AS checkout,
         coalesce(p.eur, 0) > 0 AS paid,
         -- The pre-unlock bought (the Initial plan, above EUR 0); into the report for EUR 0 (a EUR 0
         -- choice, E07's gift); a full unlock.
         ${pays("x.amount > 0 AND x.metadata->>'plan' = 'initial'")} AS paid_pre,
         ${pays("coalesce(x.amount, 0) = 0")} AS zero,
         ${pays("x.amount > 0 AND x.metadata->>'plan' IN ('full_report', 'all_reports', 'core')")} AS bought_full
    FROM free f LEFT JOIN paid p ON p.sid = f.id
)
SELECT funnel, step, n FROM (
  SELECT 1 AS o, 'Pay after the report' AS funnel, 'Visits' AS step, (SELECT visitors FROM after) AS n
  UNION ALL SELECT 3, 'Pay after the report', 'Survey finished', count(*) FROM free_steps WHERE NOT gate
  UNION ALL SELECT 4, 'Pay after the report', 'Report opened', count(*) FILTER (WHERE session OR other_sign) FROM free_steps WHERE NOT gate
  UNION ALL SELECT 5, 'Pay after the report', 'Checkout started', count(*) FILTER (WHERE checkout) FROM free_steps WHERE NOT gate
  UNION ALL SELECT 6, 'Pay after the report', 'Paid', count(*) FILTER (WHERE paid) FROM free_steps WHERE NOT gate
  -- The pre-unlock page's funnel (who saw the page and what they pressed: their own cards).
  UNION ALL SELECT 10, '${GATE}', 'Visits', (SELECT round(sum(v.n * coalesce(sh.gate, 0))) FROM visits v LEFT JOIN share sh ON sh.day = v.day)
  UNION ALL SELECT 12, '${GATE}', 'Survey finished', count(*) FROM free_steps WHERE gate
  UNION ALL SELECT 13, '${GATE}', 'Paid', count(*) FILTER (WHERE paid_pre) FROM free_steps WHERE gate
  UNION ALL SELECT 14, '${GATE}', 'Unlocked for €0', count(*) FILTER (WHERE zero AND NOT paid_pre) FROM free_steps WHERE gate
  UNION ALL SELECT 15, '${GATE}', 'Report opened', count(*) FILTER (WHERE session) FROM free_steps WHERE gate
  UNION ALL SELECT 16, '${GATE}', 'Bought the full report', count(*) FILTER (WHERE bought_full) FROM free_steps WHERE gate
) s
 ORDER BY o;
`;

/**
 * The free survey's starts, the Survey page's less those of people who paid to start first, each
 * day split between the two funnels by the pre-unlock page's share of that day's finishers.
 */
const STARTED =
  STARTS_CTES +
  `,
-- Pay to start's buyers' starts: the start of a finished survey a completed purchase claimed.
-- They are pay to start's, so they come off the free survey's starts here, day by day.
buyer_starts AS (
  SELECT (coalesce(s.start_date_time, s.created_date_time) AT TIME ZONE 'Europe/Berlin')::date AS day,
         count(*) AS n
    FROM survey_submission s, b, LATERAL (SELECT ${json("s.utm_tracker")} AS j) t
   WHERE s.status = 'completed'
     AND coalesce(s.start_date_time, s.created_date_time) >= b.since_ts
     AND coalesce(s.start_date_time, s.created_date_time) < b.until_ts
     AND s.id IN (SELECT consumed_submission_id FROM prepaid_report_access
                   WHERE offer IS NOT NULL AND consumed_submission_id IS NOT NULL
                     AND paid_at IS NOT NULL AND status IN ('succeeded', 'refunded'))
     AND NOT EXISTS (SELECT 1 FROM staff WHERE staff.id = s.user_id)
     AND NOT ${ours("t.j")}
   GROUP BY 1
),
-- Each day's share of the free survey's finishers who met the pre-unlock page (its cohort,
-- stamped at their submit), as the visits are split (FC_FREE's share).
gate_share AS (
  SELECT (s.created_date_time AT TIME ZONE 'Europe/Berlin')::date AS day,
         avg(CASE WHEN EXISTS (SELECT 1 FROM personal_report pr
                                WHERE pr.survey_submission_id = s.id
                                  AND pr.initial_gate_cohort_at >= s.created_date_time - interval '1 minute'
                                  AND pr.initial_gate_cohort_at < s.created_date_time + interval '1 hour')
                  THEN 1.0 ELSE 0.0 END) AS gate
    FROM survey_submission s, b, LATERAL (SELECT ${json("s.utm_tracker")} AS j) t
   WHERE s.status = 'completed'
     AND s.created_date_time >= b.since_ts AND s.created_date_time < b.until_ts
     AND s.id NOT IN (SELECT consumed_submission_id FROM prepaid_report_access
                       WHERE offer IS NOT NULL AND consumed_submission_id IS NOT NULL
                         AND paid_at IS NOT NULL AND status IN ('succeeded', 'refunded'))
     AND NOT EXISTS (SELECT 1 FROM staff WHERE staff.id = s.user_id)
     AND NOT ${ours("t.j")}
   GROUP BY 1
),
free_starts AS (
  SELECT (started_at AT TIME ZONE 'Europe/Berlin')::date AS day, count(*) AS n
    FROM starts, b
   WHERE started_at >= b.since_ts AND started_at < b.until_ts
     AND NOT (known AND ${ours("tag")})
   GROUP BY 1
)
SELECT round(sum(greatest(d.n - coalesce(x.n, 0), 0) * (1 - coalesce(g.gate, 0)))) AS before_the_paywall,
       round(sum(greatest(d.n - coalesce(x.n, 0), 0) * coalesce(g.gate, 0))) AS pre_unlock_page
  FROM free_starts d
  LEFT JOIN buyer_starts x ON x.day = d.day
  LEFT JOIN gate_share g ON g.day = d.day;
`;

/** The pre-unlock page's funnel: who of its finishers saw the page, and the line under it. */
const GATE_SEEN =
  FC_FREE +
  `
-- The report's own pre-unlock page, while it is switched on: its finishers (the cohort stamped at
-- their survey's submit), and those whose view of the page was recorded. The line under it,
-- from the page's own events: who pressed "Not ready to unlock yet" (stored since 27 Oct 2026)
-- and who the browser's or phone's own Back on it (from 5 Nov 2026), each once.
SELECT count(*) AS finished, count(*) FILTER (WHERE pr.initial_gate_seen_at IS NOT NULL) AS saw_the_page,
       count(*) FILTER (WHERE EXISTS (SELECT 1 FROM analytics_event a WHERE a.survey_submission_id = f.id
                                        AND a.event_type = 'initial_gate_back')) AS pressed_not_ready,
       count(*) FILTER (WHERE EXISTS (SELECT 1 FROM analytics_event a WHERE a.survey_submission_id = f.id
                                        AND a.event_type = 'initial_gate_browser_back')) AS pressed_browser_back
  FROM free f JOIN personal_report pr ON pr.survey_submission_id = f.id
 WHERE f.gate;
`;

/** The pre-unlock page's buttons and its way out: who of its finishers pressed what. */
const GATE_PRESSED =
  FC_FREE +
  `
-- What the report's pre-unlock page's finishers did on it, from its own events (one row a press):
-- pressed "Unlock now" on the card or on the bar, pressed "Not ready to unlock yet" (stored
-- since 27 Oct 2026), or, on the exit page it opens from 28 Oct 2026, pressed Unlock there
-- (and, for a reader who chooses the price, "Unlock for EUR 0" there: 'exit_zero', Marcus,
-- 9 Dec 2026). Each reader counts once a line.
SELECT count(DISTINCT f.id) FILTER (WHERE a.event_type = 'initial_gate_cta_click') AS pressed_unlock,
       count(DISTINCT f.id) FILTER (WHERE a.event_type = 'initial_gate_cta_click'
                                      AND coalesce(a.metadata->>'place', 'card') = 'card') AS on_the_card,
       count(DISTINCT f.id) FILTER (WHERE a.event_type = 'initial_gate_cta_click'
                                      AND a.metadata->>'place' = 'sticky') AS on_the_bar,
       count(DISTINCT f.id) FILTER (WHERE a.event_type = 'initial_gate_cta_click'
                                      AND a.metadata->>'place' IN ('exit_card', 'exit_sticky', 'exit_zero')) AS on_the_exit_page,
       count(DISTINCT f.id) FILTER (WHERE a.event_type = 'initial_gate_back') AS not_ready
  FROM free f JOIN analytics_event a ON a.survey_submission_id = f.id
 WHERE f.gate AND a.event_type IN ('initial_gate_cta_click', 'initial_gate_back');
`;

/** Week by week: each funnel's counts per week (Monday to Sunday, clipped to the range). */
const WEEKS =
  FC_FREE +
  `
-- Each customer in the week they came in: the week their free survey was finished. With each
-- week's Ad spend (the Ad spend row's query, by week) these give cost per paying customer,
-- visit -> paying customer and ROAS. The visits split by the pre-unlock page's daily share.
SELECT funnel, week, visits, paying_customers, revenue FROM (
  SELECT CASE WHEN g.gate THEN 2 ELSE 1 END AS o,
         CASE WHEN g.gate THEN '${GATE}' ELSE 'Pay after the report' END AS funnel, w.week,
         (SELECT round(sum(v.n * CASE WHEN g.gate THEN coalesce(sh.gate, 0) ELSE 1 - coalesce(sh.gate, 0) END))
            FROM visits v LEFT JOIN share sh ON sh.day = v.day
           WHERE date_trunc('week', v.day)::date = w.week) AS visits,
         count(f.id) FILTER (WHERE p.eur > 0) AS paying_customers,
         round(coalesce(sum(p.eur), 0), 2) AS revenue
    FROM (SELECT DISTINCT date_trunc('week', d)::date AS week
            FROM generate_series(:from::date, :to::date, interval '1 day') d) w
    CROSS JOIN (VALUES (false), (true)) g(gate)
    LEFT JOIN free f ON date_trunc('week', f.day)::date = w.week AND f.gate = g.gate
    LEFT JOIN paid p ON p.sid = f.id
   GROUP BY g.gate, w.week
) s
 ORDER BY o, week;
`;

/** Google Ads by landing page: the free survey's every page but the two pay-to-start pages. */
const ADS = {
  lang: "GAQL" as const,
  text: `-- Google Ads cost and clicks per landing page and day: the pay-to-start pages (retired 27 Nov
-- 2026) are /sexual-archetype (EUR 29.99) and /sexual-archetype/initial (EUR 1.99); every other
-- page is the free survey's (pay after the report until 27 Oct 2026, then the pre-unlock page's
-- daily share).
SELECT landing_page_view.unexpanded_final_url, segments.date, metrics.cost_micros, metrics.clicks
FROM landing_page_view
WHERE segments.date BETWEEN :from AND :to`,
};
const SQL = (text: string) => ({ lang: "SQL" as const, text });

const MONEY_TABLES = [T_SUBS, T_PAYMENTS, REPORTS, USERS, T_PREPAID];

const cards: FieldRegistry = {
  // ---- Ads
  "pts.spend": {
    label: "Ad spend",
    what: "What Google Ads cost for each funnel's pages, by the page the ad lands on: the free survey's pages (both funnels on this page are the free survey, before and since its pre-unlock page).",
    stat: "Sum",
    per: "per euro",
    formula: { num: "Google Ads cost of the ads that land on the funnel's pages" },
    caveat: `Google's cost by landing page comes close to the whole account's (Google Analytics' ad cost) but not to the cent: over 12 Nov – 11 Dec 2026 it was €1.68 short of €1,319.49. Since the report's pre-unlock page went on (27 Oct 2026), it takes its daily share of the free survey's spend. The same in both traffic views. ${WHOLE}`,
    tables: [ADS_LANDING],
    query: ADS,
    related: ["pts.clicks", "pts.cpp", "pts.roas"],
  },
  "pts.clicks": {
    label: "Ad clicks",
    what: "Clicks on the Google Ads that land on each funnel's pages, as Google counts them.",
    stat: "Count",
    per: "per click",
    formula: { num: "Google Ads clicks on the ads that land on the funnel's pages" },
    caveat: `Google counts every click, so a person who clicks twice counts twice; Visits counts a visitor once a day, so the two rarely match. ${WHOLE}`,
    tables: [ADS_LANDING],
    query: ADS,
    related: ["pts.spend", "pts.cpc", "pts.visits"],
  },
  "pts.cpc": {
    label: "Cost per click",
    what: "What one ad click on the funnel's pages cost.",
    good: "down",
    stat: "Average",
    per: "per click",
    formula: { num: "Ad spend", den: "Ad clicks" },
    caveat: "Blank with no click, or when Google Ads can't be read.",
    tables: [ADS_LANDING],
    query: ADS,
    related: ["pts.spend", "pts.clicks"],
  },

  // ---- Conversion
  "pts.visits": {
    label: "Visits",
    what: "Visitors to the free survey's pages (every public page but pay to start's), each counted once a day, over each funnel's stretch. Every measure per visit divides by it.",
    stat: "Count",
    per: "per visitor-day (a visitor counts once a day)",
    formula: { num: "Visitors each day, added up over the range" },
    caveat: `From every source (ads, search, direct, email, shares), so there are usually more visits than ad clicks. With Paid traffic only, Visits is the ad clicks. Since the report's pre-unlock page went on (27 Oct 2026), it takes its daily share of the free survey's visitors. Before the paywall's visitors are blank for a range starting before 15 Jun 2026 (the visit log is whole from then). ${WHOLE}`,
    tables: [T_VISITS],
    query: SQL(METRICS),
    related: ["pts.cvr", "pts.rpv", "pts.clicks"],
  },
  "pts.completions": {
    label: "Survey completions",
    what: "Surveys finished in each funnel: the free survey's finishers over its stretch (1–22 Oct 2026 before the paywall, the range for the pre-unlock page).",
    good: "up",
    stat: "Count",
    per: "per finished survey",
    formula: { num: "Surveys finished" },
    caveat: `A survey counts on the day it was finished. One a completed purchase on a pay-to-start page claimed is left out, and so are the team's own and our probes. ${PAID_VIEW} Market (step cards): ≈59.1% of starts, Riddle's median completion of Riddles with 16+ questions, every format together.`,
    tables: [T_SUBS, T_PREPAID, USERS],
    query: SQL(METRICS),
    related: ["pts.finish-rate", "pts.rpf", "pts.cpf"],
  },
  "pts.finish-rate": {
    label: "Visit → survey completion",
    what: "The share of the funnel's visits that ended in a finished survey.",
    good: "up",
    stat: "Share",
    per: "per visitor-day",
    formula: { num: "Survey completions", den: "Visits", mult: "× 100" },
    caveat:
      "A visitor who came on several days counts each time, so the share reads lower than per person. Blank when the visits are.",
    tables: [T_VISITS, T_SUBS, T_PREPAID],
    query: SQL(METRICS),
    related: ["pts.completions", "pts.visits"],
  },
  "pts.paying": {
    label: "Paying customers",
    what: "People in each funnel whose payment took money and stands: the stretch's finishers who paid so far.",
    good: "up",
    stat: "Count",
    per: "per person",
    formula: { num: "The funnel's finishers who paid more than €0 so far" },
    caveat: `${COHORT} A purchase refunded in full no longer counts, and a €0 unlock (a €0 choice, E07's gift) is no payment. Test payments and the team's own are left out. ${PAID_VIEW}`,
    tables: MONEY_TABLES,
    query: SQL(METRICS),
    related: ["pts.cvr", "pts.cpp", "pts.ppc"],
  },
  "pts.cvr": {
    label: "Visit → paying customer",
    what: "The share of the funnel's visits that became a paying customer: it compares funnels fairly even though they ask for money at different points. One of the three core measures.",
    good: "up",
    stat: "Share",
    per: "per visitor-day",
    formula: { num: "Paying customers", den: "Visits", mult: "× 100" },
    caveat:
      "A visitor who came on several days counts each time, so the share reads lower than per person. Blank when the visits are.",
    tables: [T_VISITS, ...MONEY_TABLES],
    query: SQL(METRICS),
    related: ["pts.paying", "pts.visits", "pts.rpv"],
  },
  "pts.click-cvr": {
    label: "Ad click → paying customer",
    what: "The share of the funnel's ad clicks that became a paying customer who came through an ad.",
    good: "up",
    stat: "Share",
    per: "per click",
    formula: {
      num: "Paying customers whose survey came through a Google Ads click",
      den: "Ad clicks",
      mult: "× 100",
    },
    caveat:
      "The same in both traffic views: only the ad's own customers count. One came through an ad when their link carried Google's click id (gclid, gbraid or wbraid) or a Google cpc tag. The clicks are the Ad clicks row's; the query gives the customers (ad_paying_customers).",
    tables: [ADS_LANDING, ...MONEY_TABLES],
    query: SQL(METRICS),
    related: ["pts.clicks", "pts.paying"],
  },

  // ---- Money
  "pts.revenue": {
    label: "Revenue",
    what: "Everything each funnel's customers paid: the stretch's finishers, so far, upgrades included.",
    good: "up",
    stat: "Sum",
    per: "per euro",
    formula: { num: "Real payments of the funnel's finishers so far, upgrades included" },
    caveat: `${COHORT} Refunded payments, test payments and €0 unlocks are left out. ${PAID_VIEW}`,
    tables: MONEY_TABLES,
    query: SQL(METRICS),
    related: ["pts.rpv", "pts.roas", "pts.rpf"],
  },
  "pts.rpv": {
    label: "Revenue per visit",
    what: "What each visit to the funnel's pages earned: conversion and price in one figure, the fairest way to compare funnels. One of the three core measures.",
    good: "up",
    stat: "Average",
    per: "per visitor-day",
    formula: { num: "Revenue", den: "Visits" },
    caveat: "Written with three decimals, as the figures are small. Blank when the visits are.",
    tables: [T_VISITS, ...MONEY_TABLES],
    query: SQL(METRICS),
    related: ["pts.revenue", "pts.visits", "pts.cvr"],
  },
  "pts.rpf": {
    label: "Revenue per survey completion",
    what: "What each finished survey earned: the funnel's revenue over its finished surveys.",
    good: "up",
    stat: "Average",
    per: "per finished survey",
    formula: {
      num: "Revenue of those who finished the survey (finishers_revenue)",
      den: "Survey completions",
    },
    caveat: "Compare it with Cost per survey completion. Blank with no finished survey.",
    tables: MONEY_TABLES,
    query: SQL(METRICS),
    related: ["pts.cpf", "pts.ppf", "pts.completions"],
  },
  "pts.cpp": {
    label: "Cost per paying customer",
    what: "What one paying customer cost in Google Ads spend on the funnel's pages.",
    good: "down",
    stat: "Average",
    per: "per paying customer",
    formula: { num: "Ad spend", den: "Paying customers" },
    caveat:
      "Every paying customer counts, not only those who came from an ad. Blank with no paying customer, or when Google Ads can't be read. The spend is the Ad spend row's; the query gives the customers.",
    tables: [ADS_LANDING, ...MONEY_TABLES],
    query: SQL(METRICS),
    related: ["pts.spend", "pts.paying", "pts.roas"],
  },
  "pts.cpf": {
    label: "Cost per survey completion",
    what: "What one finished survey cost in Google Ads spend on the funnel's pages.",
    good: "down",
    stat: "Average",
    per: "per finished survey",
    formula: { num: "Ad spend", den: "Survey completions" },
    caveat:
      "Every finished survey counts, not only those from an ad. The spend is the Ad spend row's; the query gives the completions.",
    tables: [ADS_LANDING, T_SUBS, T_PREPAID],
    query: SQL(METRICS),
    related: ["pts.rpf", "pts.spend", "pts.completions"],
  },
  "pts.roas": {
    label: "ROAS",
    what: "Return on ad spend: the funnel's revenue for each euro of Google Ads spend on its pages. From 1× the ads pay for themselves. One of the three core measures.",
    good: "up",
    stat: "Ratio",
    per: "per euro of ad spend",
    formula: { num: "Revenue", den: "Ad spend" },
    caveat:
      "All of the funnel's revenue counts, also from people who never clicked an ad, so it reads high for the ads alone; with Paid traffic only, only the ad customers' revenue. Blank when the spend is €0 or can't be read. The spend is the Ad spend row's; the query gives the revenue.",
    tables: [ADS_LANDING, ...MONEY_TABLES],
    query: SQL(METRICS),
    related: ["pts.net", "pts.revenue", "pts.spend"],
  },
  "pts.net": {
    label: "Return on ad spend (€)",
    what: "The funnel's revenue less its Google Ads spend: above €0, the ads paid for themselves.",
    good: "up",
    stat: "Difference",
    per: "per euro",
    formula: { num: "Revenue − ad spend" },
    caveat:
      "Before card fees and running costs: the profit rows take those off too. Blank when the spend is €0 or can't be read.",
    tables: [ADS_LANDING, ...MONEY_TABLES],
    query: SQL(METRICS),
    related: ["pts.roas", "pts.ppc"],
  },
  "pts.ppc": {
    label: "Profit per paying customer",
    what: "What each paying customer left after card fees, the reports' running cost and the ads (the contribution), as the Traffic page works it out.",
    good: "up",
    stat: "Average",
    per: "per paying customer",
    formula: {
      num: "Revenue − card fees (2.9% + €0.25 a payment) − €0.05 per finished survey − ad spend",
      den: "Paying customers",
    },
    caveat:
      "The Traffic page's starting assumptions. A payment is the purchase and each later buy, each with its own €0.25 (payments). Blank with no paying customer, or when the spend can't be read.",
    tables: [ADS_LANDING, ...MONEY_TABLES],
    query: SQL(METRICS),
    related: ["pts.ppf", "pts.paying", "pts.net"],
  },
  "pts.ppf": {
    label: "Profit per survey completion",
    what: "What each finished survey left after card fees, the reports' running cost and the ads.",
    good: "up",
    stat: "Average",
    per: "per finished survey",
    formula: {
      num: "Finishers' revenue − their card fees − €0.05 per finished survey − ad spend",
      den: "Survey completions",
    },
    caveat:
      "As Revenue per survey completion, a buyer yet to take the survey adds nothing yet, so it stays below it; the whole ad spend counts, as in Cost per survey completion (finishers_revenue, finishers_payments).",
    tables: [ADS_LANDING, ...MONEY_TABLES],
    query: SQL(METRICS),
    related: ["pts.ppc", "pts.rpf", "pts.cpf"],
  },

  // ---- The step cards (Visits, Survey finished, Total revenue and Revenue per visitor use
  // the table's cards above)
  "pts.step-started": {
    label: "Survey started",
    what: "Survey runs begun on the site that answered at least the first question, in each funnel.",
    stat: "Count",
    per: "per survey run",
    formula: {
      num: "Survey starts each day, less those of people who paid to start first, times the funnel's share of that day's finishers",
    },
    caveat:
      "As the Survey page counts starts: the team's runs and our probes are left out. A survey bought first on a pay-to-start page (retired 27 Nov 2026) is that purchase's, so its start comes off here; an unfinished one can't be tied to its purchase and stays. Each day's starts go to the pre-unlock page's funnel by its share of that day's finished surveys (all of them from 28 Oct 2026, none before 27 Oct). Market: ≈52.7% of visits, Riddle's view-to-start rate of personality tests.",
    tables: [
      {
        source: "production",
        table: "survey_behavior_event",
        columns: "session_id, created_at, answered, direction, client_ip",
        filters: "Period (the run's first moment, Berlin day)",
      },
      {
        source: "production",
        table: "survey_partial_save",
        columns: "session_id, started_at, current_index, utm_tracker, client_ip",
        filters: "Period (started_at)",
      },
      T_SUBS,
      T_PREPAID,
    ],
    query: SQL(STARTED),
    related: ["pts.visits", "pts.completions"],
  },
  "pts.step-opened": {
    label: "Report opened",
    what: "Finishers whose report was opened. On the pre-unlock page's funnel, those who got into their report: by paying, or for €0.",
    stat: "Count",
    per: "per finished survey",
    formula: { num: "Finishers whose report has a reading session" },
    caveat:
      "The team's sessions and robots' are left out. Before the paywall also counts a report the paywall, a checkout or a payment shows was open where no session was recorded (before 18 Sep 2026 only with cookie consent). On the pre-unlock page's funnel the page itself is no reading session, so the report is opened only after paying or unlocking for €0.",
    tables: [T_SESSIONS, T_QUOTES, T_SUBS, T_PREPAID],
    query: SQL(STEPS),
    related: ["pts.completions", "pts.step-checkout"],
  },
  "pts.step-checkout": {
    label: "Checkout started",
    what: "Before the paywall: finishers who opened a checkout on their report.",
    stat: "Count",
    per: "per finished survey",
    formula: { num: "Finishers with a checkout started" },
    caveat: "The team's own and our probes are left out.",
    tables: [T_QUOTES, T_SUBS, T_PREPAID],
    query: SQL(STEPS),
    related: ["pts.step-paid", "pts.step-opened"],
  },
  "pts.step-paid": {
    label: "Paid",
    what: "Before the paywall: finishers who paid. The pre-unlock page's funnel: its finishers who paid for the pre-unlock (€1.99 until Choose your price, then the price they chose).",
    stat: "Count",
    per: "per person",
    formula: {
      num: "Finishers who paid more than €0 (the pre-unlock page's funnel: for the pre-unlock, the Initial plan)",
    },
    caveat:
      "A €0 choice or E07's gift is no payment: Unlocked for €0 counts them. Market: 46% of checkouts and 1.4% of visits, Littledata's medians of about 457 Shopify stores, 7 Sep – 5 Dec 2026.",
    tables: [T_PAYMENTS, REPORTS, T_SUBS, T_PREPAID],
    query: SQL(STEPS),
    related: ["pts.paying", "pts.step-checkout"],
  },
  "pts.step-gate": {
    label: "Saw the pre-unlock page",
    what: "Finishers of the pre-unlock page's funnel who saw the report's pre-unlock page: the €1.99 page, Choose your price for half from 26 Nov 2026 and for everyone since 9 Dec 2026.",
    stat: "Count",
    per: "per finished survey",
    formula: { num: "Finishers in the page's cohort whose view of the page was recorded" },
    caveat:
      "Only while the report's pre-unlock page is switched on (since 27 Oct 2026): its cohort is stamped when the survey is submitted. Blank while it is off. The line under it: who pressed “Not ready to unlock yet” (stored since 27 Oct 2026) and who pressed the browser's or phone's own Back on the page (stored from 5 Nov 2026), each reader once a side. From 28 Oct 2026 “Not ready” opens the page's exit page, where readers can still unlock, so it no longer means they left; the browser's Back opens the same page since it is stored (before, it left the report unrecorded).",
    tables: [
      { ...REPORTS, columns: "survey_submission_id, initial_gate_cohort_at, initial_gate_seen_at" },
      T_GATE_EVENTS,
      T_SUBS,
    ],
    query: SQL(GATE_SEEN),
    related: ["pts.step-pressed", "pts.step-full", "pts.completions"],
  },
  "pts.step-pressed": {
    label: "Pressed Unlock",
    what: "Finishers of the pre-unlock page's funnel who pressed “Unlock now” on the report's pre-unlock page: on its card, on the bar along the bottom, or (from 28 Oct 2026) on its exit page, where readers who choose their price also have “Unlock for €0” since its release on 11 Dec 2026, 22:24, which opens the same “Are you sure?”.",
    good: "up",
    stat: "Count",
    per: "per person",
    formula: {
      num: "Finishers in the pre-unlock page's cohort with an Unlock press recorded (initial_gate_cta_click)",
    },
    caveat:
      "The page's own events, so a press with the browser's storage refused can be missing. A reader who pressed more than one button counts once here and on each line under it. Blank while the page is off.",
    tables: [
      T_GATE_EVENTS,
      { ...REPORTS, columns: "survey_submission_id, initial_gate_cohort_at" },
      T_SUBS,
    ],
    query: SQL(GATE_PRESSED),
    related: ["pts.step-gate", "pts.step-paid"],
  },
  "pts.step-full": {
    label: "Bought the full report",
    what: "Finishers of the pre-unlock page's funnel who went on to buy the full report.",
    good: "up",
    stat: "Count",
    per: "per person",
    formula: { num: "Of the funnel's finishers, those who bought a full report so far" },
    caveat:
      "The full report: the Full, Full All or Core plan. Refunded buys are left out. From 28 Oct 2026 the line beneath splits it by E07: a day after the page, readers who haven't paid get their Core Archetype free with the gift email. Until 7 Dec 2026, 2 in 10 were held out to compare (personal_report.initial_gift_arm); since then everyone gets it. Read the shares side by side; they grow for days after the gift.",
    tables: [T_PAYMENTS, REPORTS, T_SUBS],
    query: SQL(STEPS),
    related: ["pts.revenue", "pts.step-paid"],
  },
  "pts.step-free": {
    label: "Unlocked for €0",
    what: "Finishers of the pre-unlock page's funnel who got into their report for €0 without paying: a €0 choice on Choose your price (from 26 Nov 2026), or E07's gift a day after the page.",
    stat: "Count",
    per: "per person",
    formula: {
      num: "Finishers with a €0 unlock (a succeeded €0 payment) and no paid pre-unlock",
    },
    caveat:
      "A €0 choice is no sale, so Paid leaves it out and this step counts it. The line under it splits a €0 choice on the page from E07's gift (personal_report.initial_gift_arm 'gift'), which every reader the page stopped gets since 7 Dec 2026 (before, 2 in 10 were held out). A reader who paid for the pre-unlock is in Paid only.",
    tables: [
      {
        ...T_PAYMENTS,
        columns: "amount (0), status ('succeeded'), is_test, personal_report_id, metadata (plan)",
      },
      { ...REPORTS, columns: "survey_submission_id, initial_gift_arm" },
      T_SUBS,
    ],
    query: SQL(STEPS),
    related: ["pts.step-paid", "pts.step-opened"],
  },

  // ---- Week by week
  "pts.weeks": {
    label: "Week by week",
    what: "Each funnel week by week, one line per funnel: cost per paying customer, visit → paying customer or ROAS.",
    stat: "Per week",
    per: "per week (Monday to Sunday; the range's first and last week only its own days)",
    formula: { num: "The week's figure, worked out as the table works it out, over that week" },
    caveat:
      "Ads and organic. Each customer in the week their survey was finished, so a funnel that is paid later is not undercounted. Before the paywall's line stops at the pre-unlock page's first week: from then on, a finisher outside the page's cohort is not before the paywall. A week with no figure breaks the line, and a funnel with no week in the range says so in the key. The spend is the Ad spend row's, by week; the query gives the visits, customers and revenue.",
    tables: [T_VISITS, ADS_LANDING, ...MONEY_TABLES],
    query: SQL(WEEKS),
    related: ["pts.cpp", "pts.cvr", "pts.roas"],
  },
};

/**
 * The week chart draws the free funnel over the range's own weeks, not over 1–22 Oct: its card
 * maps the names its own way (review, 23 Nov 2026).
 */
const WEEK_NAMES =
  "Where the query names Pay after the report, that is Before the paywall here, over the range's own weeks up to the pre-unlock page's first; Pre-unlock page after the survey is the funnel since that page went on (27 Oct 2026), named €1.99 or Choose your price after the survey for a range with only that page.";

/** Every card, with the funnels' names mapped (review, 23 Nov 2026: three of 26 had it). */
export const fields: FieldRegistry = Object.fromEntries(
  Object.entries(cards).map(([k, f]) => {
    const names = k === "pts.weeks" ? WEEK_NAMES : NAMES;
    return [k, { ...f, caveat: f.caveat ? `${f.caveat} ${names}` : names }];
  })
);
