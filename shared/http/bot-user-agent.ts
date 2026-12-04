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
  /bot|crawl|spider|slurp|bingpreview|facebookexternalhit|embedly|quora link preview|outbrain|pinterest|vkshare|w3c_validator|whatsapp|telegrambot|applebot|gptbot|chatgpt|ccbot|claudebot|claude-web|claude-user|mistralai-user|perplexity|google-extended|google-inspectiontool|googleother|lighthouse|amazonbot|bytespider/i;

/**
 * The day the bots above were widened, for the note under AP-Analytics' visitor counts: from
 * then on those tools' page loads are no longer visits, so visitors read slightly lower. It is
 * the deploy day: set it to the day the change reaches production.
 */
export const BOTS_WIDENED_FROM = "4 Dec 2026";
