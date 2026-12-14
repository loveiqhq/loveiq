"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { MVP_ONLY } from "@features/mira/server/config";
import { useSupportCountry } from "./MiraLook";
import { LegalLinks, Wordmark } from "./MiraShell";
import { useMiraScreenSettings } from "./MiraScreenSettings";
import { Icon, MiraSidebar, PAGES, WithMiraNav, type MiraPage } from "./MiraSidebar";
import { Modal, SupportPanel } from "./SupportPanel";
import { useReloadWhenRestored } from "./api";
import { FOCUS_RING } from "./kit";

export type { MiraPage };

const MORE_ICON = (
  <>
    <circle cx="5.5" cy="12" r="1.3" fill="currentColor" />
    <circle cx="12" cy="12" r="1.3" fill="currentColor" />
    <circle cx="18.5" cy="12" r="1.3" fill="currentColor" />
  </>
);

/** A place on the phone's bottom bar: the icon in a soft pill, the short name under it, the whole
 * cell the target. */
const PLACE = `flex h-full flex-col items-center justify-center gap-1 whitespace-nowrap rounded-2xl text-[12px] leading-none transition-colors outline-none focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ap-purple`;
const placeClass = (on: boolean) =>
  `${PLACE} ${on ? "font-bold text-ap-ink" : "font-medium text-ap-muted hover:text-ap-ink"}`;
/** The pill behind a bar icon: filled on the current place. */
const pill = (on: boolean) =>
  `flex h-8 w-14 items-center justify-center rounded-full transition-colors ${on ? "bg-ap-mist" : ""}`;

type FrameProps = {
  /** The page shown, marked in the menu; none for a page outside it (not found, an error). */
  active?: MiraPage;
  email?: string;
  name?: string | null;
  children: ReactNode;
};

/**
 * The signed-in frame of boards 08 to 10, in the calm chat's language: the menu, the page, and a
 * foot with the beta note, the support line and the legal links.
 *
 * Wide screens (lg): the sidebar (MiraSidebar.tsx, 29 Nov 2026), the same one the chat has, with
 * New chat, every place, the person's chats and their account, so the side of the screen never
 * changes between Mira's pages. Phones (round-2 decision 8, 22 Nov 2026): the logo above the page
 * and a bar fixed to the bottom with Home, Chat, Journal, Goals and More, which opens a sheet with
 * the other pages. The bar keeps clear of the home indicator and the notch (safe areas) and steps
 * up over the cookie banner while it shows (--liq-consent-h); its height grows with Large text
 * (--mira-bar, tailwind.config.js), and the page leaves that much room under its foot
 * (--mira-dock), so the bar never covers it, nor a control with keyboard focus (data-mira-bar,
 * round 3). The chat (/mira) has its own full-screen layout beside the same sidebar.
 */
export function MiraAppFrame(props: FrameProps) {
  return (
    <WithMiraNav>
      <Frame {...props} />
    </WithMiraNav>
  );
}

function Frame({ active, email, name, children }: FrameProps) {
  const { disclaimer } = useMiraScreenSettings();
  const [support, setSupport] = useState(false);
  const [more, setMore] = useState(false);
  const country = useSupportCountry();
  useReloadWhenRestored();
  // The page shown when it is one of More's: the bar marks More, and says which (R3-UXA-12).
  // The phone's bar: the pages with a short name; in the MVP (the chat and Settings) both, so
  // the bar never shows one place beside More.
  const onBar = MVP_ONLY ? PAGES : PAGES.filter((p) => p.short);
  const hasMore = onBar.length < PAGES.length;
  const inMore = PAGES.find((p) => !onBar.includes(p) && p.key === active);
  return (
    <div className="flex min-h-screen flex-col bg-white pb-[var(--mira-dock)] font-sans text-ap-ink selection:bg-ap-lilac [--mira-dock:calc(var(--mira-bar)+env(safe-area-inset-bottom)+var(--liq-consent-h,0px))] lg:flex-row lg:[--mira-dock:0px]">
      <MiraSidebar active={active} email={email} name={name} onSupport={() => setSupport(true)} />
      <header className="lg:hidden">
        <div className="px-4 pt-3 sm:px-10">
          <Wordmark home />
        </div>
        <nav
          aria-label="Mira"
          data-mira-bar
          className="fixed inset-x-0 bottom-[var(--liq-consent-h,0px)] z-30 border-t border-ap-line bg-white pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]"
        >
          <ul
            className="mx-auto grid h-[var(--mira-bar)] max-w-[560px] px-1"
            style={{
              gridTemplateColumns: `repeat(${onBar.length + (hasMore ? 1 : 0)}, minmax(0, 1fr))`,
            }}
          >
            {onBar.map((p) => {
              const on = p.key === active;
              return (
                <li key={p.key} className="py-1">
                  <Link
                    href={p.href}
                    aria-current={on ? "page" : undefined}
                    className={placeClass(on)}
                  >
                    <span aria-hidden="true" className={pill(on)}>
                      <Icon>{p.icon}</Icon>
                    </span>
                    {p.short ?? p.label}
                  </Link>
                </li>
              );
            })}
            {hasMore ? (
              <li className="py-1">
                <button
                  type="button"
                  aria-haspopup="dialog"
                  aria-expanded={more}
                  onClick={() => setMore(true)}
                  className={`${placeClass(Boolean(inMore))} w-full`}
                >
                  <span aria-hidden="true" className={pill(Boolean(inMore))}>
                    <Icon>{MORE_ICON}</Icon>
                  </span>
                  More
                  {inMore ? <span className="sr-only">, current: {inMore.label}</span> : null}
                </button>
              </li>
            ) : null}
          </ul>
        </nav>
      </header>
      <div className="flex min-w-0 flex-1 flex-col">
        <main id="main-content" className="flex-1 px-4 pt-7 sm:px-10 lg:pt-10">
          <div className="max-w-[860px]">{children}</div>
        </main>
        <footer className="mt-12 px-4 pb-7 text-[12px] leading-relaxed text-ap-muted sm:px-10 lg:pb-10">
          <div className="max-w-[760px]">
            <p>
              Mira is in beta: things may change, and your feedback shapes what comes next.{" "}
              <Link href="/mira/feedback" className="font-semibold text-ap-ink underline">
                Share feedback
              </Link>
              <span className="lg:hidden">
                {" · "}
                <button type="button" onClick={() => setSupport(true)} className="underline">
                  Need support right now?
                </button>
              </span>
            </p>
            <p className="mt-3">{disclaimer}</p>
            <LegalLinks className="mt-6" />
          </div>
        </footer>
      </div>
      {more ? (
        <MoreSheet
          active={active}
          onClose={() => setMore(false)}
          onSupport={() => {
            setMore(false);
            setSupport(true);
          }}
        />
      ) : null}
      {support ? (
        <SupportPanel
          highlight={country ? { code: country } : null}
          onClose={() => setSupport(false)}
        />
      ) : null}
    </div>
  );
}

/** The bar's More (phones): the pages without a place on the bar, and the support line. */
function MoreSheet({
  active,
  onClose,
  onSupport,
}: {
  active?: MiraPage;
  onClose: () => void;
  onSupport: () => void;
}) {
  return (
    <Modal label="More" closeOnBackdrop onClose={onClose}>
      <h2 data-autofocus tabIndex={-1} className="font-serif text-[24px] font-medium outline-none">
        More
      </h2>
      <ul className="-mx-2 mt-3 flex flex-col gap-0.5">
        {PAGES.filter((p) => !p.short).map((p) => {
          const on = p.key === active;
          return (
            <li key={p.key}>
              <Link
                href={p.href}
                aria-current={on ? "page" : undefined}
                onClick={onClose}
                className={`flex min-h-[52px] items-center gap-3 rounded-2xl px-3 text-[16px] transition-colors ${
                  on ? "bg-ap-ground font-semibold" : "hover:bg-ap-ground"
                } ${FOCUS_RING}`}
              >
                <span aria-hidden="true" className={on ? "text-ap-ink" : "text-ap-muted"}>
                  <Icon>{p.icon}</Icon>
                </span>
                {p.label}
              </Link>
            </li>
          );
        })}
      </ul>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-ap-line pt-4">
        <button
          type="button"
          onClick={onSupport}
          className={`min-h-[44px] text-[14px] text-ap-plum underline ${FOCUS_RING}`}
        >
          Need support right now?
        </button>
        <button
          type="button"
          onClick={onClose}
          className={`ml-auto min-h-[44px] rounded-full border border-ap-line px-5 text-[15px] font-semibold ${FOCUS_RING}`}
        >
          Close
        </button>
      </div>
    </Modal>
  );
}
