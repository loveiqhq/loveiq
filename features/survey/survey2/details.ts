import { INVALID_EMAIL_MESSAGE, isValidSurveyEmail } from "@features/survey/email";

import { SURVEY_2_DETAILS_B_QID } from "./order";

/**
 * Survey 2.0's one-page details screen (`00010`; Mark's boards "Details · 1 · Name", "2a · Email"
 * and "2b · Email entered · opt-in opens"). Two fields in turn, name then email; the newsletter
 * switch opens under the email once there is one.
 *
 * No country or postal code since 19 Dec 2026 (Mark, 16 Dec: fewer questions, fewer readers lost
 * here). The survey route stores the country the reader's network gives under 15001, and the
 * browser's time zone times the newsletter (survey_submission.time_zone).
 *
 * Every answer is written under the id today's survey asks it by (00001, 00000, 16015), so the
 * report's name, the emails, Slack, AP and the data export read them as they always have.
 */

export type DetailsField = "name" | "email";

export const DETAILS_FIELDS: readonly DetailsField[] = ["name", "email"];

export const NAME_QID = "00001";
export const EMAIL_QID = "00000";
/** The country answer: no longer asked here; the survey route fills it from the network. */
export const COUNTRY_QID = "15001";

/**
 * When today's details page (TODAY_DETAILS) took its current form: #1057 went live on production
 * on 19 Dec 2026, 21:10 Berlin, and the page stopped asking the country and postal code. A Survey
 * 2.0 run begun since names the country its network gave (countryLabel), and AP reads the last
 * questions test's Before from then, the page versions A and B replace (details-test.ts).
 */
export const TODAY_DETAILS_SINCE = "2026-12-19T20:10:23Z";
export const OPT_IN_QID = "16015";

/** A name or nickname: the classic question's limit (OpenResponseQuestion, the route). */
export const NAME_MAX_LENGTH = 80;

type Answers = Readonly<Record<string, unknown>>;

const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

export function fieldDone(field: DetailsField, answers: Answers): boolean {
  switch (field) {
    case "name":
      return text(answers[NAME_QID]).length > 0;
    case "email":
      return isValidSurveyEmail(text(answers[EMAIL_QID]));
  }
}

/** The first of `fields` still to fill, or null when all are. */
export function firstOpenField(
  answers: Answers,
  fields: readonly DetailsField[] = DETAILS_FIELDS
): DetailsField | null {
  return fields.find((field) => !fieldDone(field, answers)) ?? null;
}

/**
 * The newsletter answer's two stored values: 16015's own options, word for word (submit_survey
 * matches a single choice to its option text, and the route reads a Yes by its first word).
 */
export function optInLabels(options: readonly string[]): { yes: string; no: string } {
  const yes = options.find((o) => /^yes\b/i.test(o.trim())) ?? "Yes";
  const no = options.find((o) => /^no\b/i.test(o.trim())) ?? "No";
  return { yes, no };
}

/** Whether the newsletter switch has been passed: its Yes or No is stored. */
export function optInAnswered(answers: Answers): boolean {
  return /^(yes|no)\b/i.test(text(answers[OPT_IN_QID]));
}

/**
 * The first step still to take: the first field to fill, or the email again while the newsletter
 * switch under it has not been passed with Next. `passedOptIn` stands in for the stored answer on
 * the Next that leaves the email, which stores the switch as it stands.
 */
export function firstOpenStep(
  answers: Answers,
  passedOptIn: boolean = optInAnswered(answers),
  layout: DetailsLayout = TODAY_DETAILS
): DetailsField | null {
  const open = firstOpenField(answers, layout.fields);
  // A page without the switch (version B's) is done once its fields are.
  if (open || !layout.optIn) return open;
  return passedOptIn ? null : "email";
}

export type DetailsStep =
  { kind: "moved"; to: DetailsField } | { kind: "blocked"; field: DetailsField } | { kind: "done" };

/**
 * What Next does on the details screen, from the field that is open: stay with an error while it
 * is unfilled, else open the next step still to take (a field further up included, if it was
 * emptied), and only then go on to the submit. Next on the email passes the newsletter switch:
 * the screen stores it as it stands first (today's No while it is off).
 */
export function advanceDetails(
  active: DetailsField,
  answers: Answers,
  layout: DetailsLayout = TODAY_DETAILS
): DetailsStep {
  if (!fieldDone(active, answers)) return { kind: "blocked", field: active };
  const open = firstOpenStep(answers, active === "email" || optInAnswered(answers), layout);
  return open ? { kind: "moved", to: open } : { kind: "done" };
}

/**
 * What a refused Next says under its field: what is missing, or, for an email typed but not
 * valid, the email question's own words, so a typo is not told to add an address.
 */
export function missingLine(field: DetailsField, answers: Answers): string {
  if (field === "email" && text(answers[EMAIL_QID]).length > 0) return INVALID_EMAIL_MESSAGE;
  return DETAILS_COPY.fields[field].missing;
}

/**
 * The details screen's words, from Mark's boards. The newsletter box is consent text: its words
 * are what MARKETING_OPT_IN_TERMS_VERSION_SURVEY_2 (features/survey/server/server.ts) dates, so a
 * change here bumps that version in the same commit.
 */
export const DETAILS_COPY = {
  titleLead: "Last step to your report to become a ",
  titleEmphasis: "more intelligent lover",
  sub: "We use these to personalise your report and send it to you.",
  archetypeLabel: "Your Core Archetype",
  /** Drawn blurred and hidden from screen readers: the archetype is worked out after submit. */
  archetypePlaceholder: "Spark Seeker",
  note: "A nickname and an anonymous email are fine",
  fields: {
    name: {
      row: "Name",
      prompt: "What should we call you?",
      label: "Name or nickname",
      placeholder: "e.g. Banana Bandit",
      missing: "Add a name or nickname to continue.",
    },
    email: {
      row: "Email",
      prompt: "Where should we send your report?",
      label: "Email",
      placeholder: "e.g. nickname@example.com",
      missing: "Add an email address we can send your report to.",
    },
  },
  privacyTipLead: "Prefer privacy?",
  privacyTip: "Use an anonymous email, which isn't linked to your name.",
  /**
   * The newsletter switch under the email (Mark's board "Details · 2b"): his title and three
   * points, then a line his board leaves out, which makes a Yes informed: the emails are free,
   * we see opens and clicks (the line Eman added to 16015 on 14 Oct), and the way out. Off until
   * the reader turns it on: his board draws it on, which its own title marks as not valid
   * consent under GDPR.
   */
  optInLead: "Keep learning",
  optInRest: " after your report",
  optInPoints: [
    "New research on desire and intimacy",
    "Small practices to try the same day",
    "First access to new tests",
  ],
  optInFine: "Free emails. We track opens and clicks to improve them. Unsubscribe any time.",
} as const;

/**
 * Which rows a details page asks, whether the newsletter switch opens under its email, and its
 * line under the title. Today's page (00010) asks the name and the email with the switch; version
 * B's page in the test of Survey 2.0's last questions (00011, Mark's boards "One page F1", "Details
 * · step a · before the email", "Default-on D2") asks the same two rows with no switch, as B asks
 * the newsletter on the next screen. B's line is the first board's: the other two still carry
 * today's.
 */
export interface DetailsLayout {
  fields: readonly DetailsField[];
  optIn: boolean;
  sub: string;
}

export const TODAY_DETAILS: DetailsLayout = {
  fields: DETAILS_FIELDS,
  optIn: true,
  sub: DETAILS_COPY.sub,
};

export const B_DETAILS: DetailsLayout = {
  fields: DETAILS_FIELDS,
  optIn: false,
  sub: "We use these to send your personalised report to you.",
};

/** The layout of the details page with this screen id: B's for 00011, today's otherwise. */
export function detailsLayout(qId: string): DetailsLayout {
  return qId === SURVEY_2_DETAILS_B_QID ? B_DETAILS : TODAY_DETAILS;
}
