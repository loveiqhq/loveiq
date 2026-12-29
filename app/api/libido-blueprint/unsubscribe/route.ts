/** GET and POST /api/libido-blueprint/unsubscribe: out of the Libido Blueprint's follow-ups, and LoveIQ's. */
import { COMPANY_SITE } from "@shared/env/company-site";
import { unsubscribeHandlers } from "@shared/emails/unsubscribe-page";

export const { GET, POST } = unsubscribeHandlers({
  question: "Unsubscribe from our emails?",
  effect:
    "You'll stop getting hints, insights and offers from Applied Psychometrics and LoveIQ. The link to your report keeps working.",
  done: "You won't get hints, insights or offers from Applied Psychometrics or LoveIQ anymore.",
  home: () => COMPANY_SITE,
  back: "← Back to Applied Psychometrics",
});
