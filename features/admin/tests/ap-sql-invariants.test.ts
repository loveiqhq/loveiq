import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { stageConfig } from "@/infra/lib/config";
import { REDIRECT_HOSTS } from "@features/admin/server/ap/referrers";
import { FIELDS } from "@features/admin/ui/ap/fields";
import { PER_READER } from "@features/admin/ui/ap/fields/emails";
import { GUIDE_EMAILS } from "@features/newsletter/server/one-off";
import { TOUR_STEP_IDS } from "@features/report/logic/guidedTour";

// The AP readers' rules that only the SQL text holds: a test against a database would need
// one with the migrations applied, so these read the migration itself.
const FIRST = readFileSync("supabase/migrations/20261014130000_ap_tracking.sql", "utf8");
const ROLLBACK = readFileSync("supabase/rollbacks/20261014130000_ap_tracking_down.sql", "utf8");
// 20261024160000 replaces all four readers: every rule here holds for both bodies.
const LATEST = readFileSync(
  "supabase/migrations/20261024160000_ap_reads_what_was_shown.sql",
  "utf8"
);
const LATEST_ROLLBACK = readFileSync(
  "supabase/rollbacks/20261024160000_ap_reads_what_was_shown_down.sql",
  "utf8"
);
const READERS = ["ap_facts", "ap_survey_steps", "ap_report_extras", "ap_question_answers"];
// 20261024160000 also replaces these two, for the team's accounts (ap_team_user) alone, and the
// question funnel's runs (get_survey_dropoff_runs: each run's questions in its order).
const TEAM_ONLY = ["ap_report_tour", "ap_unlock_feedback"];
const ORIGIN: Record<string, string> = {
  get_survey_dropoff_runs: readFileSync(
    "supabase/migrations/20261012093000_survey_event_device.sql",
    "utf8"
  ),
  ap_report_tour: readFileSync("supabase/migrations/20261018210100_ap_report_tour.sql", "utf8"),
  ap_unlock_feedback: readFileSync(
    "supabase/migrations/20261018210200_ap_unlock_feedback.sql",
    "utf8"
  ),
};

const count = (s: string, re: RegExp) => s.match(new RegExp(re, "g"))?.length ?? 0;
// The crawlers and scripts AP never counts as a reader (the readers' report sessions).
const CRAWLERS = String.raw`'(adsbot|headless|bot[/;) ]|crawler|spider|^curl/|^wget/|python-requests|go-http-client|okhttp|node-fetch|axios/)'`;
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const signatures = (s: string) =>
  [...s.matchAll(/CREATE OR REPLACE FUNCTION public\.(\w+)\(([^)]*)\)/g)]
    .map((m) => `${m[1]}(${m[2]})`)
    .sort();
// A function's body as a migration writes it: the text between its $function$ quotes.
const body = (s: string, fn: string) => {
  const start = s.indexOf(`CREATE OR REPLACE FUNCTION public.${fn}(`);
  const open = s.indexOf("$function$", start) + "$function$".length;
  return s.slice(open, s.indexOf("$function$", open));
};
// SQL without its comments.
const statements = (s: string) => s.replace(/--.*$/gm, "");

describe.each([
  ["20261014130000", FIRST],
  ["20261024160000", LATEST],
])("AP readers' SQL (%s)", (_migration, SQL) => {
  it("casts a wizard slide number only when it is 0 to 5", () => {
    // A slide outside the wizard's six would fail the whole page's cast, or count as a slide.
    for (const key of ["to_slide", "from_slide"]) {
      const field = esc(`(a.metadata->>'${key}')`);
      const casts = count(SQL, new RegExp(`${field}::int`));
      const guarded = count(
        SQL,
        new RegExp(`CASE WHEN ${field} ~ '\\^\\[0-5\\]\\$' THEN ${field}::int`)
      );
      expect(casts).toBeGreaterThan(0);
      expect(guarded).toBe(casts);
    }
  });

  it("reads a visit's time only under 4 hours, and at most 30 minutes of it", () => {
    expect(SQL).toMatch(
      /sum\(least\(extract\(epoch FROM s\.ended_at - s\.started_at\), 1800\) \* 1000\)\s+FILTER \(WHERE s\.ended_at > s\.started_at AND s\.ended_at - s\.started_at < interval '4 hours'\)/
    );
    // The visits the time is averaged over, by the same rule.
    expect(SQL).toMatch(
      /count\(\*\) FILTER \(WHERE s\.ended_at > s\.started_at AND s\.ended_at - s\.started_at < interval '4 hours'\) AS closed/
    );
  });

  it("counts an email's opens and clicks only once it is known delivered", () => {
    for (const kind of ["opened", "clicked"]) {
      expect(SQL).toMatch(
        new RegExp(
          `WHERE m\\.event_type = '${kind}'\\s+AND EXISTS \\(SELECT 1 FROM email_message_event d WHERE d\\.resend_id = m\\.resend_id AND d\\.event_type = 'delivered'\\)\\s+\\) AS ${kind}`
        )
      );
    }
  });

  it("marks a finisher who bought a full unlock (Full, Full All or Core) at any point, not only first", () => {
    expect(SQL).toMatch(
      /coalesce\(bool_or\(p\.metadata->>'plan' IN \('full_report', 'all_reports', 'core'\)\) FILTER \(WHERE p\.amount > 0\), false\) AS full_paid/
    );
    expect(SQL).toMatch(/'full', coalesce\(x\.full_paid, false\)/);
  });

  it("reads a report as opened from its first sign, so no later step outnumbers the opens", () => {
    expect(SQL).toMatch(
      /coalesce\(r\.opened_at, least\(q\.paywall_at, c\.at, q\.checkout_at, p\.paid_at\)\) AS opened_at/
    );
    // The prices table counts people at every step, sales too.
    expect(SQL).toMatch(/count\(DISTINCT qu\.sid\) FILTER \(WHERE qs\.sales > 0\) AS sales/);
  });

  it("leaves a Skip Intro on slide 4 out of going on and of the slide's time", () => {
    expect(SQL).toMatch(/FILTER \(WHERE s4\.visitor_id IS NULL\) AS went_on/);
    expect(SQL).toMatch(/> f\.first_seen AND s4\.visitor_id IS NULL\), '\{\}'\) AS ms/);
    expect(SQL).toMatch(/s4\.event_type = 'intro_skip_4'/);
  });

  it("runs each reader as its owner, on a fixed search path, for the service role only", () => {
    for (const fn of SQL === LATEST ? [...READERS, ...TEAM_ONLY] : READERS) {
      const start = SQL.indexOf(`CREATE OR REPLACE FUNCTION public.${fn}(`);
      expect(start).toBeGreaterThanOrEqual(0);
      const head = SQL.slice(start, SQL.indexOf("$function$", start));
      expect(head).toMatch(/SECURITY DEFINER/);
      expect(head).toMatch(/SET search_path TO 'public', 'pg_temp'/);
      expect(SQL).toMatch(
        new RegExp(
          `REVOKE ALL ON FUNCTION public\\.${fn}\\([^)]*\\) FROM PUBLIC, anon, authenticated;`
        )
      );
      expect(SQL).toMatch(
        new RegExp(`GRANT EXECUTE ON FUNCTION public\\.${fn}\\([^)]*\\) TO service_role;`)
      );
    }
  });
});

describe("AP readers' rollbacks", () => {
  it("20261014130000's puts back the same four readers, reading nothing the new tables add", () => {
    expect(signatures(ROLLBACK)).toEqual(signatures(FIRST));
    expect(signatures(FIRST)).toHaveLength(READERS.length);
    expect(ROLLBACK).not.toMatch(/is_tablet|email_message_event|intro_skip_4/);
  });

  it("20261024160000's puts back the same six readers as production ran them, then the view goes", () => {
    expect(signatures(LATEST_ROLLBACK)).toEqual(signatures(LATEST));
    expect(signatures(LATEST)).toEqual(
      [
        ...signatures(FIRST),
        "ap_report_tour(p_from date, p_to date)",
        "ap_unlock_feedback(p_from date, p_to date)",
        "get_survey_dropoff_runs(since_ts timestamp with time zone, until_ts timestamp with time zone)",
      ].sort()
    );
    // Each body as the migration that last wrote it left it.
    const body = (s: string, fn: string) => {
      const start = s.indexOf(`CREATE OR REPLACE FUNCTION public.${fn}(`);
      const open = s.indexOf("$function$", start) + "$function$".length;
      return s.slice(open, s.indexOf("$function$", open)).trim();
    };
    const dollar = (s: string, fn: string) => {
      const m = s.match(
        new RegExp(`FUNCTION public\\.${fn}\\([^)]*\\)[\\s\\S]*?AS (\\$\\w*\\$)([\\s\\S]*?)\\1`)
      );
      return m![2]!.trim();
    };
    for (const fn of READERS) expect(body(LATEST_ROLLBACK, fn)).toBe(body(FIRST, fn));
    for (const fn of [...TEAM_ONLY, "get_survey_dropoff_runs"])
      expect(body(LATEST_ROLLBACK, fn)).toBe(dollar(ORIGIN[fn]!, fn));
    // The readers are back before the view they read is dropped.
    expect(LATEST_ROLLBACK.indexOf("DROP VIEW IF EXISTS public.ap_team_user;")).toBeGreaterThan(
      LATEST_ROLLBACK.lastIndexOf("CREATE OR REPLACE FUNCTION")
    );
  });
});

describe("AP readers' SQL, as 20261024160000 reads", () => {
  const body = (fn: string) => {
    const start = LATEST.indexOf(`CREATE OR REPLACE FUNCTION public.${fn}(`);
    const open = LATEST.indexOf("$function$", start) + "$function$".length;
    return LATEST.slice(open, LATEST.indexOf("$function$", open));
  };

  it("takes the team from one view, in every reader: an @loveiq.org account or the team's test code", () => {
    const view = LATEST.slice(
      LATEST.indexOf("CREATE OR REPLACE VIEW public.ap_team_user"),
      LATEST.indexOf("CREATE OR REPLACE FUNCTION")
    );
    expect(view).toMatch(/WITH \(security_invoker = true\)/);
    expect(view).toMatch(
      /SELECT u\.id FROM app_user u WHERE u\.email ~\* '@loveiq\\\.org\$'\s+UNION/
    );
    expect(view).toMatch(/p\.metadata->>'couponName' = '100%test' AND s\.user_id IS NOT NULL/);
    expect(view).toMatch(/REVOKE ALL ON public\.ap_team_user FROM PUBLIC, anon, authenticated;/);
    expect(view).toMatch(/GRANT SELECT ON public\.ap_team_user TO service_role;/);
    for (const fn of [...READERS, ...TEAM_ONLY]) {
      const b = body(fn);
      expect(b).toMatch(/\bap_team_user\b/);
      // No reader judges an account by its address alone; an invite's sender has only one.
      expect(
        b.replace(/coalesce\(i\.referrer_email, ''\) !~\* '@loveiq\\\.org\$'/, "")
      ).not.toMatch(/@loveiq/);
    }
  });

  it("gives the question funnel each run's questions in the order it was asked them, and when it last moved", () => {
    const runs = body("get_survey_dropoff_runs");
    expect(runs).toMatch(
      /array_agg\(x\.q_id ORDER BY x\.first_idx, x\.first_at, x\.q_id\) AS reached/
    );
    expect(runs).toMatch(/min\(e\.question_index\) AS first_idx/);
    expect(runs).toMatch(/'last_at',\s+l\.created_at/);
    // Google Ads as AP's sources read a visit: a click id, or tagged google / cpc.
    expect(runs).toMatch(
      /lower\(tracker_arm\(t\.tracker, 'utm_source'\)\) = 'google'\s+AND lower\(tracker_arm\(t\.tracker, 'utm_medium'\)\) IN \('cpc', 'ppc', 'paid', 'ads'\)/
    );
    const steps = body("ap_survey_steps");
    expect(steps).toMatch(/first_asked AS \(/);
    expect(steps).toMatch(
      /'first_asked', \(SELECT coalesce\(json_object_agg\(f\.q_id, f\.at\), '\{\}'::json\) FROM first_asked f\)/
    );
    // The deployed page still reads exits until the new one ships: kept.
    expect(steps).toMatch(/'exits', \(SELECT/);
  });

  it("places a run that walked back out of the questions where the walk began, and counts no Went back or stay for it", () => {
    // The browser's Back, pressed again and again from question 14, records a Back on every
    // question down to 1 in a second: the run left at 14, and went back from none of them.
    const runs = body("get_survey_dropoff_runs");
    expect(runs).toMatch(/walk AS \(/);
    expect(runs).toMatch(
      /e\.direction = 'back'[\s\S]*NOT EXISTS \(SELECT 1 FROM survey_behavior_event o[\s\S]*o\.direction IN \('forward', 'complete'\)\s+AND \(o\.created_at, o\.id\) > \(e\.created_at, e\.id\)\)\s+ORDER BY e\.session_id, e\.created_at, e\.id/
    );
    expect(runs).toMatch(/THEN coalesce\(wk\.q_id, l\.q_id\) END/);
    const steps = body("ap_survey_steps");
    expect(steps).toMatch(/FILTER \(WHERE direction = 'back' AND NOT walking_out\) AS went_back/);
    expect(steps).toMatch(/FILTER \(WHERE ms IS NOT NULL AND NOT after_walk\) AS median_ms/);
    // From the walk's first Back on no Back is Went back; after it, no step is a stay.
    expect(steps).toMatch(
      /coalesce\(\(e\.created_at, e\.id\) >= \(w\.created_at, w\.id\), false\) AS walking_out/
    );
    expect(steps).toMatch(
      /coalesce\(\(e\.created_at, e\.id\) > \(w\.created_at, w\.id\), false\) AS after_walk/
    );
    // The intro's Backs likewise count only before question 1.
    const facts = body("ap_facts");
    expect(facts).toMatch(
      /count\(\*\) FILTER \(WHERE qb\.visitor_id IS NULL OR qb\.first_seen > f\.first_seen\) AS n/
    );
  });

  it("dates a question's first asking by anyone but the team, who try questions before release", () => {
    const fa = body("ap_survey_steps").split("first_asked AS (")[1]!.split("\n  )")[0]!;
    expect(fa).toMatch(
      /NOT EXISTS \(SELECT 1 FROM staff_sessions t WHERE t\.session_id = e\.session_id\)/
    );
    expect(fa).toMatch(/e\.client_ip IN \(SELECT client_ip FROM staff_ips\)/);
    expect(fa).toMatch(/NOT EXISTS \(SELECT 1 FROM ap_team_user t WHERE t\.id = s\.user_id\)/);
  });

  it("leaves the team's unfinished runs out of the starts and the question steps", () => {
    const facts = body("ap_facts");
    expect(facts).toMatch(/staff_ips AS \(/);
    expect(facts).toMatch(
      /AND \(sb\.status = 'completed' OR NOT \(COALESCE\(ev\.staff_ip, false\) OR COALESCE\(dr\.staff_ip, false\)\)\)/
    );
    const steps = body("ap_survey_steps");
    expect(steps).toMatch(/e\.session_id NOT IN \(SELECT session_id FROM team_sessions\)/);
    expect(steps).toMatch(
      /'staff', \(SELECT coalesce\(json_agg\(DISTINCT x\.session_id\), '\[\]'::json\) FROM team_sessions x\)/
    );
  });

  it("leaves runs begun before the range out of the question steps, and lists them", () => {
    const steps = body("ap_survey_steps");
    // Begun earlier by any of the three marks a start is dated by: a step, the draft, the survey.
    expect(steps).toMatch(/earlier AS \(/);
    for (const mark of [
      /FROM survey_behavior_event e\s+WHERE e\.session_id = w\.session_id AND e\.created_at < b\.since_ts/,
      /FROM survey_partial_save d\s+WHERE d\.session_id = w\.session_id AND d\.started_at < b\.since_ts/,
      /FROM survey_submission s\s+WHERE s\.session_id = w\.session_id AND s\.start_date_time < b\.since_ts/,
    ])
      expect(steps).toMatch(mark);
    expect(steps).toMatch(/e\.session_id NOT IN \(SELECT session_id FROM earlier\)/);
    expect(steps).toMatch(
      /'earlier', \(SELECT coalesce\(json_agg\(DISTINCT x\.session_id\), '\[\]'::json\) FROM earlier x\)/
    );
  });

  it("takes a survey as pay to start's only when a completed purchase claimed it, as its page does", () => {
    const facts = body("ap_facts");
    expect(facts).toMatch(
      /pts_subs AS \(\s+SELECT DISTINCT p\.consumed_submission_id AS sid\s+FROM prepaid_report_access p\s+WHERE p\.consumed_submission_id IS NOT NULL AND p\.offer IS NOT NULL\s+AND p\.paid_at IS NOT NULL AND p\.status IN \('succeeded', 'refunded'\)/
    );
    // On every finisher, start, payment, refund, checkout, quote and lifetime sale; never a
    // tracker's label.
    expect(count(facts, /IN \(SELECT sid FROM pts_subs\)/)).toBe(7);
    expect(facts).toMatch(/'pts', s\.id IN \(SELECT sid FROM pts_subs\)\)/);
    // The report's checkouts only: pay to start's own purchase is its page's (written once paid).
    expect(facts).toMatch(
      /AND coalesce\(p\.metadata->>'journey', ''\) <> 'pay_to_start'\s+AND o\.opened >= b\.since_ts/
    );
    expect(facts).not.toMatch(/journey'?, ''\) = 'pay_to_start'|pay_to_start_submission/);
  });

  it("dates a payment by when it was paid, not when its row was written (a claimed pay-to-start purchase)", () => {
    const facts = body("ap_facts");
    const paid = "coalesce(p.payment_date_time, p.created_date_time)";
    // The money's and the refunds' day and range, and each finisher's first paid sale.
    expect(
      count(facts, new RegExp(esc(`(${paid} AT TIME ZONE 'Europe/Berlin')::date AS day`)))
    ).toBe(2);
    expect(
      count(facts, new RegExp(esc(`AND ${paid} >= b.since_ts AND ${paid} < b.until_ts`)))
    ).toBe(2);
    expect(facts).toMatch(new RegExp(esc(`min(${paid}) FILTER (WHERE p.amount > 0) AS paid_at`)));
  });

  it("never takes a reader's device from a quote a reminder job made", () => {
    // The finisher's, the payments', the checkouts' and the quotes' device all skip them.
    expect(count(body("ap_facts"), /q2?\.id NOT IN \(SELECT id FROM cron_q\)/)).toBe(4);
    expect(body("ap_facts")).toMatch(/WHEN q\.id IN \(SELECT id FROM cron_q\)/);
    expect(body("ap_question_answers")).toMatch(/q2\.id NOT IN \(SELECT id FROM cron_q\)/);
  });

  it("keeps a pre-2.0 quote's price only where a real payment was made on it", () => {
    expect(body("ap_facts")).toMatch(
      /EXISTS \(SELECT 1 FROM payment p WHERE p\.pricing_quote_id = q\.id AND p\.status = 'succeeded'\s+AND coalesce\(p\.is_test, false\) = false AND p\.amount > 0\)/
    );
    expect(body("ap_facts")).not.toMatch(/q\.purchased_at IS NOT NULL/);
  });

  it("reads gender, relationship and country from the survey's own answers first", () => {
    expect(body("ap_facts")).toMatch(/coalesce\(o\.gender, up\.gender\) AS gender/);
    expect(body("ap_question_answers")).toMatch(/'gender', coalesce\(own\.gender, up\.gender\)/);
  });

  it("tells tablets apart only in ranges from 17 Oct 2026, in every reader", () => {
    for (const fn of ["ap_facts", "ap_question_answers"]) {
      const b = body(fn);
      const flags = count(b, /e\.is_tablet\)/) + count(b, /t\.is_tablet\)/);
      expect(flags).toBeGreaterThan(0);
      expect(count(b, /p_from >= DATE '2026-10-17'/)).toBeGreaterThanOrEqual(
        fn === "ap_facts" ? 5 : 1
      );
    }
  });

  it("lets the 78h call invite, which had no report link, end no email's window", () => {
    expect(body("ap_report_extras")).toMatch(/y\.stage <> '78h_no_unlock'/);
    expect(body("ap_report_extras")).not.toMatch(/lead\(x\.sent_at\)/);
  });

  it("lets the catalog keep notes on Search Console's tables, and its rollback drop them", () => {
    expect(LATEST).toMatch(/'ads'::text, 'gsc'::text\]\)\)/);
    expect(LATEST_ROLLBACK).toMatch(/DELETE FROM public\.admin_field_note WHERE source = 'gsc';/);
  });
});

describe("the guided tour's SQL (ap_report_tour)", () => {
  const TOUR = readFileSync("supabase/migrations/20261018210100_ap_report_tour.sql", "utf8");
  const TOUR_DOWN = readFileSync(
    "supabase/rollbacks/20261018210100_ap_report_tour_down.sql",
    "utf8"
  );

  it("knows the tour's own stops, and places a run only when every stop it carries is one", () => {
    const known = /coalesce\(x->>'id', ''\) NOT IN \(([^)]*)\)/.exec(TOUR)?.[1] ?? "";
    expect(known.split(",").map((s) => s.trim().replace(/'/g, ""))).toEqual([...TOUR_STEP_IDS]);
  });

  it("casts a stop's time and Back presses only once they are whole numbers", () => {
    for (const key of ["ms", "back"]) {
      const field = esc(`(x.value->>'${key}')`);
      const casts = count(TOUR, new RegExp(`${field}::`));
      const guarded = count(
        TOUR,
        new RegExp(`CASE WHEN x\\.value->>'${key}' ~ '\\^\\[0-9\\]\\{1,\\d+\\}\\$' THEN ${field}::`)
      );
      expect(casts).toBeGreaterThan(0);
      expect(guarded).toBe(casts);
    }
  });

  it("reads first runs' starts and ends alone, staff out, for the service role only", () => {
    expect(TOUR).toMatch(
      /a\.event_type IN \('tour_started', 'tour_completed', 'tour_skipped', 'tour_left'\)\s+AND a\.metadata->>'trigger' = 'auto'/
    );
    expect(TOUR).toMatch(/NOT EXISTS \(SELECT 1 FROM staff WHERE staff\.id = s\.user_id\)/);
    const head = TOUR.slice(TOUR.indexOf("CREATE OR REPLACE FUNCTION"), TOUR.indexOf("$function$"));
    expect(head).toMatch(/SECURITY DEFINER/);
    expect(head).toMatch(/SET search_path TO 'public', 'pg_temp'/);
    expect(TOUR).toMatch(
      /REVOKE ALL ON FUNCTION public\.ap_report_tour\(date, date\) FROM PUBLIC, anon, authenticated;/
    );
    expect(TOUR).toMatch(
      /GRANT EXECUTE ON FUNCTION public\.ap_report_tour\(date, date\) TO service_role;/
    );
    expect(TOUR_DOWN).toMatch(/DROP FUNCTION IF EXISTS public\.ap_report_tour\(date, date\);/);
  });
});

// 20261213003000 replaces ap_facts and ap_emails again (AP audit, 12-13 Dec 2026): production's
// bodies with four readings fixed, each run read-only on production first.
describe("AP readers' SQL, as 20261213003000 reads", () => {
  const SQL = readFileSync(
    "supabase/migrations/20261213003000_ap_crawler_disputes_redirects.sql",
    "utf8"
  );
  const DOWN = readFileSync(
    "supabase/rollbacks/20261213003000_ap_crawler_disputes_redirects_down.sql",
    "utf8"
  );
  const NEWSLETTER = readFileSync("supabase/migrations/20261204150000_newsletter.sql", "utf8");
  const facts = body(SQL, "ap_facts");
  const answers = body(SQL, "ap_question_answers");
  const emails = body(SQL, "ap_emails");
  // How the crawler's quotes are told: made by the request that records its report session.
  const MADE_IN_ITS_SESSION =
    "q.created_date_time BETWEEN rs.started_at - interval '1 minute' AND rs.started_at + interval '1 minute'";
  // The lines of a that b no longer has (each line once, trimmed): what the migration took out.
  const removed = (a: string, b: string) => {
    const left = b.split("\n").map((l) => l.trim());
    return a
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => {
        const i = left.indexOf(l);
        if (i >= 0) left.splice(i, 1);
        return l !== "" && i < 0;
      });
  };

  it("changes production's bodies only where it means to, and the rollback puts them back", () => {
    expect(body(DOWN, "ap_facts")).toBe(body(LATEST, "ap_facts"));
    expect(body(DOWN, "ap_question_answers")).toBe(body(LATEST, "ap_question_answers"));
    expect(body(DOWN, "ap_emails")).toBe(body(NEWSLETTER, "ap_emails"));
    expect(removed(body(LATEST, "ap_question_answers"), answers)).toEqual([]);
    expect(removed(body(LATEST, "ap_facts"), facts).sort()).toEqual(
      [
        "WHERE p.status = 'succeeded' AND coalesce(p.is_test, false) = false",
        "'refunded', (p.status = 'refunded' OR coalesce(p.refund_amount, 0) > 0),",
        "WHERE p.status IN ('succeeded', 'refunded') AND coalesce(p.is_test, false) = false AND p.amount > 0",
        "AND e.amount > 0 AND e.status IN ('succeeded', 'refunded')",
        "WHERE p.status = 'succeeded' AND coalesce(p.is_test, false) = false",
        "p.metadata->>'plan' AS plan, p.amount, p.refund_amount, (p.status = 'refunded') AS full_refund,",
        "AND e.amount > 0 AND e.status IN ('succeeded', 'refunded')",
        "WHERE (p.status = 'refunded' OR (p.status = 'succeeded' AND coalesce(p.refund_amount, 0) > 0))",
        "WHERE p.status = 'succeeded' AND coalesce(p.is_test, false) = false AND p.amount > 0",
      ].sort()
    );
    expect(removed(body(NEWSLETTER, "ap_emails"), emails)).toEqual([
      "AND NOT EXISTS (SELECT 1 FROM staff WHERE staff.id = rs.user_id))",
    ]);
  });

  it("never reads a quote Google's ad crawler made as the reader's device", () => {
    // Its quotes (crawler_q) join the reminder job's (cron_q), which every device reading leaves out.
    const crawler = facts.slice(facts.indexOf("crawler_q AS ("), facts.indexOf("cron_q AS ("));
    expect(crawler).toMatch(
      /SELECT q\.id\s+FROM report_price_quote q\s+JOIN report_session rs ON rs\.personal_report_id = q\.personal_report_id/
    );
    expect(crawler).toContain(`WHERE coalesce(rs.user_agent, '') ~* ${CRAWLERS}`);
    expect(crawler).toContain(MADE_IN_ITS_SESSION);
    const cron = facts.slice(facts.indexOf("cron_q AS ("), facts.indexOf("visits AS ("));
    expect(cron).toMatch(/UNION\s+SELECT id FROM crawler_q\s+\),\s*$/);
    // The Survey page's answers read the device the same way.
    const answersCron = answers.slice(
      answers.indexOf("cron_q AS ("),
      answers.indexOf("SELECT json_build_object(")
    );
    expect(answersCron).toContain(`AND coalesce(rs.user_agent, '') ~* ${CRAWLERS}`);
    expect(answersCron).toContain(MADE_IN_ITS_SESSION);
    expect(answers).toContain("AND q2.id NOT IN (SELECT id FROM cron_q)");
    // The same crawlers the reading leaves out of a reader's sessions.
    expect(facts).toContain(`coalesce(rs.user_agent, '') !~* ${CRAWLERS}`);
  });

  it("leaves the crawler's quotes out of the prices table, unless a person came back after one", () => {
    const quotes = facts.slice(
      facts.indexOf("  quotes AS ("),
      facts.indexOf("intro_cards (step, card)")
    );
    expect(quotes).toMatch(
      /AND NOT \(q\.id IN \(SELECT id FROM crawler_q\)\s+AND NOT EXISTS \(SELECT 1 FROM report_session h\s+WHERE h\.personal_report_id = q\.personal_report_id AND h\.started_at > q\.created_date_time/
    );
    expect(quotes).toContain(`AND coalesce(h.user_agent, '') !~* ${CRAWLERS}))`);
  });

  it("counts a disputed payment as paid until the dispute is lost, then as a refund in full", () => {
    expect(facts).toMatch(
      /lost AS \(\s+SELECT w\.payment_id AS id FROM payment_webhook_event w\s+WHERE w\.event_type = 'charge\.dispute\.closed' AND w\.payment_id IS NOT NULL\s+AND coalesce\(w\.event_data->>'status', ''\) <> 'won'\s+\)/
    );
    // A finisher's sales, the range's sales and the quotes' sales.
    const sale =
      /WHERE \(p\.status = 'succeeded' OR \(p\.status = 'disputed' AND p\.id NOT IN \(SELECT id FROM lost\)\)\)\s+AND coalesce\(p\.is_test, false\) = false/;
    expect(count(facts, sale)).toBe(3);
    // The refunds: a dispute lost is one in full, of the whole amount.
    expect(facts).toMatch(/OR \(p\.status = 'disputed' AND p\.id IN \(SELECT id FROM lost\)\)\)/);
    expect(facts).toMatch(
      /coalesce\(p\.refund_amount, p\.amount\) AS refund_amount, \(p\.status <> 'succeeded'\) AS full_refund/
    );
    // A person's sales, flagged once refunded or lost; an earlier pre-unlock still makes an upgrade.
    expect(facts).toMatch(
      /'refunded', \(p\.status = 'refunded' OR coalesce\(p\.refund_amount, 0\) > 0 OR p\.id IN \(SELECT id FROM lost\)\)/
    );
    expect(count(facts, /status IN \('succeeded', 'refunded', 'disputed'\)/)).toBe(3);
  });

  it("leaves out the visits our own redirect domains referred: infra's list, and the cards'", () => {
    const visits = facts.slice(facts.indexOf("visits AS ("), facts.indexOf("cand AS ("));
    const hosts = [...visits.match(/NOT IN \(([^)]*)\)/)![1]!.matchAll(/'([^']+)'/g)].map(
      (m) => m[1]
    );
    expect(hosts).toEqual(REDIRECT_HOSTS);
    expect([...REDIRECT_HOSTS].sort()).toEqual(
      [...stageConfig("prod", "000000000000").redirectDomains].sort()
    );
  });

  it("counts an email's report as opened only by a person's report session", () => {
    const open = emails.slice(
      emails.indexOf("WHEN 'open_report'"),
      emails.indexOf("WHEN 'buy_full'")
    );
    expect(open).toContain(`AND coalesce(rs.user_agent, '') !~* ${CRAWLERS})`);
  });
});

describe("the info cards read as 20261213003000's readers do", () => {
  const cards = Object.entries(FIELDS);
  const keys = (bad: (text: string) => boolean) =>
    cards.filter(([, d]) => bad(d.query.text)).map(([k]) => k);

  it("leave our redirect domains' visits out wherever they count the free funnel's visits", () => {
    // Search & AI and the AI influencers read their own visits by host or tag (search-ai.ts,
    // influencers.ts), never a redirect domain's.
    const own = /^traffic\.(aiVisitors|aiVisits|searchAi|aiVisitsWeek|saVisits)$/;
    const list = REDIRECT_HOSTS.map((h) => `'${h}'`).join(", ");
    const short = cards
      .filter(([k, d]) => !own.test(k) && d.query.text.includes("<> 'pay_to_start'"))
      .filter(
        ([, d]) => count(d.query.text, /'unique_visitor'/) > d.query.text.split(list).length - 1
      )
      .map(([k]) => k);
    expect(short).toEqual([]);
  });

  it("leave Google's ad crawler's quotes out of every device they read", () => {
    const reminder =
      /q\.device_type = 'Desktop' (AND|and) q\.created_date_time > [fs]\.created_date_time \+ interval '1 hour'/;
    expect(keys((t) => reminder.test(t)).length).toBeGreaterThan(10);
    expect(
      keys((t) => reminder.test(t) && !t.includes(`coalesce(rs.user_agent, '') ~* ${CRAWLERS}`))
    ).toEqual([]);
  });

  it("leave the crawler's quotes out of the prices card, unless a person came back after one", () => {
    const prices = keys((t) =>
      t.includes("-- Readers, not quotes: a reader is quoted every plan on sale at once.")
    );
    expect(prices.length).toBeGreaterThan(0);
    expect(
      keys(
        (t) =>
          t.includes("-- Readers, not quotes: a reader is quoted every plan on sale at once.") &&
          !(
            t.includes(`and coalesce(rs.user_agent, '') ~* ${CRAWLERS}`) &&
            t.includes(`and coalesce(h.user_agent, '') !~* ${CRAWLERS}))`)
          )
      )
    ).toEqual([]);
  });

  it("count an email's report as opened only by a person's report session", () => {
    const open = /when 'open_report' then \(select min\(rs\.started_at\)/;
    expect(keys((t) => open.test(t)).length).toBeGreaterThan(5);
    expect(
      keys((t) => open.test(t) && !t.includes(`coalesce(rs.user_agent, '') !~* ${CRAWLERS}`))
    ).toEqual([]);
  });

  it("count a disputed payment as a sale on the Payment page until the dispute is lost", () => {
    const payment = cards.filter(([k]) => k.startsWith("payment."));
    expect(
      payment
        .filter(([, d]) =>
          /p\.status = 'succeeded' and not coalesce\(p\.is_test/.test(d.query.text)
        )
        .map(([k]) => k)
    ).toEqual([]);
    const sales = payment.filter(([, d]) =>
      d.query.text.includes("(p.status = 'disputed' and not exists")
    );
    expect(sales.length).toBeGreaterThan(10);
  });
});

describe("AP readers' SQL, as 20261214220000 reads", () => {
  const SQL = readFileSync(
    "supabase/migrations/20261214220000_ap_survey_versions_crawler_paywall.sql",
    "utf8"
  );
  const DOWN = readFileSync(
    "supabase/rollbacks/20261214220000_ap_survey_versions_crawler_paywall_down.sql",
    "utf8"
  );
  const PRIOR = readFileSync(
    "supabase/migrations/20261213003000_ap_crawler_disputes_redirects.sql",
    "utf8"
  );
  const facts = body(SQL, "ap_facts");
  const steps = body(SQL, "ap_survey_steps");
  // The lines of a that b no longer has, trimmed: what the migration took out.
  const removed = (a: string, b: string) => {
    const left = b.split("\n").map((l) => l.trim());
    return a
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => {
        const i = left.indexOf(l);
        if (i >= 0) left.splice(i, 1);
        return l !== "" && i < 0;
      });
  };
  it("changes production's bodies only where it means to, and the rollback puts them back", () => {
    expect(signatures(SQL)).toEqual(signatures(DOWN));
    expect(body(DOWN, "ap_facts")).toBe(body(PRIOR, "ap_facts"));
    expect(body(DOWN, "ap_survey_steps")).toBe(body(LATEST, "ap_survey_steps"));
    expect(removed(body(PRIOR, "ap_facts"), facts).sort()).toEqual(
      [
        "min(q.paywall_reached_at) AS paywall_at,",
        "q.checkout_started_at, q.paywall_reached_at,",
      ].sort()
    );
    expect(removed(body(LATEST, "ap_survey_steps"), steps)).toEqual([
      "'first_asked', (SELECT coalesce(json_object_agg(f.q_id, f.at), '{}'::json) FROM first_asked f)",
    ]);
    // Same grants as before.
    for (const fn of ["ap_facts", "ap_survey_steps"]) {
      expect(SQL).toContain(
        `REVOKE ALL ON FUNCTION public.${fn}(date, date) FROM PUBLIC, anon, authenticated;`
      );
      expect(SQL).toContain(`GRANT EXECUTE ON FUNCTION public.${fn}(date, date) TO service_role;`);
    }
  });

  it("reads each question's steps per version: Survey 2.0's, the classic survey's and the test's Control", () => {
    const versions = steps.slice(steps.indexOf("runs_v AS ("), steps.indexOf("steps_v AS ("));
    // A 2.0 run began from the switch-on and was never on the name question, which classic runs open on.
    expect(versions).toContain(
      "WHEN r.began < TIMESTAMPTZ '2026-11-28 17:01:45+00' THEN ARRAY['classic']"
    );
    expect(versions).toContain("WHEN NOT r.named THEN ARRAY['survey2']");
    expect(versions).toContain("bool_or(e.q_id = '00001') AS named");
    // The test's Control leaves pay to start's buyers out, as survey.ts does.
    expect(versions).toMatch(
      /p\.survey_session_id = r\.session_id AND p\.paid_at IS NOT NULL\)\s+THEN ARRAY\['classic'\]\s+ELSE ARRAY\['classic', 'control2'\]/
    );
    // Each version's figures by the same rules as every version's together.
    const perVersion = steps.slice(steps.indexOf("steps_v AS ("), steps.indexOf("last_step AS ("));
    expect(perVersion).toContain(
      "FILTER (WHERE ev.direction = 'back' AND NOT ev.walking_out) AS went_back"
    );
    expect(perVersion).toContain(
      "FILTER (WHERE ev.ms IS NOT NULL AND NOT ev.after_walk) AS median_ms"
    );
    expect(perVersion).toContain(
      "FILTER (WHERE ev.answered IS FALSE AND ev.direction = 'forward') AS skipped"
    );
    expect(steps).toContain(
      "'v', s.version, 'q_id', s.q_id, 'went_back', s.went_back, 'skipped', s.skipped,"
    );
    // Every key the deployed page reads stays.
    for (const key of ["steps", "exits", "staff", "earlier", "orders", "first_asked"])
      expect(steps).toContain(`'${key}', (SELECT`);
  });
});

/**
 * Google's ad crawler (AdsBot-Google) opens readers' report links days later, and its "paywall
 * reached" mark used to take the reader's place. /api/price keeps it apart from 20261215150000, in
 * its own column, and the migration moves the marks ap_facts used to leave out (its crawler_pw: a
 * mark within two minutes after a crawler's report session began) into it.
 */
describe("Google's ad crawler's paywall marks, kept apart (20261215150000)", () => {
  const SQL = readFileSync("supabase/migrations/20261215150000_crawler_paywall_label.sql", "utf8");
  const DOWN = readFileSync(
    "supabase/rollbacks/20261215150000_crawler_paywall_label_down.sql",
    "utf8"
  );
  const WINDOWED = readFileSync(
    "supabase/migrations/20261214220000_ap_survey_versions_crawler_paywall.sql",
    "utf8"
  );
  const PRIOR = readFileSync(
    "supabase/migrations/20261213003000_ap_crawler_disputes_redirects.sql",
    "utf8"
  );
  // crawler_pw's SELECT, as 20261214220000's ap_facts has it.
  const crawlerPw = (() => {
    const facts = body(WINDOWED, "ap_facts");
    const cte = facts.slice(facts.indexOf("  crawler_pw AS (\n") + "  crawler_pw AS (\n".length);
    return cte.slice(0, cte.indexOf("\n  ),"));
  })();

  it("adds the crawler's own column under a lock timeout: nullable, no default, no rewrite", () => {
    expect(SQL).toMatch(/^BEGIN;$/m);
    expect(SQL).toMatch(/^COMMIT;$/m);
    expect(SQL).toContain("SET LOCAL lock_timeout = '5s';");
    expect(SQL).toContain(
      "ALTER TABLE public.report_price_quote\n  ADD COLUMN IF NOT EXISTS crawler_paywall_reached_at timestamptz;"
    );
    expect(SQL).toContain(
      "COMMENT ON COLUMN public.report_price_quote.crawler_paywall_reached_at IS"
    );
    const alter = SQL.slice(
      SQL.indexOf("ALTER TABLE"),
      SQL.indexOf(";", SQL.indexOf("ALTER TABLE"))
    );
    expect(alter).not.toMatch(/DEFAULT|NOT NULL/i);
    expect(statements(SQL)).not.toMatch(/\bDROP\b/i);
  });

  it("moves exactly the marks ap_facts left out, keeps the first of each, and can run again", () => {
    expect(crawlerPw).toContain(`WHERE coalesce(rs.user_agent, '') ~* ${CRAWLERS}`);
    expect(crawlerPw).toContain(
      "AND q.paywall_reached_at BETWEEN rs.started_at AND rs.started_at + interval '2 minutes'"
    );
    expect(SQL).toContain(
      [
        "UPDATE public.report_price_quote",
        "   SET crawler_paywall_reached_at = least(crawler_paywall_reached_at, paywall_reached_at),",
        "       paywall_reached_at = NULL",
        " WHERE id IN (",
        crawlerPw,
        " );",
      ].join("\n")
    );
    // A mark it moved has no paywall_reached_at left, so a second run finds only marks made since.
    expect(count(statements(SQL), /UPDATE /g)).toBe(1);
  });

  it("puts ap_facts back as it was before the workaround: no crawler_pw, no two-minute window", () => {
    expect(signatures(SQL)).toEqual(["ap_facts(p_from date, p_to date)"]);
    expect(body(SQL, "ap_facts")).toBe(body(PRIOR, "ap_facts"));
    expect(body(SQL, "ap_facts")).toContain("min(q.paywall_reached_at) AS paywall_at,");
    expect(body(SQL, "ap_facts")).toContain("q.checkout_started_at, q.paywall_reached_at,");
    expect(body(SQL, "ap_facts")).not.toMatch(/crawler_pw|crawler_paywall_reached_at/);
    expect(SQL).toContain(
      "REVOKE ALL ON FUNCTION public.ap_facts(date, date) FROM PUBLIC, anon, authenticated;"
    );
    expect(SQL).toContain("GRANT EXECUTE ON FUNCTION public.ap_facts(date, date) TO service_role;");
  });

  it("leaves no function, as the latest migration makes it, reading crawler_pw or its window", () => {
    const latest = new Map<string, string>();
    for (const f of readdirSync("supabase/migrations").sort()) {
      const s = readFileSync(`supabase/migrations/${f}`, "utf8");
      for (const m of s.matchAll(
        /CREATE (?:OR REPLACE )?FUNCTION (?:public\.)?(\w+)\(([^)]*)\)[\s\S]*?AS (\$\w*\$)([\s\S]*?)\3/g
      ))
        latest.set(`${m[1]}(${m[2]})`, m[4]!);
    }
    expect(latest.size).toBeGreaterThan(100);
    expect(latest.get("ap_facts(p_from date, p_to date)")).toBe(body(SQL, "ap_facts"));
    expect(
      [...latest].filter(([, b]) => /crawler_pw|interval '2 minutes'/.test(b)).map(([k]) => k)
    ).toEqual([]);
  });

  it("rolls back: the marks back first, then 20261214220000's ap_facts, then the column dropped", () => {
    expect(DOWN).toContain("SET LOCAL lock_timeout = '5s';");
    expect(signatures(DOWN)).toEqual(signatures(SQL));
    expect(body(DOWN, "ap_facts")).toBe(body(WINDOWED, "ap_facts"));
    const back = DOWN.indexOf(
      "SET paywall_reached_at = coalesce(paywall_reached_at, crawler_paywall_reached_at)"
    );
    const drop = DOWN.indexOf(
      "ALTER TABLE public.report_price_quote DROP COLUMN IF EXISTS crawler_paywall_reached_at;"
    );
    expect(back).toBeGreaterThan(0);
    expect(drop).toBeGreaterThan(DOWN.indexOf("CREATE OR REPLACE FUNCTION public.ap_facts("));
    expect(DOWN.indexOf("CREATE OR REPLACE FUNCTION public.ap_facts(")).toBeGreaterThan(back);
  });
});

describe("the info cards read as the latest readers do", () => {
  const cards = Object.entries(FIELDS);

  it("read a paywall mark as a reader's: the crawler's are in their own column, never counted", () => {
    const stamp = /paywall_reached_at (is not null|IS NOT NULL)/;
    expect(cards.filter(([, d]) => stamp.test(d.query.text)).length).toBeGreaterThan(2);
    for (const [k, d] of cards) {
      expect(d.query.text, k).not.toMatch(/crawler_pw|interval '2 minutes'/);
      expect(statements(d.query.text), k).not.toContain("crawler_paywall_reached_at");
      expect(JSON.stringify(d), k).not.toMatch(/two minutes/);
    }
  });

  it("read each question's time per version, as ap_survey_steps does", () => {
    for (const k of ["survey.medianTime", "survey.timeSoFar"]) {
      const text = FIELDS[k]!.query.text;
      expect(text).toContain("WHEN NOT r.named THEN ARRAY['survey2']");
      expect(text).toContain("GROUP BY v.version, e.q_id");
    }
    expect(FIELDS["survey.skipped"]!.query.text).toContain(
      "sk.version = f.version AND sk.q_id = f.q_id"
    );
  });
});

// 20261229210000 replaces ap_emails once more (29 Dec 2026): two guides are sold by email now.
describe("a guide email's sales, as 20261229210000 counts them", () => {
  const NAME = "20261229210000_ap_emails_own_guide";
  const emails = (file: string) =>
    statements(body(readFileSync(`supabase/${file}.sql`, "utf8"), "ap_emails"))
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
  const before = emails("migrations/20261214100000_ap_emails_guide_goal");
  const OWN_GUIDE = GUIDE_EMAILS.map((e) => `WHEN '${e.def.stage}' THEN '${e.guide}'`).join(" ");

  it("counts only the guide the email sells, changes nothing else, and rolls back", () => {
    const after = emails(`migrations/${NAME}`);
    const line = `AND gp.guide = CASE r.stage ${OWN_GUIDE} END`;
    expect(after.filter((l) => l === line)).toHaveLength(1);
    expect(after.filter((l) => l !== line)).toEqual(before);
    expect(emails(`rollbacks/${NAME}_down`)).toEqual(before);
  });

  it("shows the same condition in the page's own query", () => {
    expect(PER_READER.toLowerCase()).toContain(
      `gp.guide = case p.stage ${OWN_GUIDE.toLowerCase()} end`
    );
  });
});
