import Image from "next/image";
import Link from "next/link";
import { Fragment } from "react";
import { GUIDE_GUARANTEE_DAYS, guideEuros } from "@features/guide-purchase/logic/journey";
import { ScrollStrip } from "@features/guides/ui/ScrollStrip";
import { LoveIQMark } from "@shared/ui/branding/LoveIQBrand";
import CookieSettingsButton from "@shared/ui/consent/CookieSettingsButton";
import {
  BOOKS,
  FACES,
  FOOTER,
  INCLUDED,
  INSIDE,
  NAV_LINKS,
  SCIENCE_STEPS,
  STAGE_CARDS,
  STATS,
  STATS_SOURCE,
  VOICES,
  WATCHER_LINES,
  faqItems,
} from "../content";
import { Deck, DeckProvider, MeetMiraButton } from "./HeroDeck";
import { LandingFaq } from "./LandingFaq";
import { OfferButton } from "./OfferButton";
import "./guide-landing.css";

export interface GuideLandingProps {
  priceCents: number;
  /** Whether the guide shows its specialist finder: the offer promises it only where it does. */
  specialists: boolean;
}

/** The practices' stage colours on the board: kicker, lock and timing. */
const STAGE_INK = ["#c2410c", "#6b5b95", "#4d4fb3"] as const;

const MIRA_PHOTO = "/images/mira/mira.webp";

/**
 * The body confidence guide's landing page (/guides/body-confidence): Mark's boards
 * PGF-Landing-v6x1-improved-statsD (1440) and PGF-Landing-mobile (390), one page for both, the
 * phone's changes in guide-landing.css. Every button but the offer card's leads to the offer; the
 * offer card's starts the guide's checkout. The page holds none of the guide's paid words.
 */
export function GuideLanding({ priceCents, specialists }: GuideLandingProps) {
  const price = guideEuros(priceCents);
  // The price is its own element, as the board draws it: the pill's 10px gap stands before it.
  const cta = (
    <>
      Get my guide · <span>{price}</span>
    </>
  );
  const guarantee = `${GUIDE_GUARANTEE_DAYS}-day money-back guarantee`;
  const included = INCLUDED.filter((item) => specialists || !("specialists" in item));

  return (
    <div className="glp">
      <header className="glp-header">
        <nav aria-label="Main" className="glp-w glp-nav">
          <Link href="/" className="glp-logo">
            <LoveIQMark className="glp-logo__mark" priority />
            <span className="glp-logo__word">
              Love<span className="glp-iq">IQ</span>
            </span>
          </Link>
          <div className="glp-nav__links">
            {NAV_LINKS.map((link) => (
              <a key={link.href} href={link.href} className="glp-nav__link">
                {link.label}
              </a>
            ))}
          </div>
          <a href="#offer" className="glp-nav__cta">
            Get the guide
            <svg
              aria-hidden="true"
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M5 12h14" />
              <path d="m12 5 7 7-7 7" />
            </svg>
          </a>
        </nav>
      </header>

      <main id="main-content">
        <section className="glp-hero">
          <DeckProvider>
            <div className="glp-w glp-hero__grid">
              <div className="glp-hero__copy">
                <h1 className="glp-h1">
                  Your guide to <span className="glp-grad">more body confidence</span> in sex
                </h1>
                <p className="glp-hero__lede">
                  A science-backed guide to getting out of your head and back into what you feel,
                  with <strong>Mira</strong>, your private body-confidence companion, there for any
                  question along the way.{" "}
                </p>
                <div className="glp-hero__ctas">
                  <a href="#offer" className="glp-cta">
                    {cta}
                    <CtaArrow />
                  </a>
                  <MeetMiraButton>
                    <svg
                      aria-hidden="true"
                      width="18"
                      height="18"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
                    </svg>
                    Meet Mira first
                  </MeetMiraButton>
                </div>
                <p className="glp-hero__trust">
                  <span className="glp-hero__guarantee">
                    <ShieldCheck size={16} />
                    {guarantee}
                  </span>
                  <span aria-hidden="true" className="glp-hero__sep">
                    ·
                  </span>
                  <span className="glp-hero__onepay">One payment, no subscription</span>
                </p>
                <div className="glp-hero__proof">
                  <div className="glp-faces">
                    {FACES.map((src, i) => (
                      <Image
                        key={src}
                        src={src}
                        alt=""
                        width={34}
                        height={34}
                        className={`glp-face glp-face--${i + 1}`}
                      />
                    ))}
                  </div>
                  <p className="glp-hero__proof-text">
                    <strong>Nearly 1 in 2 women</strong> who took the LoveIQ test
                    <br />
                    want this exact change. You’re in good company.
                  </p>
                </div>
                <p className="glp-hero__privacy">
                  Your privacy comes first.{" "}
                  <Link href="/trust-zone" className="glp-link">
                    How we protect it
                  </Link>
                </p>
              </div>

              <div className="glp-hero__deck-col">
                <div className="glp-deck-wrap">
                  <div aria-hidden="true" className="glp-deck-glow" />
                  <div className="glp-deck-stack">
                    <Deck
                      cards={[
                        <TheoryCard key="theory" />,
                        <RoadmapCard key="roadmap" />,
                        <MiraCard key="mira" />,
                      ]}
                    />
                  </div>
                </div>
              </div>
            </div>
          </DeckProvider>
        </section>

        <div className="glp-trust">
          <div className="glp-w glp-trust__row">
            <span className="glp-trust__item">
              <svg
                aria-hidden="true"
                width="15"
                height="15"
                viewBox="0 0 24 24"
                fill="none"
                stroke="#fe6839"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M12 3 4 6v6c0 4.5 3.4 8.3 8 9 4.6-.7 8-4.5 8-9V6l-8-3Z" />
              </svg>
              <span>{guarantee}</span>
            </span>
            <span aria-hidden="true" className="glp-trust__sep">
              ·
            </span>
            <span className="glp-trust__item">
              <TrustIcon>
                <path d="M8.125 1.25 2.5 8.75h4.375l-.625 5 5.625-7.5H7.5l.625-5Z" />
              </TrustIcon>
              Science-backed
            </span>
            <span aria-hidden="true" className="glp-trust__sep">
              ·
            </span>
            <span className="glp-trust__item">
              <TrustIcon>
                <path d="M11.25 6.25H3.75C3.06 6.25 2.5 6.81 2.5 7.5v4.375c0 .69.56 1.25 1.25 1.25h7.5c.69 0 1.25-.56 1.25-1.25V7.5c0-.69-.56-1.25-1.25-1.25Z" />
                <path d="M5 6.25V4.375a2.5 2.5 0 0 1 5 0V6.25" />
              </TrustIcon>
              Private: only you see it
            </span>
            <span aria-hidden="true" className="glp-trust__sep">
              ·
            </span>
            <span className="glp-trust__item">
              <TrustIcon>
                <path d="M7.5 13.125a5.625 5.625 0 1 0 0-11.25 5.625 5.625 0 0 0 0 11.25Z" />
                <path d="M7.5 4.375V7.5l1.875 1.25" />
              </TrustIcon>
              One payment, no subscription
            </span>
          </div>
        </div>

        <section aria-labelledby="lp-stats" className="glp-stats">
          <div className="glp-w glp-stats__inner">
            <div>
              <h2 id="lp-stats" className="glp-h2 glp-stats__title">
                <span>Body confidence is the change people want most.</span>
                <span>And the problem is rarely the body itself.</span>
              </h2>
            </div>
            <div className="glp-stats__rows">
              {STATS.map((stat) => (
                <div key={stat.value} className="glp-stat">
                  <p
                    className={
                      "word" in stat ? "glp-stat__num glp-stat__num--word" : "glp-stat__num"
                    }
                  >
                    {stat.value}
                  </p>
                  <p className="glp-stat__text">{stat.text}</p>
                </div>
              ))}
            </div>
            <p className="glp-stats__source">{STATS_SOURCE}</p>
          </div>
        </section>

        <section id="feel" aria-labelledby="lp-feel" className="glp-feel">
          <div className="glp-w">
            <div className="glp-feel__grid">
              <div className="glp-feel__copy">
                <h2 id="lp-feel" className="glp-h2 glp-feel__title">
                  The voice that joins you in bed
                </h2>
                <p className="glp-feel__name">
                  That voice has a name. Researchers call it <b>spectatoring</b>. We call it{" "}
                  <b>the watcher</b>.
                </p>
                <p className="glp-feel__turn">
                  It isn’t the truth about your body. It’s a habit,{" "}
                  <span className="glp-grad-90">and you can learn to turn it down.</span>
                </p>
              </div>
              <div className="glp-feel__bubbles">
                {WATCHER_LINES.map((line) => (
                  <p key={line} className="glp-bubble">
                    {line}
                  </p>
                ))}
              </div>
            </div>
          </div>
        </section>

        <section id="inside" aria-labelledby="lp-discover" className="glp-inside">
          <div className="glp-w">
            <h2 id="lp-discover" className="glp-h2 glp-inside__title">
              What you’ll understand in a 10-minute read
            </h2>
            <ul className="glp-inside__list">
              {INSIDE.map((item) => (
                <li key={item.title} className="glp-inside__item">
                  <span aria-hidden="true" className="glp-check">
                    <CheckMark size={14} />
                  </span>
                  <span className="glp-inside__text">
                    <span className="glp-inside__name">{item.title}</span>
                    <span className="glp-inside__body">{item.body}</span>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section id="practices" aria-labelledby="lp-practices" className="glp-practices">
          <div className="glp-w">
            <div className="glp-practices__head">
              <h2 id="lp-practices" className="glp-h2">
                Seven practices. Three stages.{" "}
                <span className="glp-grad-90">From 2 minutes a day.</span>
              </h2>
            </div>
            <div className="glp-practices__grid">
              {STAGE_CARDS.map((stage, i) => (
                <div key={stage.kicker} className={`glp-pcard glp-pcard--${i + 1}`}>
                  <div className="glp-pcard__kicker-row">
                    <span className="glp-pcard__kicker">{stage.kicker}</span>
                  </div>
                  <p className="glp-pcard__name">{stage.title}</p>
                  <p className="glp-pcard__desc">{stage.body}</p>
                  <div className="glp-pcard__foot">
                    <svg
                      aria-hidden="true"
                      width="16"
                      height="16"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke={STAGE_INK[i]}
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <rect x="4" y="11" width="16" height="10" rx="2" />
                      <path d="M8 11V7a4 4 0 0 1 8 0v4" />
                    </svg>
                    <span>{stage.count}</span>
                    <span className="glp-pcard__when">{stage.when}</span>
                  </div>
                </div>
              ))}
            </div>
            <p className="glp-practices__note">
              Every practice works on your own. Partner steps are always optional.{" "}
              <a href="#offer" className="glp-link">
                See what’s in the guide
              </a>
            </p>
          </div>
        </section>

        <section aria-labelledby="lp-voices" className="glp-voices">
          <div className="glp-w">
            <div className="glp-voices__head">
              <div className="glp-voices__head-inner">
                <h2 id="lp-voices" className="glp-h2 glp-voices__title">
                  What people with extraordinary sex lives share:{" "}
                  <span className="glp-grad-90 glp-italic">
                    ease in their body, not a perfect one.
                  </span>
                </h2>
              </div>
            </div>
            {/* A row that swipes on phones with nothing focusable inside: the row is the stop. */}
            <ScrollStrip className="glp-voices__grid">
              {VOICES.map((voice) => (
                <figure key={voice.who} className="glp-voice">
                  <div className="glp-voice__quote">
                    <span aria-hidden="true" className="glp-voice__mark">
                      “
                    </span>
                    <blockquote>
                      {voice.before}
                      <strong>{voice.strong}</strong>
                      {voice.after}
                    </blockquote>
                  </div>
                  <figcaption>
                    <span className="glp-voice__who">{voice.who}</span>
                    <span aria-hidden="true" className="glp-voice__dot">
                      ·
                    </span>
                    <span className="glp-voice__context">{voice.context}</span>
                  </figcaption>
                </figure>
              ))}
            </ScrollStrip>
          </div>
        </section>

        <section id="science" aria-labelledby="lp-foundation" className="glp-science">
          <div className="glp-w">
            <div className="glp-science__head">
              <h2 id="lp-foundation" className="glp-science__title">
                Built on research, and on the methods therapists use.
              </h2>
            </div>
            <div className="glp-science__grid">
              <div className="glp-science__left">
                <ol className="glp-steps">
                  {SCIENCE_STEPS.map((step, i) => (
                    <li key={step.title} className="glp-step">
                      {i < SCIENCE_STEPS.length - 1 ? (
                        <span aria-hidden="true" className="glp-step__line" />
                      ) : null}
                      <span className="glp-step__icon">
                        <Image
                          src={step.icon}
                          alt=""
                          width={20}
                          height={20}
                          className="glp-step__img"
                        />
                      </span>
                      <div className="glp-step__text">
                        <h3 className="glp-step__name">{step.title}</h3>
                        <p className="glp-step__body">{step.body}</p>
                      </div>
                    </li>
                  ))}
                </ol>
                <div className="glp-books">
                  {BOOKS.map((book) => (
                    <Image
                      key={book.src}
                      src={book.src}
                      alt={book.alt}
                      width={86}
                      height={128}
                      className="glp-book"
                    />
                  ))}
                  <p className="glp-books__note">
                    Our top 3 to start with,
                    <br className="glp-books__break" /> and more inside.
                  </p>
                </div>
              </div>
              <div className="glp-science__right">
                <figure className="glp-quote">
                  <blockquote>
                    “This guide turns the strongest research on attention and body image into{" "}
                    <span className="glp-grad-90">steps people can actually follow</span>.”
                  </blockquote>
                  <figcaption>
                    <Image
                      src="/images/guides/body-confidence/dijana-galijasevic.webp"
                      alt="Portrait of Dr. Dijana Galijašević"
                      width={48}
                      height={48}
                      className="glp-quote__portrait"
                    />
                    <span className="glp-quote__who">
                      <span className="glp-quote__name">Dr. Dijana Galijašević</span>
                      <span className="glp-quote__role">
                        Business Ethics &amp; Social Science · HHL &amp; ESADE
                      </span>
                    </span>
                  </figcaption>
                </figure>
              </div>
            </div>
          </div>
        </section>

        <section id="offer" aria-labelledby="lp-offer" className="glp-offer">
          <div className="glp-w glp-offer__grid">
            <div className="glp-offer__left">
              <h2 id="lp-offer" className="glp-h2">
                From watching yourself to{" "}
                <span className="glp-grad glp-italic">feeling it, starting tonight</span>
              </h2>
              <div className="glp-offer__card">
                <h3 className="glp-offer__name">Body confidence guide</h3>
                <p className="glp-offer__pitch">
                  Learn to get out of your head and into what you feel, with a few minutes of
                  practice a day.
                </p>
                <div className="glp-offer__price-row">
                  <div className="glp-offer__price-col">
                    <span className="glp-offer__price">{price}</span>
                  </div>
                  <span className="glp-offer__terms">One payment · no subscription</span>
                </div>
                <span className="glp-offer__label">WHAT’S INCLUDED</span>
                <ul className="glp-offer__list">
                  {included.map((item) => (
                    <li key={item.text} className="glp-offer__item">
                      <span aria-hidden="true" className="glp-check glp-check--sm">
                        <CheckMark size={12} />
                      </span>
                      {item.text}
                    </li>
                  ))}
                </ul>
                <OfferButton priceCents={priceCents} price={price} />
                <div className="glp-offer__guarantee">
                  <ShieldCheck size={16} />
                  <span>{guarantee} · No questions asked</span>
                </div>
              </div>
            </div>
            <PracticePreview />
          </div>
        </section>

        <section id="faq" aria-labelledby="lp-faq" className="glp-faq">
          <div className="glp-faq__w">
            <div className="glp-faq__head">
              <h2 id="lp-faq" className="glp-faq__title">
                The questions people
                <br />
                <span>actually ask.</span>
              </h2>
            </div>
            <LandingFaq items={faqItems(price, GUIDE_GUARANTEE_DAYS)} />
            <div className="glp-help">
              <svg
                aria-hidden="true"
                width="22"
                height="22"
                viewBox="0 0 24 24"
                fill="none"
                stroke="#6b5b95"
                strokeWidth="1.9"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <circle cx="12" cy="12" r="9" />
                <path d="M12 8v5" />
                <path d="M12 16h.01" />
              </svg>
              <p>
                <strong>When a guide isn’t enough.</strong> If thoughts about your body cause
                distress well beyond sex, if sex is painful, or if closeness feels unsafe because of
                something in the past, a professional can help more than a guide can. The guide
                shows you where to start.
              </p>
            </div>
          </div>
        </section>

        <section aria-labelledby="lp-cta" className="glp-final">
          <div className="glp-w glp-final__inner">
            <h2 id="lp-cta" className="glp-final__title">
              Ready to feel at home
              <br />
              <span>in your body?</span>
            </h2>
            <p className="glp-final__lede">
              Start with the first practice tonight. It takes two minutes.
            </p>
            <a href="#offer" className="glp-final__cta">
              {cta}
              <CtaArrow />
            </a>
            <p className="glp-final__note">{guarantee} · Private · One payment</p>
          </div>
        </section>
      </main>

      <footer aria-labelledby="lp-footer" className="glp-footer">
        <div className="glp-w glp-footer__inner">
          <div className="glp-footer__grid">
            <div className="glp-footer__brand">
              <div className="glp-footer__logo">
                <LoveIQMark className="glp-logo__mark" />
                <h2 id="lp-footer" className="glp-footer__word">
                  Love<span className="glp-iq">IQ</span>
                </h2>
              </div>
              <p className="glp-footer__blurb">{FOOTER.blurb}</p>
            </div>
            <div className="glp-footer__col">
              <h3 className="glp-footer__h">Explore</h3>
              {FOOTER.explore.map((link) => (
                <Link key={link.href} href={link.href} className="glp-footer__link">
                  {link.label}
                </Link>
              ))}
            </div>
            <div className="glp-footer__col glp-footer__col--company">
              <h3 className="glp-footer__h">Company</h3>
              {FOOTER.company.map((line) => (
                <span key={line}>{line}</span>
              ))}
            </div>
            <div className="glp-footer__col">
              <h3 className="glp-footer__h">Legal</h3>
              {FOOTER.legal.map((link) => (
                <Fragment key={link.href}>
                  <Link href={link.href} className="glp-footer__link">
                    {link.label}
                  </Link>
                  {link.href === "/cookies" ? (
                    <CookieSettingsButton className="glp-footer__cookie" />
                  ) : null}
                </Fragment>
              ))}
            </div>
          </div>
          <p className="glp-footer__note">{FOOTER.note}</p>
        </div>
      </footer>
    </div>
  );
}

/** The gradient buttons' arrow. */
function CtaArrow() {
  return (
    <svg
      aria-hidden="true"
      width="17"
      height="17"
      viewBox="0 0 17 17"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.42"
    >
      <path d="M3.54 8.5h9.92M9.21 12.75 13.46 8.5 9.21 4.25" />
    </svg>
  );
}

function ShieldCheck({ size }: { size: number }) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M12 3 4 6v6c0 4.5 3.4 8.3 8 9 4.6-.7 8-4.5 8-9V6l-8-3Z" />
      <path d="m9 12 2 2 4-4" />
    </svg>
  );
}

function CheckMark({ size }: { size: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="#2e7d5b"
      strokeWidth="3"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M4 12.5l5 5L20 6.5" />
    </svg>
  );
}

function TrustIcon({ children }: { children: React.ReactNode }) {
  return (
    <svg
      aria-hidden="true"
      width="15"
      height="15"
      viewBox="0 0 15 15"
      fill="none"
      stroke="#fe6839"
      strokeWidth="1.25"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {children}
    </svg>
  );
}

/** A card's header: its gradient-stroke icon and its name. */
function CardHead({
  kind,
  title,
  from,
  to,
  children,
}: {
  kind: "theory" | "roadmap" | "mira";
  title: string;
  from: string;
  to: string;
  children: React.ReactNode;
}) {
  const gradient = `glp-hg-${kind}`;
  return (
    <div className={`glp-card__head glp-card__head--${kind}`}>
      <svg
        aria-hidden="true"
        width="22"
        height="22"
        viewBox="0 0 24 24"
        fill="none"
        stroke={`url(#${gradient})`}
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <defs>
          <linearGradient
            id={gradient}
            x1="2"
            y1="12"
            x2="22"
            y2="12"
            gradientUnits="userSpaceOnUse"
          >
            <stop offset="0" stopColor={from} />
            <stop offset="1" stopColor={to} />
          </linearGradient>
        </defs>
        {children}
      </svg>
      <h3 className="glp-card__title">{title}</h3>
    </div>
  );
}

function TheoryCard() {
  return (
    <div className="glp-card__body">
      <CardHead kind="theory" title="The theory" from="#fe6839" to="#bf66d9">
        <path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z" />
        <path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z" />
      </CardHead>
      <p className="glp-theory__claim">
        It’s not your body. <span className="glp-grad">It’s your attention.</span>
      </p>
      <span className="glp-theory__time">10 min read</span>
      <div className="glp-theory__text">
        <p>
          During sex, part of your mind can step outside to check how you look. Researchers call
          this spectatoring. It isn’t vanity. It’s a habit of attention, and like any habit, it can
          be retrained.
        </p>
        <p>
          When your attention is on how you look, it isn’t on what you feel, and arousal quickly
          fades. Most advice says to simply love your body. If that doesn’t work for you, it becomes
          one more thing to feel bad about.
        </p>
        <p>
          In this chapter you’ll learn where the habit comes from, why it turns your arousal down,
          and the point where you can step out of the loop.
        </p>
      </div>
    </div>
  );
}

const WEEKS = ["Week 1", "Week 2", "Week 3", "Week 4", "Week 5"] as const;

/** A practice on the roadmap card: its stage's colour, icon, name and time. */
function Chip({
  stage,
  name,
  time,
  current = false,
  children,
}: {
  stage: 1 | 2 | 3;
  name: string;
  time: string;
  current?: boolean;
  children: React.ReactNode;
}) {
  const ink = ["#b4501f", "#8a3fb0", "#5558c8"][stage - 1];
  return (
    <div className={`glp-chip glp-chip--${stage}${current ? " glp-chip--current" : ""}`}>
      <svg
        aria-hidden="true"
        width="18"
        height="18"
        viewBox="0 0 24 24"
        fill="none"
        stroke={ink}
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {children}
      </svg>
      <span className="glp-chip__text">
        <span className="glp-chip__name">{name}</span>
        <span className="glp-chip__time">{time}</span>
      </span>
    </div>
  );
}

function RoadmapCard() {
  return (
    <div className="glp-card__body">
      <CardHead kind="roadmap" title="Your roadmap" from="#fe6839" to="#f7a07a">
        <path d="M3 6h7M3 12h11M3 18h15" />
        <circle cx="13" cy="6" r="2" />
        <circle cx="17" cy="12" r="2" />
        <circle cx="21" cy="18" r="2" />
      </CardHead>
      <div className="glp-roadmap">
        <div className="glp-roadmap__track">
          <div className="glp-roadmap__weeks">
            {WEEKS.map((week) => (
              <span key={week} className="glp-roadmap__week">
                {week}
              </span>
            ))}
          </div>
          <div className="glp-stage glp-stage--1">
            <span className="glp-stage__name">Get out of your head</span>
            <div className="glp-stage__chips">
              <Chip stage={1} name="Notice the watcher" time="2 min a day" current>
                <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z" />
                <circle cx="12" cy="12" r="3" />
              </Chip>
              <Chip stage={1} name="Body scan" time="10 to 15 min">
                <path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2M7 12h10" />
              </Chip>
            </div>
          </div>
          <div className="glp-stage glp-stage--2">
            <span className="glp-stage__name">Make peace with your body</span>
            <div className="glp-stage__chips">
              <Chip stage={2} name="What my body does for me" time="15 min">
                <path d="M12 20h9" />
                <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" />
              </Chip>
              <Chip stage={2} name="Kindness for body worry" time="10 min">
                <path d="M12 21s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 11c0 5.6-7 10-7 10Z" />
              </Chip>
            </div>
          </div>
          <div className="glp-stage glp-stage--3">
            <span className="glp-stage__name">Make intimacy yours</span>
            <div className="glp-stage__chips">
              <Chip stage={3} name="Your conditions" time="10 min">
                <path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6" />
              </Chip>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function MiraAvatar() {
  return <Image src={MIRA_PHOTO} alt="Mira" width={26} height={26} className="glp-mira__avatar" />;
}

function MiraCard() {
  return (
    <div className="glp-card__body glp-card__body--mira">
      <CardHead kind="mira" title="Ask Mira" from="#bf66d9" to="#958ef6">
        <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
      </CardHead>
      <div className="glp-mira__thread">
        <div className="glp-mira__row">
          <MiraAvatar />
          <div className="glp-mira__bubble">
            Hi, I’m Mira. What would you like to feel more at ease with?
          </div>
        </div>
        <div className="glp-mira__you">I only feel okay with the lights off</div>
        <div className="glp-mira__row">
          <MiraAvatar />
          <div className="glp-mira__bubble">
            That makes a lot of sense. Wanting the lights off is a way of feeling safe, and there’s
            nothing wrong with that. What do you imagine might happen if they were on, even just
            softly dimmed?
          </div>
        </div>
        <div className="glp-mira__row glp-mira__row--typing">
          <MiraAvatar />
          <div className="glp-mira__typing">
            <div role="img" aria-label="Mira is typing" className="glp-mira__dots">
              <span />
              <span />
              <span />
            </div>
          </div>
        </div>
      </div>
      <div className="glp-mira__composer-wrap">
        {/* Named by its own words (no aria-label), so a voice user can say what they see. */}
        <Link href="/mira" className="glp-mira__composer">
          <span className="glp-mira__placeholder">Type how it feels, in your own words…</span>
          <span className="glp-mira__mic">
            <svg
              aria-hidden="true"
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <rect x="9" y="3" width="6" height="11" rx="3" />
              <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
            </svg>
          </span>
          <span className="glp-mira__talk">
            <svg
              aria-hidden="true"
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
            >
              <path d="M4 10v4M8 6v12M12 3v18M16 7v10M20 10v4" />
            </svg>
            Talk
          </span>
          <span className="glp-mira__send">
            <svg
              aria-hidden="true"
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M12 19V5" />
              <path d="M5 12l7-7 7 7" />
            </svg>
          </span>
        </Link>
      </div>
      <p className="glp-mira__note">
        <svg
          aria-hidden="true"
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="#bf66d9"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z" />
        </svg>
        <span>
          Private and anonymous. Trained on <b>100+ scientific papers</b>
        </span>
      </p>
    </div>
  );
}

/** The offer's right side: a practice page from the guide, blurred under a lock. */
function PracticePreview() {
  return (
    <div className="glp-preview">
      <div aria-hidden="true" className="glp-preview__page">
        <span className="glp-preview__kicker">STAGE 1 · PRACTICE 2</span>
        <span className="glp-preview__name">Body scan</span>
        <div className="glp-preview__tags">
          <span className="glp-preview__tag glp-preview__tag--1">10–15 min</span>
          <span className="glp-preview__tag glp-preview__tag--2">Daily for 2 weeks</span>
          <span className="glp-preview__tag glp-preview__tag--3">Alone</span>
        </div>
        <p className="glp-preview__desc">
          A slow sweep of attention through your body, from your toes to your head, noticing
          sensation without judging it. It trains the exact switch sex needs.
        </p>
        <div className="glp-preview__when">
          Try this when your body feels like something you look at
        </div>
        <div className="glp-preview__lines">
          <div className="glp-preview__line glp-preview__line--1" />
          <div className="glp-preview__line glp-preview__line--2" />
          <div className="glp-preview__line glp-preview__line--3" />
          <div className="glp-preview__line glp-preview__line--4" />
        </div>
        <div className="glp-preview__tiles">
          <div className="glp-preview__tile glp-preview__tile--1" />
          <div className="glp-preview__tile glp-preview__tile--2" />
        </div>
      </div>
      <div className="glp-preview__veil">
        <div aria-hidden="true" className="glp-preview__backdrop" />
        <span aria-hidden="true" className="glp-lock">
          <svg
            width="26"
            height="26"
            viewBox="0 0 24 24"
            fill="none"
            stroke="#3a2a55"
            strokeWidth="1.9"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <rect x="4.5" y="10.5" width="15" height="10" rx="2" />
            <path d="M8 10.5V7.5a4 4 0 0 1 8 0v3" />
          </svg>
        </span>
        <p className="glp-preview__lock-text">All seven practices are in your guide</p>
      </div>
    </div>
  );
}
