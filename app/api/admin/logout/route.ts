import { NextResponse } from "next/server";
import { publicUrl } from "@shared/http/public-url";
import { verifyCsrfToken } from "@shared/http/csrf";
import { checkRateLimit, getClientIp } from "@shared/http/ratelimit";
import { createSupabaseServer } from "@features/admin/server/supabase-server";

export async function POST(request: Request) {
  if (!(await verifyCsrfToken(request))) {
    return NextResponse.json({ error: "Invalid request." }, { status: 403 });
  }

  // Defensive rate limit; logout is authenticated but the endpoint is still
  // a state-changing POST and shouldn't be reachable in a tight loop.
  const rateLimit = await checkRateLimit(getClientIp(request), {
    bucket: "admin-logout",
    limit: 30,
    windowMs: 60_000,
  });
  if (!rateLimit.allowed) {
    return NextResponse.json({ error: "Please try again later." }, { status: 429 });
  }

  const supabase = await createSupabaseServer();
  // This browser only: the team password signs everyone in to one account (22 Nov 2026), and the
  // default (global) sign-out would end every teammate's session with this one's.
  await supabase.auth.signOut({ scope: "local" });

  const response = NextResponse.redirect(new URL("/admin/login", publicUrl(request)));
  // Clear the old admin_session cookie if still present (backward compat cleanup)
  response.cookies.set("admin_session", "", { maxAge: 0, path: "/" });
  response.cookies.set("admin_posthog_distinct_id", "", { maxAge: 0, path: "/admin" });
  return response;
}
