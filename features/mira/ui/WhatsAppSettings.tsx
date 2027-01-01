"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { WHATSAPP_CONSENT_VERSION } from "@features/mira/server/config";
import { Reauth } from "./account/SecuritySettings";
import { miraApi } from "./api";
import { AskFirst } from "./journal/parts";
import { FOCUS_RING } from "./kit";
import { shortDate } from "./kit/dates";
import { LoadFailed, useRetry } from "./kit/load-failed";
import { PrimaryButton } from "./MiraShell";

type View = { connectedSince: string | null; chatUrl: string };
const OPEN = `inline-flex min-h-[48px] w-fit items-center justify-center rounded-full bg-ap-ink px-6 text-[15px] font-bold text-white transition-[transform,background-color] hover:bg-ap-ink/90 active:scale-[0.98] ${FOCUS_RING}`;

function OpenWhatsApp({ href }: { href: string }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={OPEN}>
      Open WhatsApp
    </a>
  );
}

/**
 * Settings' "WhatsApp" section (1 Jan 2027, server/whatsapp.ts): the tick for sending these
 * messages through WhatsApp, then a link that opens it with a one-time code typed. Sending that
 * message connects it, so the section looks again when the person comes back to this page. A change
 * to the tick's words needs a new WHATSAPP_CONSENT_VERSION.
 */
export function WhatsAppSettings() {
  const [view, setView] = useState<View | null>(null);
  const [failed, setFailed] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [link, setLink] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reauth, setReauth] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  const load = useCallback(() => {
    void miraApi<View>("/api/mira/whatsapp").then((r) => {
      if (r.signedOut) return;
      setFailed(!r.ok);
      if (r.ok) setView(r.data);
    });
  }, []);
  useEffect(load, [load]);
  const again = useRetry(!view && !failed, () => {
    setFailed(false);
    load();
  });

  const connected = view?.connectedSince ?? null;
  const waiting = link !== null && !connected;
  useEffect(() => {
    if (!waiting) return;
    window.addEventListener("focus", load);
    return () => window.removeEventListener("focus", load);
  }, [waiting, load]);

  async function getLink() {
    setBusy(true);
    setError(null);
    setStatus(null);
    const r = await miraApi<{ url: string; reauth?: boolean }>("/api/mira/whatsapp", {
      body: { consentVersion: WHATSAPP_CONSENT_VERSION },
    });
    setBusy(false);
    if (r.data.reauth) setReauth(true);
    else if (r.ok) setLink(r.data.url);
    else setError(r.data.error ?? "That didn’t work. Please try again.");
  }

  async function signInAgain() {
    await miraApi("/api/mira/auth", { body: { action: "logout" } });
    window.location.replace("/mira/start?next=%2Fmira%2Fsettings%23whatsapp");
  }

  async function disconnect(): Promise<string | null> {
    const r = await miraApi("/api/mira/whatsapp", { method: "DELETE" });
    if (!r.ok) return r.data.error ?? "That didn’t work. Please try again.";
    setView((v) => (v ? { ...v, connectedSince: null } : v));
    setLink(null);
    setAgreed(false);
    setStatus("WhatsApp is disconnected.");
    return null;
  }

  return (
    <section aria-labelledby="whatsapp-h" className="flex flex-col gap-3">
      <h2 id="whatsapp-h" tabIndex={-1} className="font-serif text-[22px] font-medium outline-none">
        WhatsApp
      </h2>
      {failed || again.busy ? (
        <LoadFailed what="Your WhatsApp connection" {...again} />
      ) : !view ? (
        <div
          aria-busy="true"
          aria-label="Loading your WhatsApp connection"
          className="h-[76px] rounded-2xl bg-ap-track motion-safe:animate-pulse"
        />
      ) : connected ? (
        <div className="flex flex-col gap-3 rounded-2xl border border-ap-line p-4">
          <p className="text-[15px] leading-relaxed">
            Connected since {shortDate(connected)}. Write to Mira in WhatsApp whenever you like. The
            chat is here too, under your chats.
          </p>
          <OpenWhatsApp href={view.chatUrl} />
          <AskFirst
            label="Disconnect WhatsApp"
            question="Disconnect WhatsApp? Mira won’t answer you there any more. Your chat stays here until you delete it."
            action="Disconnect"
            className="w-fit min-h-[44px] text-[14px] font-semibold text-ap-bad-ink underline underline-offset-2"
            run={disconnect}
          />
        </div>
      ) : reauth ? (
        <Reauth
          what="connect WhatsApp"
          onReauth={() => void signInAgain()}
          onCancel={() => setReauth(false)}
        />
      ) : link ? (
        <div className="flex flex-col gap-3 rounded-2xl border border-ap-line p-4">
          <p className="text-[15px] leading-relaxed">
            Open WhatsApp and send the message that’s waiting there. Mira then asks if this account
            is yours: answer YES. The link works for 15 minutes.
          </p>
          <OpenWhatsApp href={link} />
        </div>
      ) : (
        <div className="flex flex-col gap-3 rounded-2xl border border-ap-line p-4">
          <p className="text-[15px] leading-relaxed">
            Write to Mira in WhatsApp. She’s the same Mira, and your chat there also shows here. Her
            replies can appear on your phone’s lock screen, like any WhatsApp message.
          </p>
          <label className="flex cursor-pointer items-start gap-3 text-[14px] leading-snug text-ap-body">
            <input
              type="checkbox"
              checked={agreed}
              onChange={(e) => setAgreed(e.target.checked)}
              className="mt-[2px] h-[18px] w-[18px] shrink-0 cursor-pointer accent-ap-purple"
            />
            <span>
              I agree that what I write to Mira on WhatsApp, including about my sex life and health,
              goes through WhatsApp, a service of Meta. Mira keeps it as a chat in my account. I can
              stop any time here, or by writing STOP.{" "}
              <Link href="/mira/privacy" className="underline underline-offset-2">
                How Mira handles your data
              </Link>
            </span>
          </label>
          <div>
            <PrimaryButton onClick={() => void getLink()} disabled={!agreed || busy}>
              {busy ? "One moment…" : "Connect WhatsApp"}
            </PrimaryButton>
          </div>
        </div>
      )}
      <p role="status" className="min-h-[20px] text-[14px] text-ap-good-ink">
        {status}
      </p>
      {error ? (
        <p role="alert" className="text-[14px] text-ap-bad-ink">
          {error}
        </p>
      ) : null}
    </section>
  );
}
