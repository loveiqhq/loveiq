/**
 * POST /api/libido-blueprint — a finished Libido Blueprint survey: { answers, consent: true,
 * consentAgo, contact, stateOfDesire?, cameFrom? }. consentAgo is how many milliseconds ago "I agree"
 * was pressed (L14), so a phone's wrong clock changes nothing; contact is the details screen, stored
 * apart from the answers, and so is stateOfDesire: true, the tick on the State of Desire sheet after
 * C7; cameFrom is the ad, email or site that brought the visit, for AP-Analytics. Answers
 * { success, reportUrl }: the private link to the report.
 *
 * Off (404) unless LIBIDO_BLUEPRINT_ENABLED is "true": staging only until launch. Keys that are not
 * questions (or Mira's follow-up questions) are dropped, and so are answers to questions the person
 * would not have seen (L11). Under 18 stores nothing (L1). The result is computed here, never taken
 * from the browser.
 */
import { randomUUID } from "node:crypto";

import { NextResponse } from "next/server";
import { z } from "zod";

import { CONSENT_MAX_AGE_MS } from "@features/libido-blueprint/logic/draft";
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
  previousResponseId,
  reportLink,
  reportTexts,
  saveSurvey,
  SPEC_VERSION,
} from "@features/libido-blueprint/server/store";
import { mailboxKey, sendReportReadyEmail } from "@features/libido-blueprint/server/emails";
import { scheduleAfterResponse } from "@shared/http/after-response";
import { verifyCsrfToken } from "@shared/http/csrf";
import { checkRateLimit, getClientIp } from "@shared/http/ratelimit";
import logger from "@shared/observability/logger";
import { notifySlack } from "@shared/observability/slack";
import { codeSpan, section } from "@shared/observability/slack-blocks";
import { postJourneyMessage } from "@shared/observability/slack-bot";

export const dynamic = "force-dynamic";

/** Without a NUL or half an emoji: Postgres refuses those, and the whole survey with them. */
const storable = (s: string) => s.replaceAll("\0", "").replace(/\p{Cs}/gu, "");
const value = z.union([
  z.number().int().min(0).max(120),
  // Codes are short; AI.1, AI.2 and Mira's follow-ups hold up to 500 characters (her question less).
  z.string().max(600).transform(storable),
  z.array(z.string().max(20)).max(9),
]);
const tag = z.string().max(2048).optional();
const schema = z.object({
  answers: z.record(z.string().max(20), value).refine((a) => Object.keys(a).length <= 100),
  consent: z.literal(true),
  consentAgo: z.number().min(0).max(CONSENT_MAX_AGE_MS),
  // The details screen (DET.NAME optional, DET.EMAIL, DET.OPTIN). No country since 19 Dec 2026: a
  // page opened before then still sends one, which zod drops here.
  contact: z.object({
    email: z.string().trim().email().max(254),
    name: z.string().trim().max(80).transform(storable).nullish(),
    optin: z.boolean(),
  }),
  // The State of Desire tick ("Email me a 5€ off code"): consent, so anything but true is none.
  stateOfDesire: z.literal(true).optional().catch(undefined),
  // Text anyone can put in the address: cleaned as it is stored, and never a reason to refuse.
  cameFrom: z
    .object({ utm_source: tag, utm_medium: tag, utm_campaign: tag })
    .optional()
    .catch(undefined),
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
  if (!parsed.success) {
    // The survey shows its email field again for this one, and only for this one.
    const email = parsed.error.issues.some((i) => i.path.join(".") === "contact.email");
    return NextResponse.json({ error: email ? "Invalid email" : "Invalid input" }, { status: 400 });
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
    const id = randomUUID();
    const { path: reportPath, hash } = reportLink(id);
    await saveSurvey(
      {
        id,
        answers,
        result,
        consentAt: new Date(Date.now() - parsed.data.consentAgo).toISOString(),
        tokenHash: hash,
        reportVersion: `spec ${SPEC_VERSION} · ${texts?.version ?? "texts not loaded"}`,
        previousResponseId: await previousResponseId(contact.email),
        cameFrom: parsed.data.cameFrom,
      },
      {
        email: contact.email,
        name: contact.name ?? null,
        optin: contact.optin,
        stateOfDesire: parsed.data.stateOfDesire === true,
      }
    );
    // State of Desire (Mark, 21 Dec 2026, M3): he sends the 5€ code by hand, so each tick posts one
    // line where the main survey's ticks show, with the address to send it to. The journey bot posts
    // it, as it does the main survey's own message; the webhook only where the bot can't.
    if (parsed.data.stateOfDesire === true) {
      const line = {
        // A lock screen and a failed post's record show this: the survey, never the address.
        text: `Libido Blueprint · State of Desire ticked, survey ${id.slice(0, 8)}`,
        blocks: [
          section(
            `:gift: Libido Blueprint · State of Desire ticked: send the 5€ code to ${codeSpan(contact.email.toLowerCase())}`
          ),
        ],
      };
      scheduleAfterResponse("libido-blueprint-state-of-desire", async () => {
        if (!(await postJourneyMessage(line)))
          await notifySlack({ channel: "survey", kind: "libido_state_of_desire", ...line });
      });
    }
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
        reportPath,
        responseId: id,
        hints: contact.optin,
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
