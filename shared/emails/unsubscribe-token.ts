import { createHmac, timingSafeEqual } from "crypto";

// [Audit L5] New tokens embed a base36 creation timestamp and expire after this
// window, so a leaked/archived unsubscribe link can't be replayed forever.
// Long enough that legitimate mail-client one-click unsubscribe still works on
// recent sends; short enough to bound stale-archive replay.
const TOKEN_TTL_MS = 180 * 24 * 60 * 60 * 1000; // 180 days

// Deploy instant of commit e1d5261 (Jun 12 2026 17:10 +02:00 = 15:10 UTC), which
// shipped unsubscribe source attribution. Tokens issued before this predate
// tracking — a missing campaign on such a link is expected backlog, not a bug,
// so the Slack ping labels it as such instead of an alarming "unknown".
export const SOURCE_TRACKING_SINCE = Date.UTC(2026, 5, 12, 15, 10, 0);

function sign(data: string, secret: string): string {
  return createHmac("sha256", secret).update(data).digest("base64url");
}

function safeEqual(expectedB64: string, actualB64: string): boolean {
  const expected = Buffer.from(expectedB64);
  const actual = Buffer.from(actualB64);
  if (expected.length !== actual.length) return false;
  return timingSafeEqual(expected, actual);
}

export interface UnsubscribeTokenResult {
  /** The verified recipient email. */
  email: string;
  /** Sanitized campaign slug baked into the token, or "" if none / legacy. */
  campaign: string;
  /** Token creation time (ms epoch), or null for legacy tokens with no timestamp. */
  issuedAt: number | null;
}

/**
 * Mint an unsubscribe token. When a `campaign` is supplied it is sanitized and
 * embedded INSIDE the signed payload (4-part token), so attribution survives
 * even if a mail client strips the trailing `&src=` query param from the link.
 * With no campaign the 3-part format is unchanged.
 */
export function generateUnsubscribeToken(email: string, secret: string, campaign?: string): string {
  const encoded = Buffer.from(email).toString("base64url");
  const ts = Date.now().toString(36);
  const src = sanitizeCampaign(campaign);
  if (src) {
    const sig = sign(`${email}:${ts}:${src}`, secret);
    const campEncoded = Buffer.from(src).toString("base64url");
    return `${encoded}.${ts}.${campEncoded}.${sig}`;
  }
  const sig = sign(`${email}:${ts}`, secret);
  return `${encoded}.${ts}.${sig}`;
}

export function verifyUnsubscribeToken(
  token: string,
  secret: string
): UnsubscribeTokenResult | null {
  // base64url (email/campaign), base36 (ts) and base64url (sig) never contain
  // ".", so splitting on "." is unambiguous.
  const parts = token.split(".");
  try {
    if (parts.length === 4) {
      // Campaign-bearing format: encoded.ts.campaign.sig — signed over
      // "email:ts:campaign" with a TTL. The campaign rides inside the signature,
      // so it is both tamper-proof and immune to query-param stripping.
      const [encoded, ts, campEncoded, sig] = parts;
      if (!encoded || !ts || !campEncoded || !sig) return null;
      const email = Buffer.from(encoded, "base64url").toString("utf8");
      const campaign = sanitizeCampaign(Buffer.from(campEncoded, "base64url").toString("utf8"));
      if (!safeEqual(sign(`${email}:${ts}:${campaign}`, secret), sig)) return null;
      const issuedAt = parseInt(ts, 36);
      if (!Number.isFinite(issuedAt) || issuedAt <= 0) return null;
      if (Date.now() - issuedAt > TOKEN_TTL_MS) return null;
      return { email, campaign, issuedAt };
    }
    if (parts.length === 3) {
      // Campaign-less format: encoded.ts.sig — signed over "email:ts" with a TTL.
      const [encoded, ts, sig] = parts;
      if (!encoded || !ts || !sig) return null;
      const email = Buffer.from(encoded, "base64url").toString("utf8");
      if (!safeEqual(sign(`${email}:${ts}`, secret), sig)) return null;
      const issuedAt = parseInt(ts, 36);
      if (!Number.isFinite(issuedAt) || issuedAt <= 0) return null;
      if (Date.now() - issuedAt > TOKEN_TTL_MS) return null;
      return { email, campaign: "", issuedAt };
    }
    if (parts.length === 2) {
      // Legacy format: encoded.sig — signed over "email" only, no expiry. Still
      // accepted so one-click unsubscribe links already in recipients' inboxes
      // keep working during the transition. [Audit L5]
      const [encoded, sig] = parts;
      if (!encoded || !sig) return null;
      const email = Buffer.from(encoded, "base64url").toString("utf8");
      if (!safeEqual(sign(email, secret), sig)) return null;
      return { email, campaign: "", issuedAt: null };
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Campaign keys for unsubscribe attribution — the value an email sender passes
 * as the `campaign` arg below so the unsubscribe Slack ping can name the email
 * that triggered it. Carried on the link as a plain `&src=` query param: it is
 * NOT signed (the token still authenticates the email — see above), so it is
 * analytics-only. Nurture-sequence stages (`6h_no_view`…`78h_no_unlock`) and
 * invite reminders (`invite_reminder_1` / `_2`) pass their dynamic key directly.
 */
export const UNSUBSCRIBE_CAMPAIGNS = {
  surveyComplete: "survey_complete",
  surveyPaused: "survey_paused",
  invite: "invite",
  reportShared: "report_shared",
  reportUnlocked: "report_unlocked",
  initialUnlocked: "initial_unlocked",
  initialGift: "initial_gift",
  chapterNudge: "chapter_nudge",
  postCallCoupon: "post_call_coupon",
  testLink: "test_link",
  unlockFeedback: "unlock_feedback",
  // The email journeys' new emails (features/email-journeys).
  whatPriceOpens: "what_199_opens",
  giftUnopened: "gift_unopened",
  surveyPaused2: "survey_paused_2",
  backIntoReport: "back_into_report",
  ptsSurveyWaiting: "pts_survey_waiting",
  ptsFifteenMinutes: "pts_fifteen_minutes",
  ptsLastReminder: "pts_last_reminder",
  ptsSurveyPaused: "pts_survey_paused",
  ptsSurveyPaused2: "pts_survey_paused_2",
  // Mark's Choose to Pay journey (16 Dec 2026).
  chooseYourPrice: "choose_your_price",
  priceReminder: "price_reminder",
  restOfYourReport: "rest_of_your_report",
  chapterTeaser: "chapter_teaser",
  creditReminder: "credit_reminder",
} as const;

/**
 * Human labels for the Slack unsubscribe ping, keyed by sanitized campaign slug.
 * The fixed campaigns reuse UNSUBSCRIBE_CAMPAIGNS as keys so the call-site key
 * and its label can't drift apart; nurture stages / invite reminders are listed
 * as literal keys. An unknown key falls back to the raw slug (see campaignLabel).
 */
export const CAMPAIGN_LABELS: Record<string, string> = {
  // The newsletter's emails (features/newsletter/logic/catalog.ts stages).
  nl_loveiq_1: "Newsletter email 1 (welcome)",
  nl_loveiq_2: "Newsletter email 2 (what 2,000+ people told us)",
  nl_loveiq_3: "Newsletter email 3 (two pedals of desire)",
  nl_loveiq_4: "Newsletter email 4 (Body Confidence Guide)",
  nl_loveiq_5: "Newsletter email 5 (reading and listening picks)",
  nl_loveiq_6: "Newsletter email 6 (State of Desire)",
  nl_loveiq_7: "Newsletter email 4 (Novelty and Play guide)",
  [UNSUBSCRIBE_CAMPAIGNS.surveyComplete]: "Survey complete (report ready)",
  [UNSUBSCRIBE_CAMPAIGNS.surveyPaused]: "Survey paused",
  [UNSUBSCRIBE_CAMPAIGNS.invite]: "Partner invite",
  [UNSUBSCRIBE_CAMPAIGNS.reportShared]: "Report shared with you",
  [UNSUBSCRIBE_CAMPAIGNS.reportUnlocked]: "Report unlocked (purchase confirmation)",
  [UNSUBSCRIBE_CAMPAIGNS.initialUnlocked]: "Core Archetype unlocked (EUR 1.99 confirmation)",
  [UNSUBSCRIBE_CAMPAIGNS.initialGift]: "Core Archetype gift (E07, day 1)",
  [UNSUBSCRIBE_CAMPAIGNS.chapterNudge]: "Chapter nudge drip",
  [UNSUBSCRIBE_CAMPAIGNS.postCallCoupon]: "Post-call 100% coupon",
  [UNSUBSCRIBE_CAMPAIGNS.testLink]: "Test link (landing email capture)",
  [UNSUBSCRIBE_CAMPAIGNS.unlockFeedback]: "Unlock feedback (why didn't you unlock?)",
  [UNSUBSCRIBE_CAMPAIGNS.whatPriceOpens]: "I2 · What EUR 1.99 opens",
  [UNSUBSCRIBE_CAMPAIGNS.giftUnopened]: "I4 · Gift still unopened",
  [UNSUBSCRIBE_CAMPAIGNS.surveyPaused2]: "R2 · Survey still saved (second reminder)",
  [UNSUBSCRIBE_CAMPAIGNS.backIntoReport]: "C2 · Back into your report",
  [UNSUBSCRIBE_CAMPAIGNS.ptsSurveyWaiting]: "S3 · Pay to start: survey waiting",
  [UNSUBSCRIBE_CAMPAIGNS.ptsFifteenMinutes]: "S4 · Pay to start: fifteen minutes",
  [UNSUBSCRIBE_CAMPAIGNS.ptsLastReminder]: "S5 · Pay to start: last reminder",
  [UNSUBSCRIBE_CAMPAIGNS.ptsSurveyPaused]: "R1 · Pay to start: survey paused",
  [UNSUBSCRIBE_CAMPAIGNS.ptsSurveyPaused2]: "R2 · Pay to start: survey still saved",
  [UNSUBSCRIBE_CAMPAIGNS.chooseYourPrice]: "I3 · You choose the price",
  [UNSUBSCRIBE_CAMPAIGNS.priceReminder]: "I4 · Price reminder",
  [UNSUBSCRIBE_CAMPAIGNS.restOfYourReport]: "U2 · The rest of your report",
  [UNSUBSCRIBE_CAMPAIGNS.chapterTeaser]: "U3 · A chapter from your full report",
  [UNSUBSCRIBE_CAMPAIGNS.creditReminder]: "U5 · Your EUR 10 credit",
  // The Libido Blueprint's emails, by their names (features/libido-blueprint/logic/journey.ts).
  libido_report_ready: "Libido Blueprint I1 · Report ready",
  libido_report_paid: "Libido Blueprint C1 · Receipt",
  libido_full_report: "Libido Blueprint I2 · What the full report opens",
  libido_choose_price: "Libido Blueprint I3 · You choose the price",
  libido_price_reminder: "Libido Blueprint I4 · The rest is still waiting",
  libido_rest_of_report: "Libido Blueprint U2 · The rest of your report",
  libido_chapter_teaser: "Libido Blueprint U3 · A chapter from a sample report",
  libido_founder_call: "Libido Blueprint U4 · A call with Mark and Marcus",
  libido_still_yours: "Libido Blueprint U5 · Still your price",
  libido_what_held_you_back: "Libido Blueprint U6 · What held you back?",
  libido_back_into_report: "Libido Blueprint C2 · Back into your report",
  libido_invite_friend: "Libido Blueprint C3 · Could this help a friend?",
  libido_invite_again: "Libido Blueprint C4 · Why keep this to yourself?",
  libido_trustpilot_review: "Libido Blueprint C5 · Write a review",
  libido_state_of_desire: "Libido Blueprint SD · State of Desire code",
  // Nurture-sequence stages
  "6h_no_view": "Nurture 6h (report ready)",
  "6h_no_unlock": "Nurture 6h (unlock nudge)",
  "72h_no_unlock": "Nurture 72h (50% off)",
  // Retired stages (pre pricing 2.0) — kept so historical unsubscribe links
  // already sitting in inboxes still resolve to a readable label.
  "30h_no_unlock": "Nurture 30h (50% off)",
  "54h_no_unlock": "Nurture 54h (75% off)",
  "78h_no_unlock": "Nurture 78h (call invite)",
  // Invite reminders
  invite_reminder_1: "Invite reminder #1",
  invite_reminder_2: "Invite reminder #2",
};

/**
 * Normalize a campaign slug arriving from a URL query param. It is
 * recipient-editable, so restrict to a safe lowercase slug and cap the length
 * before it ever reaches the DB or a Slack message. Returns "" when nothing
 * usable remains. All real campaign keys are already `[a-z0-9_]`, so this is a
 * no-op for legitimate links and a hard filter for tampered ones.
 */
export function sanitizeCampaign(raw: string | null | undefined): string {
  if (!raw) return "";
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, "")
    .slice(0, 40);
}

/**
 * Map a sanitized campaign slug to its human label, falling back to the slug.
 * Uses an own-property check: `sanitizeCampaign` permits `[a-z0-9_]`, which
 * includes `__proto__`/`constructor`, so a plain `CAMPAIGN_LABELS[campaign]`
 * could resolve an inherited (truthy, non-string) value and defeat the `??`
 * fallback. hasOwnProperty guarantees we only ever return a real label or the
 * raw slug — always a string.
 */
export function campaignLabel(campaign: string): string {
  if (Object.prototype.hasOwnProperty.call(CAMPAIGN_LABELS, campaign)) {
    // eslint-disable-next-line security/detect-object-injection -- guarded by hasOwnProperty above
    return CAMPAIGN_LABELS[campaign]!;
  }
  return campaign;
}

/**
 * Slack-ready description of where an unsubscribe came from, given the campaign
 * resolved from the link and the token's creation time. Distinguishes a genuine
 * gap (a new email with no campaign — worth investigating) from benign backlog
 * (a link minted before source tracking shipped — see SOURCE_TRACKING_SINCE).
 * Pure + escape-free: the caller escapes `label` for Slack; notes are static.
 */
export type UnsubscribeSource =
  { attributed: true; label: string } | { attributed: false; note: string };

export function describeUnsubscribeSource(
  campaign: string,
  issuedAt: number | null
): UnsubscribeSource {
  if (campaign) return { attributed: true, label: campaignLabel(campaign) };
  if (issuedAt === null) return { attributed: false, note: "(legacy link — source unavailable)" };
  if (issuedAt < SOURCE_TRACKING_SINCE) {
    return { attributed: false, note: "(sent before source tracking)" };
  }
  return { attributed: false, note: "(source missing — investigate)" };
}

export function buildUnsubscribeUrl(
  email: string,
  siteUrl: string,
  secret: string,
  campaign?: string,
  path = "/api/unsubscribe"
): string {
  // Campaign is baked into the signed token (robust attribution) AND kept as a
  // readable `&src=` fallback for in-flight 3-part tokens / analytics.
  const token = generateUnsubscribeToken(email, secret, campaign);
  let url = `${siteUrl}${path}?token=${encodeURIComponent(token)}`;
  const src = sanitizeCampaign(campaign);
  if (src) url += `&src=${encodeURIComponent(src)}`;
  return url;
}
