import { NextResponse } from "next/server";
import { fromAddress, getMailer, sesKeysSet, type Mailer } from "@shared/emails/mailer";
import { z } from "zod";
import { verifyCsrfToken } from "@shared/http/csrf";
import { isNamedRobot } from "@shared/http/bot-user-agent";
import { checkRateLimit, getClientIp } from "@shared/http/ratelimit";
import { scheduleAfterResponse } from "@shared/http/after-response";
import logger from "@shared/observability/logger";
import { reportSharedEmail } from "@features/report/server/emails/report-shared";
import { reportSharedBEmail } from "@features/report/server/emails/report-shared-b";
import { reportSharedCEmail } from "@features/report/server/emails/report-shared-c";
import { emailExperimentTags, pickFromVariants } from "@shared/emails/ab-variant";
import { buildUnsubscribeUrl, UNSUBSCRIBE_CAMPAIGNS } from "@shared/emails/unsubscribe-token";
import { isEmailSuppressed } from "@shared/emails/suppression";
import { getEmailSiteUrl } from "@shared/emails/site-url";
import { ownerMeetsInitialGate } from "@features/report/server/initialUnlockGate";
import {
  getReportPlanByPersonalReportId,
  SHARE_SEAT_LIMIT,
  sharePlanLabel,
} from "@features/report/server/planAccess";
import {
  REPORT_ACCESS_TOKEN_REGEX,
  createReportShareViaRpc,
  generateShareToken,
  listActiveSharesForReport,
  resolveOwnerFromAccessToken,
} from "@features/report/server/shareAccess";
import { EMAIL_LINKS, tagEmailLink } from "@shared/emails/email-link";

const postSchema = z.object({
  ownerToken: z.string().regex(REPORT_ACCESS_TOKEN_REGEX),
  recipientEmail: z.string().email().max(320),
  personalMessage: z.string().max(2000).optional().nullable(),
});

const POST_RATE_LIMIT = { bucket: "report-share-post", limit: 5, windowMs: 60_000 };
/**
 * Per report, whatever the IP. Free sharing made every finished survey a sender, and a
 * share/revoke loop would otherwise mail anyone from our domain, with a 2,000-character
 * note, as often as the per-IP limit allows. Six a day covers two seats and a few
 * corrections.
 */
const REPORT_RATE_LIMIT = { bucket: "report-share-report", limit: 6, windowMs: 86_400_000 };
const GET_RATE_LIMIT = { bucket: "report-share-get", limit: 30, windowMs: 60_000 };

let _resend: Mailer | null = null;
function getResend(): Mailer | null {
  if (!sesKeysSet()) return null;
  if (!_resend) _resend = getMailer();
  return _resend;
}

function retryAfterHeaders(resetAt: Date) {
  return {
    "Retry-After": String(Math.ceil((resetAt.getTime() - Date.now()) / 1000)),
  };
}

export async function POST(request: Request) {
  if (!(await verifyCsrfToken(request))) {
    return NextResponse.json({ error: "Invalid request." }, { status: 403 });
  }

  const ip = getClientIp(request);
  const rate = await checkRateLimit(ip, POST_RATE_LIMIT);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "Please try again later." },
      { status: 429, headers: retryAfterHeaders(rate.resetAt) }
    );
  }

  const parsed = postSchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  }

  const ownerToken = parsed.data.ownerToken;
  const recipientEmail = parsed.data.recipientEmail.trim().toLowerCase();
  const personalMessageRaw = parsed.data.personalMessage?.trim() || null;
  const personalMessage =
    personalMessageRaw && personalMessageRaw.length > 0 ? personalMessageRaw : null;

  let owner;
  try {
    owner = await resolveOwnerFromAccessToken(ownerToken);
  } catch (err) {
    logger.error({ err }, "report-share: owner resolve failed");
    return NextResponse.json({ error: "Service temporarily unavailable." }, { status: 503 });
  }
  if (!owner) {
    return NextResponse.json({ error: "Report not found." }, { status: 404 });
  }

  // Behind the EUR 1.99 gate the owner can't read the report yet, so no one else may either:
  // a share to a second address of their own would open it for free.
  if (
    await ownerMeetsInitialGate({
      personalReportId: owner.personalReportId,
      submissionId: owner.submissionId,
    })
  ) {
    return NextResponse.json({ error: "initial_unlock_required" }, { status: 403 });
  }

  if (owner.ownerEmail && owner.ownerEmail === recipientEmail) {
    return NextResponse.json({ error: "You already own this report." }, { status: 400 });
  }

  const reportRate = await checkRateLimit(String(owner.personalReportId), REPORT_RATE_LIMIT);
  if (!reportRate.allowed) {
    return NextResponse.json(
      { error: "Please try again later." },
      { status: 429, headers: retryAfterHeaders(reportRate.resetAt) }
    );
  }

  let plan;
  try {
    plan = await getReportPlanByPersonalReportId(owner.personalReportId);
  } catch (err) {
    logger.error({ err }, "report-share: plan lookup failed");
    return NextResponse.json({ error: "Service temporarily unavailable." }, { status: 503 });
  }

  // Paid or not: the recipient sees the report as the owner does (planAccess.ts).
  const seatLimit = SHARE_SEAT_LIMIT;
  const shareToken = generateShareToken();

  let result;
  try {
    result = await createReportShareViaRpc({
      personalReportId: owner.personalReportId,
      recipientEmail,
      sharedByUserId: owner.ownerUserId,
      plan: sharePlanLabel(plan),
      seatLimit,
      shareToken,
      personalMessage,
    });
  } catch (err) {
    logger.error({ err }, "report-share: RPC failed");
    return NextResponse.json({ error: "Unable to share right now." }, { status: 500 });
  }

  if (result.error === "seat_limit_reached") {
    return NextResponse.json(
      { error: "Seat limit reached.", active: result.active, limit: result.limit },
      { status: 409 }
    );
  }
  if (result.error === "duplicate_recipient") {
    return NextResponse.json(
      { error: "You've already shared the report with that email." },
      { status: 409 }
    );
  }
  if (result.error) {
    return NextResponse.json({ error: "Unable to share right now." }, { status: 400 });
  }
  if (!result.row) {
    return NextResponse.json({ error: "Unable to share right now." }, { status: 500 });
  }

  const row = result.row;

  // Fire-and-forget email — never blocks the response or rolls back the DB row.
  const siteUrl = getEmailSiteUrl();
  const shareUrl = tagEmailLink(`${siteUrl}/report/${row.share_token}`, EMAIL_LINKS.reportShare);
  const resend = getResend();
  if (resend) {
    // 3-way A/B/C copy test:
    //   A = original ("Check out LoveIQ" CTA, link below CTA)
    //   B = "View report now" CTA + inline link (Figma 5813-551)
    //   C = "Something personal I wanted you to see" subject + P.S. (Figma 5813-467)
    // Variant is deterministic per recipient email so retries land on the same
    // copy and dashboards stay coherent.
    const experiment = "report-share";
    const variant = pickFromVariants(recipientEmail, experiment, ["a", "b", "c"] as const);
    scheduleAfterResponse("report-share-email", async () => {
      // A shared-report invite is a user-initiated outreach to a third party,
      // not a transactional receipt — respect the recipient's prior unsubscribe.
      if (await isEmailSuppressed(recipientEmail)) {
        logger.info({ shareId: row.id, recipientEmail }, "report-share: skip suppressed recipient");
        return;
      }

      const unsubSecret = process.env.UNSUBSCRIBE_SECRET;
      const unsubscribeUrl = unsubSecret
        ? buildUnsubscribeUrl(
            recipientEmail,
            siteUrl,
            unsubSecret,
            UNSUBSCRIBE_CAMPAIGNS.reportShared
          )
        : undefined;

      try {
        const tpl =
          variant === "b"
            ? reportSharedBEmail({
                ownerFirstName: owner.ownerFirstName,
                shareUrl,
                siteUrl,
                personalMessage,
                unsubscribeUrl,
              })
            : variant === "c"
              ? reportSharedCEmail({
                  ownerFirstName: owner.ownerFirstName,
                  shareUrl,
                  siteUrl,
                  personalMessage,
                  unsubscribeUrl,
                })
              : reportSharedEmail({
                  ownerFirstName: owner.ownerFirstName,
                  shareUrl,
                  siteUrl,
                  personalMessage,
                  unsubscribeUrl,
                });
        const { error } = await Promise.race([
          resend.emails.send({
            from: fromAddress(),
            to: recipientEmail,
            replyTo: process.env.RESEND_REPLY_TO || "hello@loveiq.org",
            subject: tpl.subject,
            html: tpl.html,
            text: tpl.text,
            // Echoed back on every Resend webhook, which is how the A/B result is read.
            tags: [
              { name: "template", value: "report_shared" },
              ...emailExperimentTags(experiment, variant),
            ],
            headers: {
              "X-LoveIQ-Variant": variant,
              ...(unsubscribeUrl && {
                "List-Unsubscribe": `<${unsubscribeUrl}>`,
                "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
              }),
            },
          }),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error("Email send timeout")), 8_000)
          ),
        ]);
        if (error) {
          logger.error({ error, shareId: row.id, variant }, "report-share email send failed");
        } else {
          logger.info({ shareId: row.id, variant }, "report-share email sent");
        }
      } catch (err) {
        logger.error({ err, shareId: row.id, variant }, "report-share email error");
      }
    });
  } else {
    logger.warn({ shareId: row.id }, "SES keys missing — skipping share email");
  }

  return NextResponse.json({
    share: {
      id: row.id,
      recipientEmail: row.recipient_email,
      createdAt: row.created_at,
    },
    seatLimit,
  });
}

export async function GET(request: Request) {
  const ip = getClientIp(request);
  const rate = await checkRateLimit(ip, GET_RATE_LIMIT);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "Please try again later." },
      { status: 429, headers: retryAfterHeaders(rate.resetAt) }
    );
  }

  // As on GET /api/report: no robot sees what belongs to one reader, here who they shared with.
  if (isNamedRobot(request.headers.get("user-agent"))) {
    return NextResponse.json({ error: "Report not found." }, { status: 404 });
  }

  const url = new URL(request.url);
  const ownerToken = url.searchParams.get("ownerToken");
  if (!ownerToken || !REPORT_ACCESS_TOKEN_REGEX.test(ownerToken)) {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }

  let owner;
  try {
    owner = await resolveOwnerFromAccessToken(ownerToken);
  } catch (err) {
    logger.error({ err }, "report-share GET: owner resolve failed");
    return NextResponse.json({ error: "Service temporarily unavailable." }, { status: 503 });
  }
  if (!owner) {
    return NextResponse.json({ error: "Report not found." }, { status: 404 });
  }

  let plan;
  try {
    plan = await getReportPlanByPersonalReportId(owner.personalReportId);
  } catch (err) {
    logger.error({ err }, "report-share GET: plan lookup failed");
    return NextResponse.json({ error: "Service temporarily unavailable." }, { status: 503 });
  }
  const seatLimit = SHARE_SEAT_LIMIT;

  let shares;
  try {
    shares = await listActiveSharesForReport(owner.personalReportId);
  } catch (err) {
    logger.error({ err }, "report-share GET: list failed");
    return NextResponse.json({ error: "Service temporarily unavailable." }, { status: 503 });
  }

  return NextResponse.json(
    {
      plan,
      seatLimit,
      seatsUsed: shares.length,
      shares: shares.map((s) => ({
        id: s.id,
        recipientEmail: s.recipient_email,
        createdAt: s.created_at,
        lastViewedAt: s.last_viewed_at,
      })),
    },
    {
      // List of share recipients = personal data. Don't cache.
      headers: { "Cache-Control": "no-store, no-cache, must-revalidate" },
    }
  );
}
