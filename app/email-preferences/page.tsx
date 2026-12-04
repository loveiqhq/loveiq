import type { Metadata } from "next";
import EmailPreferences from "@features/newsletter/ui/EmailPreferences";
import { readToken, stateOf, subscriberFor } from "@features/newsletter/server/preferences";
import { PRIVATE_PAGE_METADATA } from "@shared/seo/private-page";
import logger from "@shared/observability/logger";

// Private: one reader's email choices, reached only through a newsletter email's footer link,
// whose token stays out of any address another site sees.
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
  const token = typeof t === "string" ? t : null;
  const link = token ? readToken(token) : null;
  let initial = null;
  if (link) {
    try {
      const sub = await subscriberFor(link.email);
      if (sub) initial = stateOf(sub);
    } catch (err) {
      logger.warn({ err }, "email-preferences: subscriber lookup failed");
    }
  }
  return (
    <EmailPreferences
      token={link ? token : null}
      initial={initial}
      from={typeof from === "string" ? from : null}
    />
  );
}
