import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import EmailPreferences from "@features/newsletter/ui/EmailPreferences";
import {
  PREFS_COOKIE,
  linkIdOf,
  readState,
  readToken,
  subscriberFor,
} from "@features/newsletter/server/preferences";
import { PRIVATE_PAGE_METADATA } from "@shared/seo/private-page";
import logger from "@shared/observability/logger";

// Private: one reader's email choices, reached only through a newsletter email's footer link.
// GET /api/email-preferences/open keeps its token in a cookie, out of this page's address.
export const metadata: Metadata = {
  title: "Email preferences | LoveIQ",
  ...PRIVATE_PAGE_METADATA,
  referrer: "no-referrer",
};

export const dynamic = "force-dynamic";

interface Props {
  searchParams: Promise<{ t?: string | string[]; from?: string | string[] }>;
}

export default async function Page({ searchParams }: Props) {
  const { t, from } = await searchParams;
  // A link with the token in this page's address (an old or hand-made one): on through the open
  // route before anything renders, so no analytics ever sees it.
  if (typeof t === "string") {
    redirect(
      `/api/email-preferences/open?t=${encodeURIComponent(t)}${from === "topics" ? "&from=topics" : ""}`
    );
  }
  const token = (await cookies()).get(PREFS_COOKIE)?.value;
  const link = token ? readToken(token) : null;
  let initial = null;
  if (link) {
    try {
      const sub = await subscriberFor(link.email);
      if (sub) initial = await readState(link.email, sub);
    } catch (err) {
      logger.warn({ err }, "email-preferences: subscriber lookup failed");
    }
  }
  return (
    <EmailPreferences
      linkId={link && token ? linkIdOf(token) : null}
      initial={initial}
      from={typeof from === "string" ? from : null}
    />
  );
}
