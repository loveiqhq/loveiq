/**
 * /api/mira/whatsapp — talking to Mira on WhatsApp, for the signed-in account (Settings).
 *
 *   GET     → { connectedSince, chatUrl }: when its WhatsApp was connected (null: it isn't), and
 *             the link that opens Mira's chat there
 *   POST    { consentVersion } → the yes to that wording of the tick: { url, expiresAt }, a link
 *             that opens WhatsApp with a one-time code typed. Needs "Remember our conversations";
 *             409 without it, or for a page still showing an older wording; 403 `reauth: true`
 *             without a sign-in in the last 15 minutes
 *   DELETE  → disconnects it; the chat stays
 *
 * 404 while WhatsApp isn't set up. Never for an account stopped as under 18 (403 `minor: true`),
 * except to disconnect.
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { WHATSAPP_CONSENT_VERSION } from "@features/mira/server/config";
import { findSession, isRecentSignIn } from "@features/mira/server/devices";
import { isMinor } from "@features/mira/server/minor";
import { getMiraAccount } from "@features/mira/server/session";
import { getProfile, logMiraEvent } from "@features/mira/server/store";
import {
  connectedSince,
  disconnect,
  startConnecting,
  withdrawCode,
} from "@features/mira/server/whatsapp";
import { whatsappConfig } from "@features/mira/server/whatsapp-api";
import { verifyCsrfToken } from "@shared/http/csrf";
import { checkRateLimit, getClientIp } from "@shared/http/ratelimit";
import logger from "@shared/observability/logger";

export const dynamic = "force-dynamic";

const schema = z.object({ consentVersion: z.string().max(40) }).strict();
const refuse = (error: string, status: number, more = {}) =>
  NextResponse.json({ error, ...more }, { status });

async function guard(request: Request, write: boolean) {
  if (write && !(await verifyCsrfToken(request))) return { error: refuse("Invalid request.", 403) };
  const often = { bucket: "mira-whatsapp", limit: 30, windowMs: 60_000 };
  if (!(await checkRateLimit(getClientIp(request), often)).allowed) {
    return { error: refuse("Please try again in a minute.", 429) };
  }
  const config = whatsappConfig();
  if (!config) return { error: refuse("Not found.", 404) };
  const account = await getMiraAccount();
  return account ? { config, account } : { error: refuse("Please sign in.", 401) };
}

export async function GET(request: Request) {
  const g = await guard(request, false);
  if ("error" in g) return g.error;
  try {
    return NextResponse.json(
      {
        connectedSince: await connectedSince(g.account.id),
        chatUrl: `https://wa.me/${g.config.number}`,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    logger.error({ err }, "mira: could not read the WhatsApp connection");
    return refuse("Unable to load this.", 500);
  }
}

export async function POST(request: Request) {
  const g = await guard(request, true);
  if ("error" in g) return g.error;
  const parsed = schema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return refuse("Invalid input", 400);
  if (parsed.data.consentVersion !== WHATSAPP_CONSENT_VERSION) {
    return refuse("This page is out of date. Please reload it and try again.", 409);
  }
  // A device left signed in can't add its own way in, as for a passkey.
  const session = g.account.session;
  if (!session || !isRecentSignIn(session.signedInAt)) {
    return refuse("For your security, please sign in again to connect WhatsApp.", 403, {
      reauth: true,
    });
  }
  try {
    if (await isMinor(g.account.id))
      return refuse("Mira is only for adults.", 403, { minor: true });
    const profile = await getProfile(g.account.id);
    if (!profile) return refuse("Please sign in again.", 401);
    if (!profile.remember_chats) {
      return refuse(
        "Turn on “Remember our conversations” first, so Mira can follow your chat.",
        409
      );
    }
    const link = await startConnecting(g.config, g.account.id);
    // Signed out everywhere meanwhile? Its last look at WhatsApp may have come before this row. Only
    // a sign-in that is surely still there gets the link.
    const still = await findSession(session.id);
    if (still === "error") {
      await withdrawCode(g.account.id);
      return refuse("That didn't work. Please try again.", 503);
    }
    if (still === "gone" || still.userId !== g.account.id) {
      await disconnect(g.account.id, "everywhere");
      return refuse("Please sign in again.", 401);
    }
    logMiraEvent("whatsapp_connect_started", { userId: g.account.id });
    return NextResponse.json(link, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    logger.error({ err }, "mira: could not make a WhatsApp link");
    return refuse("That didn't work. Please try again.", 500);
  }
}

export async function DELETE(request: Request) {
  const g = await guard(request, true);
  if ("error" in g) return g.error;
  try {
    await disconnect(g.account.id, "settings");
    return NextResponse.json({ success: true });
  } catch (err) {
    logger.error({ err }, "mira: could not disconnect WhatsApp");
    return refuse("That didn't work. Please try again.", 500);
  }
}
