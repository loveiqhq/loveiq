"use client";

/**
 * What comes before the questions, as the Master File's Pre-Survey Wizard draws it (Mark, 21 Dec
 * 2026, M5): the short guide's three cards, then the consent. The boards are phones; from 640px the
 * cards take the main survey's desktop layout. That survey keeps its own guide and consent.
 *
 * The third card's board is an older draft (header, progress, Back and a lighter title elsewhere),
 * so that card follows the other two. Only that board has a Back: from the second card a swipe, the
 * left arrow and the browser's own go back. The words are the boards', two typos and the minutes apart.
 */
import { useEffect, useState, type FC, type ReactNode } from "react";

import { track } from "@features/analytics/client";
import { useIntroCardNav } from "@features/survey/ui/hooks/useIntroCardNav";
import { GRADIENT_TEXT } from "@features/survey/ui/sheets/parts";
import { onCompanySite } from "@shared/env/company-site";
import { siteUrl } from "@shared/seo/site-url";
import CookieSettingsButton from "@shared/ui/consent/CookieSettingsButton";

import { SURVEY_MINUTES } from "../logic/items";
import { Line, PageColour } from "./LibidoParts";

/** The boards' focus line on their dark pages. */
const FOCUS =
  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white";

const RULES = [
  ["Be honest", "The more honest you answer, the more precise your report."],
  ["Answer freely, no one judges", "There are no right or wrong answers, every answer is ok."],
  [
    "Stay to the end",
    `It takes about ${SURVEY_MINUTES} minutes from start to finish, question by question.`,
  ],
] as const;

const Text: FC<{ children: ReactNode }> = ({ children }) => (
  <p className="mr-6 max-w-[798px] text-[17px] font-light leading-[29px] text-white/[0.82] sm:mr-0 sm:text-[18px] sm:leading-[30px] [&_strong]:font-bold [&_strong]:text-white">
    {children}
  </p>
);

const CARDS: readonly { title: string; icon: ReactNode; body: ReactNode }[] = [
  {
    title: "Three rules to increase your report quality:",
    icon: (
      <>
        <path d="M11 3.5c.6 3.6 2.4 5.4 6 6-3.6.6-5.4 2.4-6 6-.6-3.6-2.4-5.4-6-6 3.6-.6 5.4-2.4 6-6z" />
        <path d="M19 3v3M17.5 4.5h3" />
        <circle cx="4.5" cy="18.5" r="1.3" />
      </>
    ),
    body: (
      <ol className="flex flex-col gap-[22px] sm:max-w-[560px] [@media(max-width:639px)_and_(max-height:720px)]:gap-4">
        {RULES.map(([title, text], i) => (
          <li key={title} className="flex items-start gap-3.5">
            <span className="flex h-7 w-7 flex-none items-center justify-center rounded-full border-[1.5px] border-white/35 text-[13px] font-bold [line-height:normal]">
              {i + 1}
            </span>
            <div>
              <p className="text-[16px] font-bold leading-[23px] sm:text-[18px] sm:leading-[26px]">
                {title}
              </p>
              <p className="mt-0.5 text-[15px] font-light leading-[23px] text-white/80 sm:text-[17px] sm:leading-[26px]">
                {text}
              </p>
            </div>
          </li>
        ))}
      </ol>
    ),
  },
  {
    title: "Answer from the perspective of today",
    icon: (
      <>
        <circle cx="12" cy="12" r="2.2" />
        <path d="M8 12H3M5.5 9.5 3 12l2.5 2.5" />
        <path d="M16 12h5M18.5 9.5 21 12l-2.5 2.5" />
      </>
    ),
    body: (
      <Text>
        <strong>
          Go with your first reaction.
          <br />
          You might have answered differently in the past, or want to answer differently in the
          future.
        </strong>
        <span className="mt-2.5 block">
          Reflecting on your answers can be as valuable as the report itself.
        </span>
      </Text>
    ),
  },
  {
    title: "Your Privacy Matters",
    icon: (
      <>
        <circle cx="10" cy="8" r="4" />
        <path d="M3 20a7 7 0 0 1 10.5-6" />
        <circle cx="18" cy="15" r="2" />
        <path d="M18 17v4M18 19h1.6" />
      </>
    ),
    body: (
      <Text>
        <strong>We encrypt everything you share.</strong>
        <br />
        <strong>A nickname and an alias email are fine</strong> if you’d rather stay anonymous.
        <br />
        Learn more in our {/* Lighter than drawn: #ff5f33 is 3:1 on this background. */}
        <a
          href={`${siteUrl}/trust-zone`}
          target="_blank"
          rel="noopener noreferrer"
          className={`text-[#ff9f85] underline underline-offset-[3px] hover:text-white ${FOCUS}`}
        >
          &gt; Trust Zone
        </a>
        .
      </Text>
    ),
  },
];
/** How many cards the guide has. */
export const GUIDE_CARDS = CARDS.length;

const ping = (event: string) => track(`libido_blueprint_${event}`);

/** How a card's parts arrive, one after another; with reduced motion they are simply there. */
const RISE = "motion-safe:animate-[survey-fade-up_700ms_cubic-bezier(0.16,1,0.3,1)_both]";

/** The short guide. `card` counts from 0; it moves as the main survey's does (useIntroCardNav). */
export const LibidoGuide: FC<{
  card: number;
  onNext: () => void;
  onBack: () => void;
  onSkip: () => void;
}> = ({ card, onNext, onBack, onSkip }) => {
  const n = card + 1;
  const { title, icon, body } = CARDS[card]!;
  const { isLeaving, handleNext, handlePrev, handleTouchStart, handleTouchEnd } = useIntroCardNav({
    index: card,
    viewEvent: `guide_card_${n}`,
    backEvent: card > 0 ? `guide_back_${n}` : null,
    onContinue: onNext,
    onBack,
    ping,
  });
  return (
    <main
      id="main-content"
      className="flex min-h-dvh flex-col bg-[radial-gradient(120%_60%_at_100%_0%,#5e3a6c_0%,rgba(94,58,108,0)_60%),linear-gradient(170deg,#5b3762_0%,#66395f_40%,#6e3a4f_75%,#763a3f_100%)] font-sans text-white"
    >
      <PageColour colour="#66395f" />
      <div className="mx-auto flex w-full max-w-[1120px] flex-1 flex-col pb-24 max-sm:landscape:pb-7 pl-[env(safe-area-inset-left,0px)] pr-[env(safe-area-inset-right,0px)] pt-6 sm:py-10 sm:pl-[max(2.5rem,env(safe-area-inset-left,0px))] sm:pr-[max(2.5rem,env(safe-area-inset-right,0px))]">
        <div className="flex items-center gap-4 px-[26px] sm:px-0">
          <p className="flex-1 font-serif text-[18px] leading-6 tracking-[-0.01em] sm:text-[22px] sm:leading-[30px]">
            <span className="text-transparent" style={GRADIENT_TEXT}>
              Short guide
            </span>
            <br />
            before you start
          </p>
          <button
            type="button"
            onClick={onSkip}
            className={`relative text-center text-[11px] font-semibold uppercase leading-[17px] tracking-[0.12em] text-white/[0.62] after:absolute after:-inset-2.5 after:content-[''] hover:text-white ${FOCUS}`}
          >
            Skip <br />
            Intro
          </button>
        </div>

        <div className="mt-6 px-7 sm:px-0">
          <div aria-hidden className="grid grid-cols-3 gap-3 sm:max-w-[448px]">
            {CARDS.map((c, i) => (
              <span
                key={c.title}
                className={`h-[3px] rounded-[2px] transition-colors duration-500 ${i < n ? "bg-[#ff5f33]" : "bg-white/[0.16]"}`}
              />
            ))}
          </div>
          {/* Lighter than drawn: at 45% white it is 3.3:1. */}
          <p className="mt-2 text-[11px] [line-height:normal] tracking-[0.08em] text-white/60">
            {n} / {GUIDE_CARDS}
          </p>
        </div>

        {/* The key replays the entrance on every card. Short phones get a tighter card, so its last
            line stays clear of Continue. */}
        <div
          key={card}
          onTouchStart={handleTouchStart}
          onTouchEnd={handleTouchEnd}
          className={`flex flex-1 flex-col pl-7 pr-10 pt-[clamp(1.5rem,calc(100dvh-616px),63px)] transition-opacity duration-200 sm:justify-center sm:px-0 sm:py-6 ${isLeaving ? "opacity-0" : ""}`}
        >
          <div className={`relative h-9 w-9 origin-top-left sm:scale-150 ${RISE}`}>
            <span className="pointer-events-none absolute -left-[22px] -top-[22px] h-20 w-20 rounded-full bg-[radial-gradient(circle,rgba(190,160,255,0.45)_0%,rgba(190,160,255,0)_65%)]" />
            <svg
              aria-hidden
              width="30"
              height="30"
              viewBox="0 0 24 24"
              fill="none"
              stroke="#f1e9ff"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="relative m-[3px]"
            >
              {icon}
            </svg>
          </div>
          <h1
            className={`mt-6 text-balance font-serif text-[27px] font-semibold leading-[38px] tracking-[-0.01em] sm:mt-10 sm:text-[44px] sm:leading-[58px] [@media(max-width:639px)_and_(max-height:720px)]:mt-4 [@media(max-width:639px)_and_(max-height:720px)]:text-[25px] [@media(max-width:639px)_and_(max-height:720px)]:leading-[34px] ${RISE}`}
            style={{ animationDelay: "150ms" }}
          >
            {title}
          </h1>
          <div className={`mt-[22px] ${RISE}`} style={{ animationDelay: "300ms" }}>
            {body}
          </div>
        </div>

        {/* At the phone's lower corners, above the cookie banner while it is up; a row from 640px and on
            a phone held sideways, where they'd cover Skip intro. On the shortest phones the last lines
            pass under them, and fade out instead of showing through. */}
        <div className="flex items-center justify-between max-sm:landscape:px-7 max-sm:landscape:pt-6">
          <span
            aria-hidden
            className="pointer-events-none fixed inset-x-0 bottom-[var(--liq-consent-h,0px)] hidden h-[104px] bg-[linear-gradient(to_top,#733a46_72%,rgba(115,58,70,0)_100%)] [@media(max-width:639px)_and_(max-height:640px)_and_(orientation:portrait)]:block"
          />
          {n === GUIDE_CARDS ? (
            <button
              type="button"
              onClick={handlePrev}
              aria-label="Go to previous slide"
              className={`fixed bottom-[calc(max(1.875rem,env(safe-area-inset-bottom,0px))+var(--liq-consent-h,0px))] left-[max(1.75rem,env(safe-area-inset-left,0px))] z-10 flex h-12 w-12 items-center justify-center rounded-full border border-[#ff5f33]/45 bg-[#ff5f33]/[0.12] text-[#ff7a52] hover:bg-[#ff5f33]/25 sm:static landscape:static ${FOCUS}`}
            >
              <Line d="M19 12H5M11 6l-6 6 6 6" size={18} stroke={2} />
            </button>
          ) : (
            <span />
          )}
          <button
            type="button"
            onClick={handleNext}
            aria-label="Continue to next slide"
            className={`fixed bottom-[calc(max(1.75rem,env(safe-area-inset-bottom,0px))+var(--liq-consent-h,0px))] right-[max(1.5rem,env(safe-area-inset-right,0px))] z-10 inline-flex h-[52px] items-center gap-3 rounded-full bg-[#ff5f33] pl-7 pr-[26px] text-[14px] font-bold uppercase [line-height:normal] tracking-[0.12em] shadow-[0_10px_28px_rgba(255,95,51,0.35)] hover:bg-[#ff7048] sm:static landscape:static ${FOCUS}`}
          >
            Continue
            <Line d="M5 12h14M13 6l6 6-6 6" size={16} stroke={2.2} />
          </button>
        </div>
      </div>
    </main>
  );
};

const LEGAL = `underline-offset-2 hover:text-white hover:underline ${FOCUS}`;

/** One of LoveIQ's legal pages, by its full address: the test is on the company's site. */
const Legal: FC<{ href: string; children: ReactNode; className?: string }> = ({
  href,
  children,
  className = "text-[#a98bff]",
}) => (
  <a
    href={siteUrl + href}
    target="_blank"
    rel="noopener noreferrer"
    className={`${LEGAL} ${className}`}
  >
    {children}
  </a>
);

const Tick: FC<{
  checked: boolean;
  onChange: (checked: boolean) => void;
  className: string;
  children: ReactNode;
}> = ({ checked, onChange, className, children }) => (
  <label
    className={`flex cursor-pointer gap-4 rounded-[20px] border border-white/[0.12] bg-white/5 p-4 text-[15px] leading-[23px] hover:bg-white/[0.06] sm:text-[16px] sm:leading-6 ${className}`}
  >
    <span className="relative mt-px h-[22px] w-[22px] flex-none">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className={`block h-full w-full cursor-pointer appearance-none rounded-[6px] border-[1.5px] border-white/[0.22] bg-[#18121e] checked:border-[#6b5b95] checked:bg-[#6b5b95] ${FOCUS}`}
      />
      {checked && (
        <Line
          d="M20 6 9 17l-5-5"
          size={12}
          stroke={3.5}
          className="pointer-events-none absolute left-[5px] top-[5px]"
        />
      )}
    </span>
    <span>{children}</span>
  </label>
);

/**
 * The consent: 18+ and the use of the answers as two ticks, the terms in the line under the buttons
 * (Survey Spec v1.5, Flow step 1; Mark, 23 Dec 2026, M13: mood, worry and stress named, research
 * only in the policy; Eman, 27 Dec 2026: PostHog records everyone, with no tick of its own). New
 * words need a new CONSENT_VERSION (server/store.ts).
 */
export const LibidoConsent: FC<{ onAgree: () => void; onReturn: () => void }> = ({
  onAgree,
  onReturn,
}) => {
  const [adult, setAdult] = useState(false);
  const [data, setData] = useState(false);
  /** "I agree" pressed with a tick missing: a line then says what it waits for. */
  const [pressed, setPressed] = useState(false);
  const ready = adult && data;
  useEffect(() => {
    track("libido_blueprint_consent_view");
  }, []);

  return (
    <main
      id="main-content"
      className="flex min-h-dvh flex-col items-center bg-[linear-gradient(160deg,#c99a86_0%,#b98a9a_30%,#9a7ab0_65%,#8b7ab8_100%)] px-4 pb-8 pt-[clamp(1rem,calc(100dvh-720px),72px)] font-sans text-white sm:justify-center sm:py-8"
    >
      <PageColour colour="#a9829f" />
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (ready) onAgree();
          else setPressed(true);
        }}
        aria-labelledby="lb-consent"
        className="w-full max-w-[512px] rounded-[26px] border border-white/[0.12] bg-[#211a26] px-7 pb-[22px] pt-[26px] shadow-[0_30px_70px_rgba(40,20,50,0.45)] motion-safe:animate-[survey-scale-in_600ms_cubic-bezier(0.16,1,0.3,1)_100ms_both] sm:p-10"
      >
        <p className="mx-auto flex h-14 w-[84px] items-center justify-center rounded-[14px] border border-[#ff5f33]/45 bg-[#ff5f33]/[0.14] text-[22px] font-bold [line-height:normal] text-[#ff6a3d]">
          18+
        </p>
        <h1
          id="lb-consent"
          className="mt-3.5 text-center font-serif text-[29px] font-normal leading-9 tracking-[-0.01em] sm:text-[36px] sm:leading-[44px]"
        >
          Before we begin
        </h1>
        <Tick checked={adult} onChange={setAdult} className="mt-[18px]">
          I’m 18 years of age or older.
        </Tick>
        <Tick checked={data} onChange={setData} className="mt-3">
          I agree that Applied Psychometrics processes my answers, including answers about my sex
          life and my mood, worry and stress, to create my report. I also agree that PostHog, its
          analytics tool, gets my answers and records how I use the test and my report, whatever I
          choose on cookies. This is linked to my email address and used to improve the test. I can
          withdraw my consent at any time.{" "}
          {/* One shade darker than the board's: beside a white sentence, colour alone has to tell it apart. */}
          <Legal href="/privacy-policy" className="whitespace-nowrap text-[#a07cf5]">
            Privacy Policy
          </Legal>
        </Tick>
        <div className="mt-[22px] grid grid-cols-2 gap-4 text-[14px] font-bold [line-height:normal]">
          <button
            type="button"
            onClick={onReturn}
            className={`h-[52px] rounded-full border border-white/[0.14] text-white/75 hover:border-white/30 hover:text-white ${FOCUS}`}
          >
            Return to site
          </button>
          <button
            aria-disabled={!ready}
            aria-describedby="lb-consent-missing"
            className={`h-[52px] rounded-full ${ready ? "bg-[#ff5f33] shadow-[0_8px_20px_rgba(255,95,51,0.35)] hover:bg-[#ff7048]" : "bg-[#34293b] text-white/40 shadow-[0_8px_20px_rgba(0,0,0,0.25)]"} ${FOCUS}`}
          >
            I agree
          </button>
        </div>
        {/* The boards draw no such line; people pressed the main survey's grey button in vain. */}
        <p
          id="lb-consent-missing"
          role="status"
          className="text-center text-[13px] leading-5 text-white/75 [&:not(:empty)]:mt-4"
        >
          {pressed && !ready && "Tick both boxes above to continue."}
        </p>
        <p className="mt-4 text-[12px] font-light leading-[18px] text-white/55">
          By continuing, you accept our{" "}
          <Legal href="/terms-and-conditions">Terms &amp; Conditions</Legal>,{" "}
          <Legal href="/terms-of-use">Terms of Use</Legal>,{" "}
          <Legal href="/digital-content-terms">Digital Content &amp; Subscription Terms</Legal> and{" "}
          <Legal href="/medical-disclaimer">Medical &amp; Psychological Disclaimer</Legal>.
          {/* This screen only ever shows in the browser. The site's other pages have their own button. */}
          {onCompanySite(location.hostname) && (
            <>
              {" "}
              <CookieSettingsButton className={`${LEGAL} text-[#a98bff]`} />
            </>
          )}
        </p>
      </form>
    </main>
  );
};
