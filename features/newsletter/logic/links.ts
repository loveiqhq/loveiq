/**
 * The newsletter's links: every one carries utm_source=email, utm_medium=newsletter, the email's
 * stage as utm_campaign and the link's own name as utm_content (the KPI board: "attributed with
 * UTM tags per issue and per link"). The main call to action is utm_content=main, so the Resend
 * webhook can count its clicks apart from every other link's (AP-Analytics' "CTR · main CTA" and
 * "CTR · other links"). The preferences and unsubscribe links are neither: they are someone
 * leaving, not reading.
 */

export const MAIN_LINK = "main";
export type LinkKind = "main" | "other" | "admin";

export function newsletterLink(url: string, stage: string, content: string): string {
  const u = new URL(url);
  u.searchParams.set("utm_source", "email");
  u.searchParams.set("utm_medium", "newsletter");
  u.searchParams.set("utm_campaign", stage);
  u.searchParams.set("utm_content", content);
  return u.toString();
}

/** Which kind of link a click was on; null for something that is no link. */
export function newsletterClickKind(link: unknown): LinkKind | null {
  if (typeof link !== "string" || link.length > 4096) return null;
  let u: URL;
  try {
    u = new URL(link);
  } catch {
    return null;
  }
  if (u.protocol === "mailto:") return "admin";
  const admin = ["/email-preferences", "/api/email-preferences", "/api/unsubscribe"];
  if (admin.some((p) => u.pathname.startsWith(p))) return "admin";
  return u.searchParams.get("utm_content") === MAIN_LINK ? "main" : "other";
}
