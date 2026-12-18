/**
 * POST /api/libido-blueprint — a finished Libido Blueprint survey: { answers, consent: true,
 * consentAt, contact }. consentAt is when "I agree" was pressed (L14); contact is the details screen,
 * stored apart from the answers. Answers { success, reportUrl }: the private link to the report.
 *
 * Off (404) unless LIBIDO_BLUEPRINT_ENABLED is "true": staging only until launch. Keys that are not
 * questions (or Mira's follow-up questions) are dropped, and so are answers to questions the person
 * would not have seen (L11). Under 18 stores nothing (L1). The result is computed here, never taken
 * from the browser.
 */
import { NextResponse } from "next/server";
import { z } from "zod";

import {
  ITEM,
  invalidAnswers,
  isAdult,
  isFollowUpQuestionKey,
  pruneHidden,
} from "@features/libido-blueprint/logic/items";
import { scoreLibidoBlueprint } from "@features/libido-blueprint/logic/score";
import {
  hashToken,
  libidoBlueprintEnabled,
  newReportToken,
  previousResponseId,
  reportTexts,
  saveContact,
  saveResponse,
  SPEC_VERSION,
} from "@features/libido-blueprint/server/store";
import { mailboxKey, sendReportReadyEmail } from "@features/libido-blueprint/server/emails";
import { getEmailSiteUrl } from "@shared/emails/site-url";
import { scheduleAfterResponse } from "@shared/http/after-response";
import { verifyCsrfToken } from "@shared/http/csrf";
import { checkRateLimit, getClientIp } from "@shared/http/ratelimit";
import logger from "@shared/observability/logger";

export const dynamic = "force-dynamic";

const value = z.union([
  z.number().int().min(0).max(120),
  // Codes are short; AI.1, AI.2 and Mira's follow-ups hold up to 500 characters (her question less).
  z.string().max(600),
  z.array(z.string().max(20)).max(9),
]);
/** Consent older than this is from another visit: the survey takes about 10 minutes. */
const CONSENT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const schema = z.object({
  answers: z.record(z.string().max(20), value).refine((a) => Object.keys(a).length <= 100),
  consent: z.literal(true),
  consentAt: z.string().datetime({ offset: true }),
  // The details screen (DET.NAME optional, DET.EMAIL, DET.OPTIN, DET.COUNTRY as ISO 3166-1 alpha-2).
  contact: z.object({
    email: z.string().trim().email().max(254),
    name: z.string().trim().max(80).nullish(),
    country: z.string().regex(/^[A-Z]{2}$/),
    optin: z.boolean(),
  }),
});

export async function POST(request: Request) {
  if (!libidoBlueprintEnabled()) {
    return NextResponse.json({ error: "Not found." }, { status: 404 });
  }
  if (!(await verifyCsrfToken(request))) {
    return NextResponse.json({ error: "Invalid request." }, { status: 403 });
  }
  const rate = await checkRateLimit(getClientIp(request), {
    bucket: "libido-blueprint",
    limit: 5,
    windowMs: 60 * 60 * 1000,
  });
  if (!rate.allowed) {
    return NextResponse.json({ error: "Please try again later." }, { status: 429 });
  }
  const parsed = schema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: "Invalid input" }, { status: 400 });

  const consentAt = Date.parse(parsed.data.consentAt);
  const now = Date.now();
  if (consentAt > now + 5 * 60_000 || now - consentAt > CONSENT_MAX_AGE_MS) {
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  }
  const answers = pruneHidden(
    Object.fromEntries(
      Object.entries(parsed.data.answers).filter(
        ([id]) => ITEM.has(id) || isFollowUpQuestionKey(id)
      )
    )
  );
  if (!isAdult(answers)) {
    return NextResponse.json({ error: "This one is for adults." }, { status: 403 });
  }
  if (invalidAnswers(answers).length) {
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  }
  try {
    const result = scoreLibidoBlueprint(answers);
    const { contact } = parsed.data;
    // The texts' version goes with the report, so a later library change is traceable.
    const texts = await reportTexts().catch(() => null);
    const { token, hash } = newReportToken();
    const id = await saveResponse(answers, result, new Date(consentAt).toISOString(), {
      tokenHash: hash,
      reportVersion: `spec ${SPEC_VERSION} · ${texts?.version ?? "texts not loaded"}`,
      previousResponseId: await previousResponseId(contact.email),
    });
    await saveContact(id, {
      email: contact.email,
      name: contact.name ?? null,
      country: contact.country,
      optin: contact.optin,
    });
    const reportPath = `/libido-blueprint/report/${token}`;
    // The link by email, once the reader has their answer (off unless LIBIDO_BLUEPRINT_EMAILS).
    scheduleAfterResponse("libido-blueprint-report-ready-email", async () => {
      // At most 3 a day to one address, whatever the IP: the address isn't verified.
      const perAddress = await checkRateLimit(hashToken(mailboxKey(contact.email)), {
        bucket: "libido-blueprint-email-to",
        limit: 3,
        windowMs: 24 * 60 * 60 * 1000,
      });
      if (!perAddress.allowed) return;
      await sendReportReadyEmail({
        to: contact.email,
        name: contact.name ?? null,
        origin: getEmailSiteUrl(),
        reportPath,
        responseId: id,
      });
    });
    return NextResponse.json({ success: true, reportUrl: reportPath });
  } catch (err) {
    logger.error({ err }, "libido-blueprint: a response was not saved");
    return NextResponse.json(
      { error: "Your answers didn't save. Please try again." },
      { status: 500 }
    );
  }
}
