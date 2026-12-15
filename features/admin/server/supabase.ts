import { fetchWithTimeout } from "@shared/http/fetch-with-timeout";
import { getBreaker } from "@shared/http/circuit-breaker";
import { supabaseAuthUrl, supabaseRestUrl } from "@shared/env/supabase-urls";
import logger from "@shared/observability/logger";

const TIMEOUT_MS = 8000;

const RPC = "/rest/v1/rpc/";

/**
 * AP-Analytics' heavy date-range reads (Jarvis's numbers and the daily drop-off jobs read them
 * too): STABLE SQL functions, so they can't write and asking again is safe. Prod, 4-15 Dec 2026:
 * ap_facts took 2.0 s at the median (up to 4.9 MB), ap_survey_steps 3.6 s and
 * get_survey_dropoff_runs 2.0 s. AP's other functions all stayed under 3 s and never timed out,
 * so they are neither queued nor retried.
 */
const HEAVY_AP_READS = new Set(["ap_facts", "ap_survey_steps", "get_survey_dropoff_runs"]);

/** How long a heavy AP read waits before it is asked again after a timeout. */
const RETRY_PAUSE_MS = 1000;

/**
 * How many heavy AP reads one server process sends to the database at once: its two processors.
 * All 13 of AP's statement timeouts in prod, 4-15 Dec 2026, came while 12 or 13 of them ran at
 * once (a Survey page load sends eight, quick filter changes stack them, and the 08:30 UTC
 * drop-off job sent 14); with two or fewer at once, none took over 4.2 s.
 *
 * ponytail: per process, not per database. The web app and the jobs container (crons) have two
 * each, so four can meet at the database (six while a deploy runs both web colours); with up to
 * eight at once none timed out in those days. One shared limit (Redis) if that stops holding.
 */
const HEAVY_AT_ONCE = 2;

/** After waiting this long, a read goes before newer ones: the gateway gives a request 120 s. */
const OLDEST_FIRST_AFTER_MS = 60_000;

let heavyRunning = 0;
const heavyWaiting: Array<{ since: number; go: () => void }> = [];

/**
 * Runs a heavy AP read once a place is free, newest first: a filter change asks for the page now
 * on screen, and the reads of the ranges just left are what can wait. (15 Dec 2026, 13:10 UTC:
 * five Survey loads in about 30 s from one browser as its date range changed; served in order,
 * the last range waited for all of them.) OLDEST_FIRST_AFTER_MS keeps an older one from waiting
 * forever.
 *
 * ponytail: a read that a closed page asked for still runs (it fills the five-minute facts
 * cache), and going back to a range whose reads still wait means waiting behind newer ones.
 * Cancel a closed request's queued reads if that ever shows up.
 */
async function inHeavySlot<T>(read: () => Promise<T>): Promise<T> {
  if (heavyRunning < HEAVY_AT_ONCE) heavyRunning++;
  else await new Promise<void>((go) => heavyWaiting.push({ since: Date.now(), go }));
  try {
    return await read();
  } finally {
    // The place goes straight to the next read, or is given back.
    const oldest = heavyWaiting[0];
    const next =
      oldest && Date.now() - oldest.since >= OLDEST_FIRST_AFTER_MS
        ? heavyWaiting.shift()
        : heavyWaiting.pop();
    if (next) next.go();
    else heavyRunning--;
  }
}

/** Postgres cancelled the call at PostgREST's 8 s statement timeout (57014). */
async function isStatementTimeout(res: Response): Promise<boolean> {
  if (res.ok) return false;
  try {
    return (JSON.parse(await res.clone().text()) as { code?: unknown }).code === "57014";
  } catch {
    return false;
  }
}

/**
 * PostgREST's `max-rows`. A request for more comes back capped at this with NO
 * error, NO warning and NO truncation flag — just fewer rows than exist.
 */
export const POSTGREST_MAX_ROWS = 1000;

/**
 * Warn when a response was silently truncated.
 *
 * Found 2026-09-15: a friction query asked for 50,000 rows of
 * survey_behavior_event, 26,109 existed, and 1,000 came back. Nothing failed.
 * On that 4% slice the worst drop-off question was Q11 at 14%; on the full data
 * it is Q58, the email question, at 21%. The cap did not slow anything down, it
 * changed the answer — and the same shape sits in other callers, e.g.
 * channel-efficiency reads survey_submission with no limit at all and crosses
 * 1,000 rows at a 90-day window.
 *
 * `Content-Range: 0-999/*` says it happened without touching the body, so this
 * costs nothing. A caller that explicitly asked for exactly 1000 is paginating
 * on purpose (the brain ingest loops do) and is left alone.
 */
/**
 * Paths already reported this process. Serverless instances are short-lived and
 * Fluid Compute reuses them, so this bounds repetition without ever hiding a NEW
 * caller: a path not in here is always reported.
 */
const reportedTruncations = new Set<string>();

function warnIfTruncated(path: string, res: Response, paginated = false): void {
  if (paginated) return;
  const range = res.headers.get("content-range");
  if (!range) return;
  const [span, total] = range.split("/");
  /**
   * An EXACT total means nothing was truncated.
   *
   * A count request (HEAD + `Prefer: count=exact`, what fetchExactCount sends)
   * comes back `0-999/11624`: the span is a capped row window that means nothing
   * because there is no body, and the number after the slash is the real total,
   * which is exactly what the caller reads. A row request comes back
   * `0-999/*` — total unknown, 1,000 rows in hand, genuinely truncated.
   *
   * Without this, every counted query logged "rows are MISSING" while returning
   * a correct count: four per weekly digest run. A warning that cries wolf on a
   * correct answer is worse than no warning, because the real one (a friction
   * query silently reading 1,000 of 26,109 rows, which changed which question
   * was the worst) then reads as more of the same noise.
   */
  if (total && total !== "*") return;
  const end = Number(span?.split("-")[1]);
  if (end !== POSTGREST_MAX_ROWS - 1) return;
  /**
   * A caller paginating on purpose passes an OFFSET as well as the limit. Matching
   * on `limit=1000` alone exempted any single unpaged read that happened to ask for
   * exactly a full page — which is what a truncating read looks like, so the one
   * signal this family of bugs depends on was blind to it by construction. Found
   * 2026-09-20 in a reconciler check that read one document's chunks that way.
   */
  if (/[?&]limit=1000(&|$)/.test(path) && /[?&]offset=/.test(path)) return;
  /**
   * ERROR, not warn, and deduped by path.
   *
   * Only `error` and `fatal` are mirrored to Slack by the logger's hook — a warning
   * reaches Vercel's log viewer and therefore nobody. This guard exists to catch a
   * class of bug whose whole character is that it raises no error and returns a
   * plausible wrong answer, so leaving its one signal somewhere unread makes the
   * guard decoration. Checked 2026-09-20: several tables this codebase reads whole
   * are far past the cap — funnel_event 48,183 rows, survey_behavior_event 136,900 —
   * so a caller that truncates is not hypothetical.
   *
   * Deduped by path because the alternative to silence is not spam: one message per
   * distinct broken caller is the information; the same caller repeating it every
   * request is what trains people to mute the channel.
   */
  const route = path.split("?")[0] ?? path;
  if (reportedTruncations.has(route)) return;
  reportedTruncations.add(route);
  logger.error(
    { path: route, returned: POSTGREST_MAX_ROWS },
    "supabase: response hit PostgREST's max-rows cap — rows are MISSING and no error was raised; aggregate in SQL or paginate"
  );
}

interface SupabaseFetchOptions {
  method?: string;
  body?: string;
  headers?: Record<string, string>;
  /**
   * Set by `fetchAllRows` for each page it asks for. A full page is what
   * deliberate pagination LOOKS like, so without this every page of every
   * paginated read fires the truncation warning and the one signal this whole
   * family of bugs depends on starts crying wolf on correct code.
   */
  paginated?: boolean;
  /**
   * Override the 8s default. Needed for the few endpoints whose cost is
   * SERVER-side generation rather than transfer — PostgREST builds its 490 KB
   * OpenAPI document from the schema on every request, which reliably exceeds 8s
   * from a Vercel function even though it is fast from a laptop. Keep the default
   * everywhere else: a slow query should fail, not hang. A heavy AP read's wait
   * for its turn (inHeavySlot) is not counted in it.
   */
  timeoutMs?: number;
  /**
   * The circuit breaker this call counts against. One breaker for every call meant three
   * slow searches in a row opened it for 30 s, and every other read failed with them.
   */
  breaker?: string;
}

/**
 * Shared Supabase REST API fetch helper for admin routes.
 * Wraps fetchWithTimeout + circuit breaker with standard auth headers.
 */
/**
 * Log a write that PostgREST refused.
 *
 * A failed write does not throw: `supabaseFetch` hands back the Response, and
 * 37 of the 182 write call sites never look at it. PostgREST rejects the WHOLE
 * body over one bad column, so a single stale field silently drops the entire
 * row — that is how the consent record went missing, and how the DSR audit log
 * would have failed without a trace (`recordDsrAuditLog` catches a thrown
 * error, which a 400 is not).
 *
 * Observability only: the Response is returned unchanged and no control flow
 * moves, so a caller that already handles its own errors is unaffected.
 *
 * The body is read from a CLONE so the caller still gets an unconsumed stream,
 * and only `code` plus a redacted `message` are logged — a unique-violation
 * message embeds the conflicting value (`Key (email)=(a@b.com) already
 * exists`), which is the user's own data and must not reach the log.
 */
async function warnIfWriteRejected(path: string, method: string, res: Response): Promise<void> {
  if (res.ok) return;
  if (method === "GET" || method === "HEAD") return;
  /**
   * 409 is not a failure here — it is how idempotency is EXPRESSED.
   *
   * `payment_webhook_event.stripe_event_id` is UNIQUE precisely so a replayed
   * Stripe webhook is refused, and fulfillment.ts:722 and :916 both say so in
   * as many words ("treat as already-recorded rather than retrying"). Stripe
   * retries routinely, so logging these at error level would post to the ops
   * Slack channel every time the idempotency guard did its job — noise that
   * teaches people to ignore the channel, which is the opposite of the point.
   *
   * Still logged, at warn: visible when reading logs, not mirrored to Slack
   * (only levels 50/60 are).
   */
  /**
   * AN RPC IS A CALL, NOT A WRITE, and PostgREST makes both a POST.
   *
   * This told us on 2026-09-23:
   *
   *     api_5xx — supabase: write REJECTED — the row was not written and no
   *     error was thrown
   *
   * The request was `POST /rest/v1/rpc/get_conversion_funnel` returning 404 —
   * PGRST202, "no function matches these arguments". `get_conversion_funnel`
   * is a read-only analysis function and the caller had passed `{days: 7}`
   * where it wants `{since_ts, utm_filter}`. Nothing was being written, so
   * nothing was lost; the alert described data loss and sent someone looking
   * for a dropped row that never existed.
   *
   * Every one of our analysis functions is reached this way, so the wording
   * has to tell a failed CALL apart from a refused INSERT.
   */
  const isRpc = path.startsWith(RPC);
  let code: string | undefined;
  let errorCode: string | undefined;
  let message: string | undefined;
  try {
    // PostgREST answers `code` + `message`; Supabase Auth answers `error_code` + `msg`.
    const parsed = JSON.parse(await res.clone().text()) as {
      code?: string | number;
      error_code?: string;
      message?: string;
      msg?: string;
    };
    code = parsed.code === undefined ? undefined : String(parsed.code);
    errorCode = parsed.error_code;
    message = (parsed.message ?? parsed.msg)?.replace(/=\([^)]*\)/g, "=(redacted)").slice(0, 200);
  } catch {
    // Non-JSON body (an HTML error page, or empty). The status alone still locates it.
  }
  /**
   * AN ADMIN WHO ALREADY EXISTS IS NOT A FAILURE EITHER. The admin login and Jarvis's
   * sign-in code both create the auth user before minting a link, and Supabase Auth answers
   * 422 "already registered" for every returning admin: both callers expect it and carry
   * on. Logged at error, it posted "write REJECTED" to #prod-alerts on every admin login
   * (4 on 27 Oct 2026). Any other 422 from that endpoint still alerts.
   */
  const existingUser =
    path.startsWith("/auth/v1/admin/users") &&
    ((res.status === 422 &&
      (errorCode === "email_exists" ||
        errorCode === "user_already_exists" ||
        /already (been )?registered|already exists/i.test(message ?? ""))) ||
      // The same refusal as Auth's database saw it (Mira's change of email, 22 Nov 2026): a 500
      // carrying the unique violation on the users' email.
      (code === "23505" && /users_email_partial_key/.test(message ?? "")));
  const level = res.status === 409 || existingUser ? "warn" : "error";
  /**
   * 57014 IS A TIMEOUT, NOT A REFUSAL: Postgres cancelled the statement at PostgREST's
   * 8 s limit. The alert said "REJECTED" (and for a function call, "PGRST202 means no
   * function matches"), which sent people looking for a bad column or a bad argument
   * when the database was simply too slow at that moment.
   */
  const timedOut = code === "57014";
  const log = level === "warn" ? logger.warn.bind(logger) : logger.error.bind(logger);
  log(
    {
      path: path.split("?")[0],
      method,
      status: res.status,
      code,
      errorCode,
      message,
      kind: isRpc ? "rpc" : "write",
    },
    existingUser
      ? "supabase: auth user already exists — expected, the caller goes on to the sign-in link"
      : level === "warn"
        ? "supabase: write refused as a duplicate — expected when a unique constraint is doing idempotency"
        : timedOut
          ? isRpc
            ? "supabase: a database function call TIMED OUT (statement timeout, 57014) — nothing was written"
            : "supabase: write TIMED OUT (statement timeout, 57014) — the row was not written and no error was thrown"
          : isRpc
            ? "supabase: a database function call was REFUSED — nothing was written" +
              (code === "PGRST202" ? "; PGRST202 means no function matches the arguments sent" : "")
            : "supabase: write REJECTED — the row was not written and no error was thrown"
  );
}

export async function supabaseFetch(
  path: string,
  options: SupabaseFetchOptions = {}
): Promise<Response> {
  // The admin login and Jarvis's sign-in codes call Auth (`/auth/v1/admin/...`) through
  // here too; everything else is the data API.
  const url = path.startsWith("/auth/v1/") ? supabaseAuthUrl() : supabaseRestUrl();
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !serviceRoleKey) {
    throw new Error("Supabase not configured");
  }

  const { method = "GET", body, headers = {} } = options;

  const send = () =>
    getBreaker(options.breaker ?? "supabase").fire(() =>
      fetchWithTimeout(`${url}${path}`, {
        method,
        headers: {
          apikey: serviceRoleKey,
          Authorization: `Bearer ${serviceRoleKey}`,
          "Content-Type": "application/json",
          ...headers,
        },
        body,
        timeoutMs: options.timeoutMs ?? TIMEOUT_MS,
      })
    );

  const rpcName = path.startsWith(RPC) ? path.slice(RPC.length).split("?")[0] : undefined;
  const res = HEAVY_AP_READS.has(rpcName ?? "")
    ? await inHeavySlot(async () => {
        const first = await send();
        /**
         * A heavy AP read that timed out is asked once more, keeping its place. AP's Survey page
         * failed on 9 and 15 Dec 2026 when ap_facts and ap_survey_steps hit the 8 s limit on a
         * busy database; the same read a second later took 1-3 s. Only these named reads: a
         * write is never sent twice. A timeout the retry fixes is a warning in the logs, not an
         * alert in #prod-alerts: nobody has anything to do. If the second try times out too, the
         * usual alert goes out (warnIfWriteRejected) and the page fails as before (15 Dec 2026).
         */
        if (!(await isStatementTimeout(first))) return first;
        logger.warn(
          { path: path.split("?")[0], method, status: first.status, code: "57014", kind: "rpc" },
          `supabase: an AP read TIMED OUT (statement timeout, 57014); asking once more in ${RETRY_PAUSE_MS / 1000} s`
        );
        await new Promise((go) => setTimeout(go, RETRY_PAUSE_MS));
        return send();
      })
    : await send();
  warnIfTruncated(path, res, options.paginated);
  await warnIfWriteRejected(path, method, res);
  return res;
}

/**
 * How many rows match, without transferring any.
 *
 * `Prefer: count=exact` puts the true total after the slash in `Content-Range`,
 * and `Range: 0-0` asks for a single row, so the count is exact however large
 * the table is. This is the answer to `warnIfTruncated` above: a caller that
 * wants a NUMBER should never fetch rows to measure their length, because
 * PostgREST caps the body at 1,000 with no error and the number then freezes
 * there forever.
 *
 * Found on 2026-09-17 in the admin health check, which asked for `Range:
 * 0-49999` on five whole tables and believed it. Every count it reported was
 * exactly 1,000: submissions 1,000 of a real 2,061, reports 1,000 of 2,051,
 * analytics events 1,000 of 21,328.
 *
 * A DISTINCT count has no equivalent header, but an inner embed gets one for
 * free: `personal_report?select=id,report_session!inner(id)` counts the reports
 * that have at least one session, which is `count(DISTINCT personal_report_id)`
 * over rows that still exist. Verified against the SQL: both say 1,968.
 *
 * Returns null when the count cannot be read, never 0 — a failed count and an
 * empty table must not look the same.
 */
export async function countRows(path: string): Promise<number | null> {
  const res = await supabaseFetch(path, {
    headers: { Prefer: "count=exact", Range: "0-0" },
  });
  if (!res.ok) return null;
  const total = res.headers.get("content-range")?.split("/")[1];
  if (!total || total === "*") return null;
  const n = Number(total);
  return Number.isFinite(n) ? n : null;
}

/**
 * Every matching row, by paging past PostgREST's cap.
 *
 * For callers that genuinely need the ROWS, not a count. `Range: 0-49999` does
 * not get you fifty thousand rows — it gets you a thousand, silently — so a
 * caller that wants them all has to ask repeatedly.
 *
 * ORDER IS REQUIRED, and not as a style preference: without a deterministic
 * `order=`, PostgreSQL may return rows in a different physical order between
 * requests, so pages can overlap or skip and the result is quietly wrong in a
 * way that looks like flaky data. A path with no `order=` is refused.
 *
 * Returns null if any page fails. A partial array is the failure this whole
 * family of bugs is made of, so it is never returned.
 */
export async function fetchAllRows<T>(
  path: string,
  options: { maxRows?: number } = {}
): Promise<T[] | null> {
  if (!/[?&]order=/.test(path)) {
    throw new Error(`fetchAllRows needs a deterministic order=: ${path.split("?")[0]}`);
  }
  const maxRows = options.maxRows ?? 100_000;
  const out: T[] = [];
  for (let offset = 0; offset < maxRows; offset += POSTGREST_MAX_ROWS) {
    const end = Math.min(offset + POSTGREST_MAX_ROWS, maxRows) - 1;
    const res = await supabaseFetch(path, {
      headers: { Range: `${offset}-${end}` },
      paginated: true,
    });
    if (!res.ok) return null;
    const page = (await res.json()) as T[];
    out.push(...page);
    // A short page is the last page. Asking again would cost a round trip to
    // learn nothing.
    if (page.length < end - offset + 1) break;
  }
  return out;
}
