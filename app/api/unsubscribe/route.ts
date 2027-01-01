import { getEmailSiteUrl } from "@shared/emails/site-url";
import { unsubscribeHandlers } from "@shared/emails/unsubscribe-page";

export const { GET, POST } = unsubscribeHandlers({
  question: "Unsubscribe from LoveIQ emails?",
  effect: "You'll stop getting informational emails from us. Your report link keeps working.",
  done: "You won't receive informational emails from LoveIQ anymore.",
  home: getEmailSiteUrl,
  back: "← Back to LoveIQ",
});
