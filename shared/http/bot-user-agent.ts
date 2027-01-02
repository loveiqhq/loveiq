/**
 * Crawlers and link previewers, by user agent: never a visitor. proxy.ts counts no visit,
 * mints no landing cookie and counts no short-link click for one; /api/survey stamps no
 * first page (`landing_path`) from one. Moved here from proxy.ts unchanged.
 *
 * From BOTS_WIDENED_FROM it also knows Google's inspection and research crawlers
 * (Google-InspectionTool, GoogleOther), Lighthouse and Claude-User, whose user agent names no
 * bot: each used to get a random landing arm and count as a visit. MistralAI-User is named
 * too, though the "robots" in its link already made it a bot. Every AI robot (ai-robot.ts) is
 * a bot here; a test holds them to it.
 */
export const BOT_UA_REGEX =
  /bot|crawl|spider|slurp|bingpreview|facebookexternalhit|embedly|quora link preview|outbrain|vkshare|w3c_validator|whatsapp|telegrambot|applebot|gptbot|chatgpt|ccbot|claudebot|claude-web|claude-user|mistralai-user|perplexity|google-extended|google-inspectiontool|googleother|lighthouse|amazonbot|bytespider/i;

/**
 * Not a reader: a crawler or link previewer (BOT_UA_REGEX, as proxy.ts counts no visit for
 * one), or what AP-Analytics also leaves out of report sessions (its reading SQL): headless
 * browsers, which link-scanning sandboxes run, and plain HTTP clients.
 */
const NOT_A_BROWSER =
  /headless|^curl\/|^wget\/|python-requests|go-http-client|okhttp|node-fetch|axios\//i;

export function isCrawler(userAgent: string | null | undefined): boolean {
  return BOT_UA_REGEX.test(userAgent ?? "") || NOT_A_BROWSER.test(userAgent ?? "");
}

/** A robot's own names and the "+https://" it signs with, where BOT_UA_REGEX has no word for it. */
const NAMED_ROBOT = /\+https?:\/\/|-google\b|^google-|preview/i;

/**
 * A robot that names itself: a search or ad crawler, an AI tool's, a link previewer. None of them
 * ever gets a report (GET /api/report, GET /api/report/share). Cubot is a phone brand, so its
 * name is taken out before we look; headless browsers are left to isCrawler, since ours test the
 * report that way.
 */
export function isNamedRobot(userAgent: string | null | undefined): boolean {
  const agent = (userAgent ?? "").replace(/cubot/gi, "");
  return BOT_UA_REGEX.test(agent) || NAMED_ROBOT.test(agent);
}

/**
 * The day the bots above were widened, for the note under AP-Analytics' visitor counts: from
 * then on those tools' page loads are no longer visits, so visitors read slightly lower. It is
 * the deploy day: set it to the day the change reaches production.
 */
export const BOTS_WIDENED_FROM = "4 Dec 2026";

/**
 * The day visits began to count only real page loads (proxy.ts, shouldCountVisit), and the line
 * AP-Analytics writes under its visitor counts from then on. The deploy day, as above. Visits
 * from before it that name one of our redirect domains as their referrer are left out in ap_facts.
 */
export const REAL_PAGE_LOADS_FROM = "13 Dec 2026";
export const REAL_PAGE_LOADS_NOTE = `From ${REAL_PAGE_LOADS_FROM} only real page loads count as visits. Scanners, file fetches and fetches that claim to come from our redirect domains (loveiq.de and others) don't, so visitors read lower from that day. Earlier visits that claim one of those domains are left out too.`;
