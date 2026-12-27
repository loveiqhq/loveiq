"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { type ConsentCategories, type ConsentChoice, categoriesFor } from "@shared/consent/consent";
import {
  CONSENT_CHANGE_EVENT,
  clearDeclinedCookies,
  logConsent,
  newConsentId,
  pushConsentUpdate,
  storedConsent,
  tellClarity,
  whenTagsReady,
  writeConsentCookie,
} from "@shared/consent/browser";
import { trackConsentAnswer, trackConsentBannerShown } from "@features/analytics/client";

export { CONSENT_CHANGE_EVENT };
/** Fire on window to open the cookie settings (shared/ui/consent/CookieSettingsButton.tsx). */
export const OPEN_SETTINGS_EVENT = "liq:consent-open";

type Toggles = Pick<ConsentCategories, "functional" | "analytics" | "advertisement">;

const CATEGORY_TEXT: { key: keyof Toggles; title: string; text: string }[] = [
  {
    key: "analytics",
    title: "Analytics",
    text: "Google Analytics shows us how people find and use LoveIQ, so we can make it better.",
  },
  {
    key: "advertisement",
    title: "Advertising",
    text: "Google Ads tells us which of our ads bring people to LoveIQ.",
  },
  { key: "functional", title: "Reviews", text: "Shows reviews from Trustpilot on the site." },
];

/** What the company's site uses, the Libido Blueprint's pages included: no ads, no review widget. */
const COMPANY_TEXT: typeof CATEGORY_TEXT = [
  {
    key: "analytics",
    title: "Analytics",
    text: "Google Analytics, PostHog and Microsoft Clarity show us how people use this site, our test and its report. In the test, PostHog also records the questions, the answers you tap and your report, including what they say about your sex life and mood, and links them to the email address you give us. The recordings don't show the words you type, but they do show the reply you get. The test asks you about PostHog separately. So even with this switch off, PostHog records the test and every visit to a report. It then keeps nothing on your device. Whatever you choose here, PostHog also keeps a copy of our database for us, your answers included.",
  },
];

/**
 * Our cookie banner and its settings, in place of CookieYes (4 Dec 2026).
 *
 * The banner sits on the bottom edge on every page until the visitor answers, as noticeable as
 * CookieYes's was (a dark panel, Accept all first). The slim white bar it first shipped with on
 * 4 Dec 2026 drew fewer answers: on its first morning 26% of PostHog's visitors answered it and
 * 13% accepted, against 38% and 24% for CookieYes over the 14 days before. "Cookie settings"
 * (footer, cookie policy) opens the settings at any time to change the answer. What an answer does
 * lives in shared/consent/browser.ts, which copies CookieYes's measured behaviour exactly.
 *
 * Bottom-pinned UI steps aside from it: its height is published as `--liq-consent-h` while it is
 * up (globals.css, the report's sticky bars, the guided tour's overlay check).
 *
 * On the company's site (`companySite`, shared/env/company-site.ts) it asks in that site's words and
 * links its pages, which this app doesn't serve: plain links, in a new tab, so a survey stays open. As on
 * those pages, a short screen scrolls its words only and keeps both answers in view, side by side.
 */
/** Re-read on every answer; the server renders no banner (it cannot see the cookie). */
function onConsentChange(onChange: () => void) {
  window.addEventListener(CONSENT_CHANGE_EVENT, onChange);
  return () => window.removeEventListener(CONSENT_CHANGE_EVENT, onChange);
}
const isUnanswered = () => !storedConsent().decided;

export default function ConsentBanner({
  offerReviews,
  companySite = false,
}: {
  offerReviews: boolean;
  companySite?: boolean;
}) {
  const unanswered = useSyncExternalStore(onConsentChange, isUnanswered, () => false);
  // AP-Analytics is the team's own tool: no banner there. It covered the admin's tiles, and its
  // reach and answers would count the team as visitors. The stored answer still reaches Google and
  // Clarity on every page.
  const onAdmin = usePathname()?.startsWith("/admin") ?? false;
  const showBanner = unanswered && !onAdmin;
  const [toggles, setToggles] = useState<Toggles>({
    functional: false,
    analytics: false,
    advertisement: false,
  });
  const bannerRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const tagsStarted = useRef(false);

  const openSettings = useCallback(() => {
    const { decided, categories } = storedConsent();
    setToggles({
      functional: decided && categories.functional,
      analytics: decided && categories.analytics,
      advertisement: decided && categories.advertisement,
    });
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) {
      dialog.showModal();
      // Focus the window itself, not its first control: a ring on the close button read as
      // a selection. Tab still moves to the controls in order.
      dialog.focus();
    }
  }, []);

  useEffect(() => {
    let unmounted = false;
    // Every page load tells Google the stored answer once its tags have started, as CookieYes did.
    void whenTagsReady().then(() => {
      if (unmounted) return;
      tagsStarted.current = true;
      const { categories } = storedConsent();
      pushConsentUpdate(categories);
      clearDeclinedCookies(categories);
    });
    const closeSettings = () => dialogRef.current?.close();
    window.addEventListener(OPEN_SETTINGS_EVENT, openSettings);
    window.addEventListener(CONSENT_CHANGE_EVENT, closeSettings);
    return () => {
      unmounted = true;
      window.removeEventListener(OPEN_SETTINGS_EVENT, openSettings);
      window.removeEventListener(CONSENT_CHANGE_EVENT, closeSettings);
    };
  }, [openSettings]);

  // Clarity forgets an answer between pages (in the EU and UK it then runs without cookies), so a
  // visitor who allowed analytics is told so on every page, once the page has loaded: Clarity's
  // stub (public/clarity-init.js, a deferred script) is there by then and queues the call. Not
  // after Google's tags: up to 6 s later, Clarity would already have started without its cookies.
  useEffect(() => {
    const tell = () => {
      const { categories } = storedConsent();
      if (categories.analytics) tellClarity(categories);
    };
    if (document.readyState === "complete") tell();
    else window.addEventListener("load", tell, { once: true });
    return () => window.removeEventListener("load", tell);
  }, []);

  // Once per page load while unanswered, for the banner's reach in AP-Analytics (of the people
  // who saw it, how many answered and how many accepted).
  const shownSent = useRef(false);
  useEffect(() => {
    if (!showBanner || shownSent.current) return;
    shownSent.current = true;
    trackConsentBannerShown();
  }, [showBanner]);

  // The banner's height, for everything pinned to the same edge. LoveIQ's is capped at 60% of the
  // screen: past that, moving a button up would push it off the top instead of into view. The
  // company's leaves 48px free at any height, and a button behind it couldn't be pressed.
  useLayoutEffect(() => {
    const root = document.documentElement;
    const banner = bannerRef.current;
    if (!showBanner || !banner) {
      root.style.removeProperty("--liq-consent-h");
      return;
    }
    const publish = () => {
      const height = Math.min(
        Math.ceil(banner.getBoundingClientRect().height),
        companySite ? Infinity : Math.floor(window.innerHeight * 0.6)
      );
      root.style.setProperty("--liq-consent-h", `${height}px`);
    };
    publish();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(publish);
    observer?.observe(banner);
    window.addEventListener("resize", publish);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", publish);
      root.style.removeProperty("--liq-consent-h");
    };
  }, [companySite, showBanner]);

  const answer = (choice: ConsentChoice, picked?: Partial<Toggles>) => {
    const categories =
      companySite && choice === "accept_all"
        ? categoriesFor("custom", { analytics: true })
        : categoriesFor(choice, picked);
    const before = storedConsent();
    const consentId = before.consentId ?? newConsentId();
    writeConsentCookie(consentId, categories);
    // Before Google's tags have started, the page load's own signal sends this answer.
    if (tagsStarted.current) pushConsentUpdate(categories);
    tellClarity(categories);
    clearDeclinedCookies(categories);
    logConsent({ consentId, choice, categories });
    trackConsentAnswer(choice);
    // Also hides the banner, which re-reads the stored answer on this event, and closes the settings.
    window.dispatchEvent(new CustomEvent(CONSENT_CHANGE_EVENT, { detail: categories }));
    // Trackers that waited for a yes can't be unloaded: the page starts again without them.
    if (companySite && before.categories.analytics && !categories.analytics) location.reload();
  };

  const offered = companySite
    ? COMPANY_TEXT
    : CATEGORY_TEXT.filter((c) => c.key !== "functional" || offerReviews);
  const button =
    "liq-consent-btn inline-flex min-h-11 items-center justify-center rounded-full px-5 text-sm font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7c3aed]";
  const solid = `${button} bg-[#1b1523] text-white hover:bg-[#3a3147]`;
  const outline = `${button} border border-[#1b1523]/25 bg-white text-[#1b1523] hover:border-[#1b1523]/60`;
  const policy =
    "font-semibold text-[#1b1523] underline underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#7c3aed]";
  const policyOnDark =
    "liq-consent-link font-semibold text-white underline underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#c4b5fd]";
  // The banner's own two answers: light on its dark panel, alike in every way.
  const onDark =
    "liq-consent-btn inline-flex min-h-12 w-full items-center justify-center rounded-full bg-white px-3 text-[15px] font-semibold text-[#1b1523] transition-colors hover:bg-[#ebe7f2] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#c4b5fd] sm:w-auto sm:min-w-[168px] sm:px-6";

  return (
    <>
      {showBanner && (
        <div
          ref={bannerRef}
          data-consent-banner=""
          role="region"
          aria-label="Cookie choices"
          className={`liq-consent fixed inset-x-0 bottom-0 z-[9999999] ${companySite ? "flex max-h-[clamp(60vh,340px,100dvh_-_48px)]" : "max-h-[60vh] overflow-y-auto"} bg-[#1b1523] px-5 pb-[max(20px,env(safe-area-inset-bottom))] pt-5 text-white shadow-[0_-12px_32px_rgba(22,16,33,0.16)] print:hidden sm:px-8 sm:pb-[max(24px,env(safe-area-inset-bottom))] sm:pt-6`}
        >
          <div className="mx-auto flex max-w-[1200px] flex-1 flex-col gap-5 lg:flex-row lg:items-center lg:justify-between lg:gap-10">
            <div className={`flex flex-col gap-2 ${companySite ? "-m-1 overflow-y-auto p-1" : ""}`}>
              <p className="m-0 font-serif text-[22px] leading-tight">Can we use cookies?</p>
              <p className="m-0 text-[15px] leading-relaxed text-white/80">
                {companySite
                  ? "With your yes, Google Analytics, PostHog and Microsoft Clarity show us how people use this site. PostHog also records the answers you tap, even about your sex life and mood, with your email address. Our libido test asks for that itself, so a no here doesn't stop it. See "
                  : "We use cookies to understand how people use LoveIQ and to measure our ads. Choose which ones you allow in "}
                <button
                  type="button"
                  data-consent-action="customize"
                  aria-haspopup="dialog"
                  className="liq-consent-settings inline p-0 font-semibold text-white underline underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#c4b5fd]"
                  onClick={openSettings}
                >
                  Settings
                </button>
                {companySite ? " or our " : ", or read our "}
                {companySite ? (
                  <a
                    href="/privacy#cookies"
                    target="_blank"
                    rel="noopener"
                    className={policyOnDark}
                  >
                    Privacy policy
                  </a>
                ) : (
                  <Link href="/cookies" className={policyOnDark}>
                    Cookie policy
                  </Link>
                )}
                .
              </p>
            </div>
            {/* Accept all first, as CookieYes had it, and Reject all right after it in exactly the
                same style: rejecting stays as easy as accepting. */}
            <div className={`flex shrink-0 gap-2.5 ${companySite ? "" : "flex-col sm:flex-row"}`}>
              <button
                type="button"
                data-consent-action="accept"
                className={`${onDark} liq-consent-accept`}
                onClick={() => answer("accept_all")}
              >
                Accept all
              </button>
              <button
                type="button"
                data-consent-action="reject"
                className={`${onDark} liq-consent-reject`}
                onClick={() => answer("reject_all")}
              >
                Reject all
              </button>
            </div>
          </div>
        </div>
      )}
      <dialog
        ref={dialogRef}
        data-consent-dialog=""
        aria-labelledby="liq-consent-title"
        tabIndex={-1}
        className="liq-consent m-auto outline-none max-h-[90dvh] w-[min(92vw,480px)] overflow-y-auto rounded-2xl bg-white p-0 text-[#1b1523] shadow-[0_24px_64px_rgba(22,16,33,0.24)] backdrop:bg-[#160f21]/50"
      >
        {/* Not a <form>: GA4's enhanced measurement and GTM's form triggers would count the
            cookie settings as a form on every page. */}
        <div className="flex flex-col gap-5 p-6">
          <div className="flex items-start justify-between gap-4">
            <h2 id="liq-consent-title" className="m-0 font-serif text-2xl leading-tight">
              Cookie settings
            </h2>
            <button
              type="button"
              aria-label="Close"
              className="liq-consent-close -mr-2 -mt-1 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[#3f3a4d] hover:bg-black/[0.05] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#7c3aed]"
              onClick={() => dialogRef.current?.close()}
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                aria-hidden="true"
                className="h-5 w-5"
              >
                <path d="m6 6 12 12M18 6 6 18" strokeLinecap="round" />
              </svg>
            </button>
          </div>
          <p className="m-0 text-sm leading-relaxed text-[#3f3a4d]">
            {companySite
              ? "Choose what we may use. You can change this at any time in our "
              : "Choose what we may use. You can change this at any time under Cookie settings, at the bottom of the page or in our "}
            {companySite ? (
              <a href="/cookie-settings" target="_blank" rel="noopener" className={policy}>
                Cookie settings
              </a>
            ) : (
              <Link href="/cookies" className={policy}>
                Cookie policy
              </Link>
            )}
            .
          </p>
          <ul className="m-0 flex list-none flex-col gap-4 p-0">
            <li className="flex items-start justify-between gap-4">
              <div>
                <p className="m-0 text-sm font-semibold">Necessary</p>
                <p className="m-0 text-sm leading-relaxed text-[#6b6678]">
                  Keep the site secure and working, and remember this choice.
                </p>
              </div>
              <span className="shrink-0 pt-0.5 text-sm font-semibold text-[#6b6678]">
                Always on
              </span>
            </li>
            {offered.map(({ key, title, text }) => (
              <li key={key} className="flex items-start justify-between gap-4">
                <label htmlFor={`liq-consent-${key}`} className="cursor-pointer">
                  <span className="block text-sm font-semibold">{title}</span>
                  <span
                    id={`liq-consent-${key}-text`}
                    className="block text-sm leading-relaxed text-[#6b6678]"
                  >
                    {text}
                  </span>
                </label>
                <input
                  id={`liq-consent-${key}`}
                  name={key}
                  type="checkbox"
                  role="switch"
                  aria-describedby={`liq-consent-${key}-text`}
                  checked={toggles[key]}
                  onChange={(event) => setToggles((t) => ({ ...t, [key]: event.target.checked }))}
                  className="liq-consent-switch mt-0.5 shrink-0"
                />
              </li>
            ))}
          </ul>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <button
              type="button"
              data-consent-action="accept-all"
              className={`${outline} liq-consent-accept`}
              onClick={() => answer("accept_all")}
            >
              Accept all
            </button>
            <button
              type="button"
              data-consent-action="save"
              className={`${solid} liq-consent-save`}
              onClick={() => answer("custom", toggles)}
            >
              Save choices
            </button>
          </div>
        </div>
      </dialog>
    </>
  );
}
