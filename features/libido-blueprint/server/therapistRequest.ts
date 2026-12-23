import { postToExpertTalks, shown } from "@features/survey/server/expertTalkPost";
import { isStaffEmail } from "@shared/env/staff-email";
import { codeSpan, context, section } from "@shared/observability/slack-blocks";

import { contactFor } from "./store";

/**
 * A therapist request from "Your next step", told to the people who match by hand (Mark, 23 Dec
 * 2026, M15): one post in the private #expert-talks when a reader asks, one when they take it back,
 * so nobody writes to someone who changed their mind. The first carries the name and the address to
 * write to, never an answer or a result; the text a lock screen shows names only the survey.
 */
export async function postTherapistRequest(responseId: string, on: boolean): Promise<void> {
  const survey = responseId.slice(0, 8);
  await postToExpertTalks(
    `Therapist request from Libido Blueprint survey ${survey} not posted`,
    { survey, on },
    async () => {
      if (!on) {
        return {
          text: `Libido Blueprint: a therapist request was taken back, survey ${survey}`,
          blocks: [
            section(
              `:leftwards_arrow_with_hook: *Libido Blueprint:* survey *${survey}* took back their therapist request. Please don't write to them, and delete their post.`
            ),
          ],
        };
      }
      const contact = await contactFor(responseId);
      if (!contact) throw new Error("the details could not be read");
      return {
        text: `Libido Blueprint: a reader asks for a therapist, survey ${survey}`,
        blocks: [
          section(
            `:couch_and_lamp: ${isStaffEmail(contact.email) ? "*Team test:* " : ""}*Libido Blueprint: a reader asks for a therapist* (survey *${survey}*)`
          ),
          // Verbatim: a plain "@here" in a name stays text.
          section(`Name: *${shown(contact.name, 60)}*\nEmail: ${codeSpan(contact.email)}`, {
            verbatim: true,
          }),
          context(
            [
              "*How we match*",
              "• Write from your work email with a plain subject, and ask what they need: language, online or nearby, alone or with a partner.",
              "• Tell a therapist about them only once they've said yes.",
              "• Keep what they tell you out of Slack.",
            ].join("\n")
          ),
        ],
      };
    }
  );
}
