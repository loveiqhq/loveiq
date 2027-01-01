import { readFile } from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { z } from "zod";
import { REPORT_ACCESS_TOKEN_REGEX } from "@features/checkout/server/reportPurchase";
import { mayReadChapter, type ReportAccessPlan } from "@features/report/server/access";
import { fromArchetypeSlug, KNOWN_ARCHETYPES } from "@features/report/server/archetypeSlug";
import { currentRecording } from "@features/report/server/chapterAudio";
import { ownerMeetsInitialGate } from "@features/report/server/initialUnlockGate";
import {
  getReportAccessPlanForSubmission,
  resolveUnlockedArchetypes,
  resolveUnlockedArchetypeTiers,
  supabaseServiceFetch,
} from "@features/report/server/personalReport";
import {
  REPORT_SHARE_TOKEN_REGEX,
  resolveOwnerFromAccessToken,
  resolveShareFromToken,
} from "@features/report/server/shareAccess";
import { verifyCookieForShare } from "@features/report/server/shareVerify";
import { isNonProdDeploy } from "@shared/env/is-non-prod-deploy";
import { isFeatureEnabled } from "@shared/flags/system-flags";
import { CircuitOpenError } from "@shared/http/circuit-breaker";
import { checkRateLimit, getClientIp } from "@shared/http/ratelimit";
import logger from "@shared/observability/logger";

/**
 * GET /api/report/audio?token=…&archetype=<slug>&sectionId=<chapter>: one chapter of the report,
 * read aloud (features/report/server/chapterAudio.ts), to a reader who may read it in full.
 *
 * The checks are /api/report's own. Its other way in, the survey's session, is not taken here:
 * that one needs a CSRF header, which an audio element can't send, and the report hands its
 * session readers their token anyway.
 */

const RATE_LIMIT = { bucket: "report-audio", limit: 60, windowMs: 60_000 };

const tokenSchema = z
  .string()
  .refine((token) => REPORT_ACCESS_TOKEN_REGEX.test(token) || REPORT_SHARE_TOKEN_REGEX.test(token));
const chapterSchema = z.object({
  archetype: z.string().transform(fromArchetypeSlug).pipe(z.enum(KNOWN_ARCHETYPES)),
  sectionId: z.string().regex(/^[a-z0-9_]{1,80}$/),
});

const refuse = (status: number, error: string, headers: Record<string, string> = {}) =>
  NextResponse.json({ error }, { status, headers: { "Cache-Control": "no-store", ...headers } });

/** Why this reader may not have the chapter, or null when they may. Throws on a failed lookup. */
async function refusalFor(
  request: Request,
  token: string,
  { archetype, sectionId }: z.infer<typeof chapterSchema>
): Promise<NextResponse | null> {
  const share = REPORT_SHARE_TOKEN_REGEX.test(token) ? await resolveShareFromToken(token) : null;
  const report = share ?? (await resolveOwnerFromAccessToken(token));
  if (!report) return refuse(404, "Report not found.");
  if (share && !verifyCookieForShare(request, share.share.id, share.share.recipient_email)) {
    return refuse(401, "Please confirm your email first.");
  }

  const scoring = await supabaseServiceFetch(
    `/rest/v1/scoring_result?survey_submission_id=eq.${report.submissionId}&select=primary_archetype,v5_primary_archetype&limit=1`
  );
  if (!scoring.ok) throw new Error("scoring_lookup_failed");
  const [score] = (await scoring.json()) as {
    primary_archetype: string;
    v5_primary_archetype: string | null;
  }[];
  if (!score) return refuse(404, "Report not found.");
  const primaryArchetype = score.v5_primary_archetype || score.primary_archetype;

  const access = await getReportAccessPlanForSubmission(
    report.submissionId,
    undefined,
    primaryArchetype
  );
  // Before the EUR 1.99 gate there is no report to listen to, its free chapters included.
  const holdsNothing = !access.anyPlan && !access.initialUnlock;
  if (!share && holdsNothing && (await ownerMeetsInitialGate(report))) {
    return refuse(403, "Not available.");
  }
  // The paywall's kill switch opens every report to its owner; a friend sees what was bought.
  const paywalled = share !== null || (await isFeatureEnabled("report_paywall_enforced", true));
  const accessPlan: ReportAccessPlan = paywalled ? access.accessPlan : "all_reports";
  const held = {
    accessPlan,
    archetypeTiers: access.archetypeTiers,
    columnValues: access.unlockedArchetypeColumn,
    primaryArchetype,
  };
  const mayRead =
    resolveUnlockedArchetypes(held).includes(archetype) &&
    mayReadChapter({
      sectionId,
      accessPlan,
      // eslint-disable-next-line security/detect-object-injection -- one of KNOWN_ARCHETYPES (chapterSchema)
      archetypeTier: resolveUnlockedArchetypeTiers(held)[archetype] ?? null,
      initialUnlock: access.initialUnlock && archetype === primaryArchetype,
    });
  return mayRead ? null : refuse(403, "Not available.");
}

/**
 * The piece a Range header asks for, both ends included: null for the whole file (no range, or
 * one we can't read, several pieces among them), "unsatisfiable" when nothing of it is there.
 */
function pieceOf(range: string | null, size: number): [number, number] | "unsatisfiable" | null {
  const [, from, to] = /^bytes=(\d*)-(\d*)$/.exec(range ?? "") ?? [];
  if (!from && !to) return null;
  if (from && to && Number(to) < Number(from)) return null;
  // "-500" is the last 500 bytes.
  const first = from ? Number(from) : Math.max(0, size - Number(to));
  const last = from && to ? Math.min(Number(to), size - 1) : size - 1;
  return first < size ? [first, last] : "unsatisfiable";
}

export async function GET(request: Request) {
  if (!(await isFeatureEnabled("report_listen", false))) return refuse(404, "Not found.");

  const rate = await checkRateLimit(getClientIp(request), RATE_LIMIT);
  if (!rate.allowed) {
    return refuse(429, "Please try again later.", {
      "Retry-After": String(Math.ceil((rate.resetAt.getTime() - Date.now()) / 1000)),
    });
  }

  const params = Object.fromEntries(new URL(request.url).searchParams);
  // The page's own preview (/report?preview=1) has no reader behind it. Never on production.
  const isPreview = params.preview === "1" && isNonProdDeploy();
  const token = isPreview ? null : tokenSchema.safeParse(params.token);
  const chapter = chapterSchema.safeParse(params);
  if (token?.success === false || !chapter.success) return refuse(400, "Invalid input");

  try {
    const refusal = token && (await refusalFor(request, token.data, chapter.data));
    if (refusal) return refusal;

    const recording = currentRecording(chapter.data.archetype, chapter.data.sectionId);
    if (!recording) return refuse(404, "Not found.");
    // ponytail: the whole file (about 1 MB) is read for every piece; stream it if one ever grows.
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- a key of our own manifest
    const bytes = await readFile(path.join(process.cwd(), "data/report3-audio", recording.file));

    const piece = pieceOf(request.headers.get("range"), bytes.length);
    if (piece === "unsatisfiable") {
      return new Response(null, {
        status: 416,
        headers: { "Content-Range": `bytes */${bytes.length}`, "Cache-Control": "no-store" },
      });
    }
    const [first, last] = piece ?? [0, bytes.length - 1];
    const response = new Response(bytes.subarray(first, last + 1), {
      status: piece ? 206 : 200,
      headers: {
        "Accept-Ranges": "bytes",
        "Content-Length": String(last - first + 1),
        "Content-Type": "audio/mpeg",
        ...(piece ? { "Content-Range": `bytes ${first}-${last}/${bytes.length}` } : {}),
        // The reader's own browser may keep it for a while, so jumping back asks for nothing.
        "Cache-Control": "private, max-age=3600",
      },
    });
    // Next.js drops the length a route sets (since 16.4.5, vercel/next.js#101854), and without one
    // CloudFront sends the whole file for a range, which an iPhone won't play. Next only knows the
    // name in small letters, so it gets it in capitals.
    // ponytail: delete this once Next keeps the length; the test that reads the wire tells.
    const { headers } = response;
    const each = headers.forEach.bind(headers);
    headers.forEach = (tell) =>
      each((value, name) =>
        tell(value, name === "content-length" ? "Content-Length" : name, headers)
      );
    return response;
  } catch (err) {
    if (err instanceof CircuitOpenError) return refuse(503, "Service temporarily unavailable.");
    logger.error({ err }, "Error sending a chapter's recording");
    return refuse(500, "Unable to process request.");
  }
}
