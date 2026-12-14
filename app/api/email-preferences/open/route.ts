/**
 * GET /api/email-preferences/open?t=…[&from=topics]: where a newsletter email's footer links
 * land. The signed token names the reader's address, and the preferences page runs Clarity and
 * GA4, which record the page's address. So the token goes into a short-lived httpOnly cookie
 * here, and the browser goes on to /email-preferences without it.
 */

import { NextResponse, type NextRequest } from "next/server";
import { PREFS_COOKIE, readToken } from "@features/newsletter/server/preferences";

/** Long enough to choose; a later visit starts again from the email's link. */
const COOKIE_MAX_AGE_S = 3600;

export async function GET(request: NextRequest): Promise<NextResponse> {
  const params = request.nextUrl.searchParams;
  const token = params.get("t");
  // A relative address: behind AWS, request.url names 0.0.0.0 (shared/http/public-url.ts).
  const res = new NextResponse(null, {
    status: 303,
    headers: {
      Location:
        params.get("from") === "topics" ? "/email-preferences?from=topics" : "/email-preferences",
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
    },
  });
  if (token && token.length <= 1000 && readToken(token)) {
    res.cookies.set(PREFS_COOKIE, token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: COOKIE_MAX_AGE_S,
    });
  } else {
    // A link that is not ours or has expired must not open choices someone left in this browser.
    res.cookies.delete({ name: PREFS_COOKIE, path: "/" });
  }
  return res;
}
