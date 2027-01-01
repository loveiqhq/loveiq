/**
 * #expert-talks: one post per survey that asks for a free talk with an expert (Survey 2.0's
 * 17004 answered Yes, with the phone number the expert calls; features/survey/survey2/expert.ts).
 *
 * LoveIQ Sync, 26 Nov 2026 (Marcus): "Just push it into a Slack channel. Mark and I then
 * decide." The channel is private: Mark, Marcus, Fatih, Eman and the journey bot. The post
 * carries the whole number, so they can call from Slack, and so it is the one team post that
 * shows an answer and an unmasked detail (privacy policy §3.6 and §7.7; LAWFUL_BASIS A27). The
 * email stays masked, as on every other post. The notification text, which phones show on the
 * lock screen, names only the survey's id. What the call needs of the reader's answers is read
 * in the admin, through the post's link: the post carries none of them (DPO, 28 Nov 2026).
 *
 * Off unless SLACK_EXPERT_TALKS_CHANNEL_ID is set (with the journey bot's SLACK_BOT_TOKEN +
 * SLACK_JOURNEY_CHANNEL_ID, and the bot invited to the channel). Never throws: the survey route
 * runs it after its response. A request it can't post stays in the database as the Yes
 * answer's text, and the log line names the survey, never the number. One gap it shares with
 * the #incoming-surveys post: a submit whose save outlives the route's wait answers 503 without
 * posting, and the retry that finds the saved survey posts nothing either.
 *
 * What decides a post is the answers, not the `survey_2` switch: only Survey 2.0 asks 17004,
 * and a 2.0 draft finished after the switch goes off must still reach the team.
 *
 * The Libido Blueprint's therapist requests go to the same people the same way (Mark, 23 Dec 2026):
 * `postToExpertTalks`, from features/libido-blueprint/server/therapistRequest.ts.
 */

import {
  EXPERT_PHONE_KEY,
  EXPERT_QID,
  expertPhoneValid,
  isExpertYes,
} from "@features/survey/survey2/expert";
import { isNonProdDeploy } from "@shared/env/is-non-prod-deploy";
import { isStaffEmail } from "@shared/env/staff-email";
import logger from "@shared/observability/logger";
import { escapeSlack, maskEmail, type SlackBlock } from "@shared/observability/slack";
import { codeSpan, context, linkButton, section } from "@shared/observability/slack-blocks";
import { isSlackBotConfigured, postJourneyMessage } from "@shared/observability/slack-bot";

/** The country (15001): the reader's network's since 19 Dec 2026, their own pick before. */
const COUNTRY_QID = "15001";

/** A reader's words go on one line each, and no line runs on: a number fits in 40. */
const NAME_MAX = 60;
const PHONE_MAX = 40;
const COUNTRY_MAX = 60;

export interface ExpertTalkRequest {
  submissionId: number;
  firstName: string;
  /** The raw address: the post masks it, and it tells a team run from a reader's. */
  email: string;
  /** As stored: the country code and the number as typed, "+49 151 2345678". */
  phone: string;
  /** The country the reader chose on the details page, or null without one. */
  country: string | null;
}

/**
 * The request a submitted run makes, or null: only a Yes on 17004 with a number that has the
 * six digits the screen asks for before Next. Every survey but 2.0 never asks the question.
 */
export function expertTalkRequestOf(input: {
  submissionId: number;
  firstName: string;
  email: string;
  answers: Record<string, unknown>;
}): ExpertTalkRequest | null {
  // Own entries only, as answersSchema reads them: no key can reach the object's prototype.
  const answers = new Map(Object.entries(input.answers));
  if (!isExpertYes(answers.get(EXPERT_QID))) return null;
  const phone = answers.get(EXPERT_PHONE_KEY);
  if (typeof phone !== "string" || !expertPhoneValid(phone)) return null;
  const country = answers.get(COUNTRY_QID);
  return {
    submissionId: input.submissionId,
    firstName: input.firstName,
    email: input.email,
    phone,
    country: typeof country === "string" && country.trim() ? country : null,
  };
}

/** The #expert-talks channel id, or null when the post is off. */
export function expertTalksChannel(): string | null {
  const channel = process.env.SLACK_EXPERT_TALKS_CHANNEL_ID?.trim();
  return channel && isSlackBotConfigured() ? channel : null;
}

/**
 * A reader's text as one bounded line: no new line, cut by characters (never half an emoji)
 * with "…" where it was cut. It goes into a verbatim block, so it can't mention or link.
 */
export function shown(value: string | null, max: number): string {
  const chars = Array.from((value ?? "").replace(/\s+/g, " ").trim());
  const line = chars.length > max ? `${chars.slice(0, max - 1).join("")}…` : chars.join("");
  return line ? escapeSlack(line) : "—";
}

/**
 * Where the team reads the reader's answers before the call (data protection officer, 28 Nov
 * 2026): that survey's rows in AP's explorer, behind the admin sign-in and masked as AP masks
 * them. The deploy's own address, as the digests' chart links: a staging survey's id is another
 * person's on production. Null when the address is unset or unreadable, so the request still goes.
 */
function answersLink(submissionId: number): string | null {
  const base = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (!base || !URL.canParse(base)) return null;
  const url = new URL("/admin/ap/explorer", base);
  url.search = new URLSearchParams({
    source: "production",
    table: "survey_submission_answer",
    // Empty: every day. Left out, the explorer reads the last 30 days up to yesterday.
    date: "",
    filters: JSON.stringify([["survey_submission_id", "eq", String(submissionId)]]),
    sort: "id",
    dir: "asc",
    // One row per question: a whole survey on one page.
    size: "200",
  }).toString();
  return url.toString();
}

/**
 * How the call is made (data protection officer, 28 Nov 2026; DPIA R3.9), on every post so it's
 * in front of whoever calls. Someone else may pick up the phone or hear the voicemail, so the
 * topic waits until it's the reader, and the call leaves no trace of what was said.
 */
const CALL_RULES = [
  "*How we call*",
  "• From a work phone.",
  "• Say your first name and that you're calling from LoveIQ. Name the talk only once you know it's them.",
  `• On voicemail, say only "LoveIQ, we'll try again."`,
  "• Don't save the number as a contact.",
  "• Note only the date and the outcome, never what was said.",
].join("\n");

/** The post: who asked, the number to call, their country and the survey it came from. */
export function buildExpertTalkMessage(request: ExpertTalkRequest): {
  text: string;
  blocks: SlackBlock[];
} {
  const team = isStaffEmail(request.email);
  const id = `#${request.submissionId}`;
  const blocks: SlackBlock[] = [
    section(
      `:telephone_receiver: ${team ? "*Team test:* " : ""}*Free expert talk request* from survey submission *${id}*`
    ),
    // Verbatim: a plain "@here" in a name or a bare URL in the phone box stays text.
    section(
      [
        `Name: *${shown(request.firstName, NAME_MAX)}*`,
        `Phone: *${shown(request.phone, PHONE_MAX)}*`,
        `Country: *${shown(request.country, COUNTRY_MAX)}*`,
        `Email: ${codeSpan(maskEmail(request.email))}`,
      ].join("\n"),
      { verbatim: true }
    ),
  ];
  // Most likely a colleague testing, but the email question invites any address, so the call
  // stays Mark's and Marcus's to make.
  if (team) blocks.push(context("An @loveiq.org address: most likely a team test."));
  const answers = answersLink(request.submissionId);
  if (answers) {
    blocks.push(
      linkButton("Read their answers in the admin", answers),
      context("Their answers stay in the admin. Please don't copy them into Slack.")
    );
  }
  blocks.push(context(CALL_RULES));
  return {
    text: `${team ? "Team test: " : ""}Free expert talk request from survey submission ${id}`,
    blocks,
  };
}

/** Post one request into #expert-talks. True once Slack has it; never throws. */
export async function postExpertTalkRequest(request: ExpertTalkRequest): Promise<boolean> {
  const { submissionId } = request;
  return postToExpertTalks(
    // The id goes in the message itself: #prod-alerts shows the message, not the log's fields.
    `Expert talk request from survey submission #${submissionId} not posted`,
    { submissionId },
    async () => buildExpertTalkMessage(request)
  );
}

/**
 * Any request a person has to answer by hand, into #expert-talks: the talks above and the Libido
 * Blueprint's therapist requests. True once Slack has it; never throws. `what` is the alert when it
 * doesn't, so it names the survey, never the person.
 */
export async function postToExpertTalks(
  what: string,
  fields: Record<string, unknown>,
  build: () => Promise<{ text: string; blocks: SlackBlock[] }>
): Promise<boolean> {
  const channel = expertTalksChannel();
  if (!channel) {
    // On production a missing setting drops every request, so it must reach #prod-alerts
    // (errors do, warnings don't); elsewhere the channel is unset on purpose.
    const log = isNonProdDeploy() ? logger.warn : logger.error;
    log.call(logger, fields, `${what}: SLACK_EXPERT_TALKS_CHANNEL_ID or the journey bot is unset`);
    return false;
  }
  try {
    if (await postJourneyMessage({ channel, ...(await build()) })) return true;
    logger.error(fields, `${what}: Slack refused it`);
  } catch (err) {
    logger.error({ ...fields, reason: err instanceof Error ? err.message : String(err) }, what);
  }
  return false;
}
