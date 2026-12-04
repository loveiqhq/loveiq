"use client";

import Image from "next/image";
import { GateStickyBar } from "@features/report/ui/gate/GateStickyBar";
import { PaymentLogos } from "@features/report/ui/PaymentLogos";
import {
  BODY_CONFIDENCE_GUIDE,
  GUIDE_GUARANTEE_DAYS,
  GUIDE_PATH,
  guideEuros,
} from "@features/guide-purchase/logic/journey";
import { PRACTICE_OUTLINE } from "@features/guides/outline";
import { STAGE_BG, STAGE_DOT, STAGE_INK } from "@features/guides/ui/styles";
import { UNLOCK_COPY, type UnlockNotice } from "./unlockContent";
import { useGuideCheckout } from "./useGuideCheckout";
import "@features/report/ui/paygate.css";
import "@features/report/ui/gate/initial-unlock-gate.css";
import "./guide-unlock.css";

/** Dr. Dijana Galijašević's line from the guide's free half (CREDIBILITY): who stands behind it. */
export interface GuideUnlockQuote {
  label: string;
  quote: string;
  name: string;
  role: string;
  portrait: string;
  portraitAlt: string;
}

export interface GuideUnlockPageProps {
  priceCents: number;
  /** Whether the guide shows its specialist finder: the card promises it only where it does. */
  specialists: boolean;
  /** Why the reader is here, when a link or a checkout sent them (unlockNoticeOf). */
  notice: UnlockNotice | null;
  quote: GuideUnlockQuote;
}

/** The practices' three stages, in the guide's order. */
const STAGES = [...new Set(PRACTICE_OUTLINE.map((p) => p.stage))];

/**
 * The guide's paywall (/mira/guide/unlock): the EUR 1.99 report gate's page (InitialUnlockGate),
 * in its frame and classes, for the guide. Its hero, its price card, the payment logos, what's
 * inside (the seven practices, by stage, from the outline anyone may see), why get it, who stands
 * behind it, and the gate's own sticky bar. Both buttons start the one checkout
 * (useGuideCheckout). It holds no paid copy: the practices' names and moments are the outline's.
 * Nothing flies in (the gate's ScrollAnimator stays the report's): the page reads at once.
 */
export function GuideUnlockPage({ priceCents, specialists, notice, quote }: GuideUnlockPageProps) {
  const { start, state } = useGuideCheckout({ guide: BODY_CONFIDENCE_GUIDE, priceCents });
  const busy = state.status === "redirecting";
  const cardError = state.status === "error" && state.place === "card" ? state.message : null;
  const features = UNLOCK_COPY.card.features.filter((f) => specialists || !f.specialists);

  return (
    <div className="iug-shell gup">
      <main id="main-content" className="iug-page">
        <header className="iug-header">
          <a href={GUIDE_PATH} className="iug-header__back">
            <Image src="/report/gate/back.svg" alt="" width={12} height={12} unoptimized />
            <span className="iug-header__back-label">{UNLOCK_COPY.back}</span>
          </a>
        </header>

        <div className="iug-hero">
          <div className="iug-hero__status">
            <p className="iug-badge">
              <Image
                className="iug-badge__check"
                src="/report/gate/success-check.svg"
                alt=""
                width={15}
                height={11.5}
                unoptimized
              />
              {UNLOCK_COPY.badge}
            </p>
          </div>
          <h1 className="iug-hero__title">
            <span className="iug-hero__lead">{UNLOCK_COPY.headline.lead}</span>{" "}
            <em className="iug-hero__emph">{UNLOCK_COPY.headline.emph}</em>
          </h1>
        </div>

        {notice ? <p className="gup-notice">{UNLOCK_COPY.notices[notice]}</p> : null}

        <section className="iug-pricing" aria-label={UNLOCK_COPY.card.title}>
          <article className="rpg-card rpg-card--hero iug-card">
            <span className="rpg-card__badge iug-card__badge">{UNLOCK_COPY.card.badge}</span>

            <div className="rpg-card__head">
              <h2 className="rpg-card__title iug-card__title">
                <span className="rpg-card__lead">{UNLOCK_COPY.card.title}</span>
              </h2>
              <p className="rpg-card__desc">{UNLOCK_COPY.card.description}</p>
            </div>

            <p className="rpg-card__price">
              <span className="rpg-card__amount">{guideEuros(priceCents)}</span>{" "}
              <span className="rpg-card__suffix iug-card__suffix">
                {UNLOCK_COPY.card.priceSuffix}
              </span>
            </p>

            <button
              type="button"
              className="rpg-card__cta rpg-card__cta--filled"
              disabled={busy}
              aria-busy={busy || undefined}
              onClick={() => void start("card")}
            >
              <span>
                {UNLOCK_COPY.card.cta}
                <span aria-hidden="true">{"  →"}</span>
              </span>
            </button>
            <p role="status" className="iug-sr-only">
              {busy && state.place === "card" ? UNLOCK_COPY.checkout.starting : ""}
            </p>
            {cardError ? (
              <p role="alert" className="iug-card__error">
                {cardError}
              </p>
            ) : null}

            <div className="rpg-card__details">
              <p className="rpg-card__guarantee iug-card__guarantee">
                <Image
                  src="/report/paygate/shield.svg"
                  alt=""
                  width={15}
                  height={15}
                  unoptimized
                  aria-hidden="true"
                />
                {UNLOCK_COPY.card.guarantee}
              </p>
              <ul className="rpg-card__features">
                {features.map((feature, index) => (
                  <li
                    key={feature.text}
                    className="rpg-card__feature iug-card__feature"
                    style={{ animationDelay: `${index * 100}ms` }}
                  >
                    <Image
                      src="/report/paygate/check.svg"
                      alt=""
                      width={16}
                      height={16}
                      unoptimized
                      aria-hidden="true"
                    />
                    <span>{feature.text}</span>
                  </li>
                ))}
              </ul>
            </div>
          </article>
        </section>

        <div className="iug-payments">
          <p className="rpg__payments-label">{UNLOCK_COPY.paymentsLabel}</p>
          <PaymentLogos />
        </div>

        <div className="iug-divider" aria-hidden="true" />

        <div className="iug-sections">
          <section className="gup-inside" aria-labelledby="gup-inside-title">
            <h2 id="gup-inside-title" className="rpg__section-title iug-section-title">
              {UNLOCK_COPY.inside.title.lead}
              <em className="rpg-gradient">{UNLOCK_COPY.inside.title.emph}</em>
            </h2>
            <p className="gup-inside__label">{UNLOCK_COPY.inside.practices}</p>
            <div className="gup-stages">
              {STAGES.map((stage, s) => {
                const practices = PRACTICE_OUTLINE.filter((p) => p.stage === stage);
                return (
                  <div key={stage} className="gup-stage">
                    <h3 className="gup-stage__name" style={{ color: STAGE_INK[s] }}>
                      <span
                        className="gup-stage__dot"
                        aria-hidden="true"
                        style={{ background: STAGE_DOT[s] }}
                      />
                      {stage}
                    </h3>
                    <ol className="gup-stage__list" start={practices[0]?.number}>
                      {practices.map((p) => (
                        <li key={p.id} className="gup-practice" style={{ background: STAGE_BG[s] }}>
                          <span
                            className="gup-practice__number"
                            aria-hidden="true"
                            style={{ color: STAGE_INK[s] }}
                          >
                            {p.number}
                          </span>
                          <span className="gup-practice__name">{p.name}</span>
                          <span className="gup-practice__time">{p.time}</span>
                          <span className="gup-practice__when">{p.when}</span>
                        </li>
                      ))}
                    </ol>
                  </div>
                );
              })}
            </div>
          </section>

          <section className="iug-why" aria-labelledby="gup-why-title">
            <h2 id="gup-why-title" className="rpg__section-title iug-why__title">
              {UNLOCK_COPY.why.title.lead}
              <em className="rpg-gradient">{UNLOCK_COPY.why.title.emph}</em>
              {UNLOCK_COPY.why.title.tail}
            </h2>
            <div className="rpg__why-grid">
              {UNLOCK_COPY.why.cards.map(({ green, lead, emph, body }) => (
                <article key={emph} className="rpg-why">
                  <h3 className="rpg-why__title">
                    {green ? <span className="rpg-why__green">{green} </span> : null}
                    {lead}
                    <em className="rpg-gradient">{emph}</em>
                  </h3>
                  <p className="rpg-why__body">{body}</p>
                </article>
              ))}
            </div>
          </section>
        </div>

        <div className="iug-divider" aria-hidden="true" />

        <section className="gup-trust" aria-labelledby="gup-trust-title">
          <h2 id="gup-trust-title" className="gup-trust__label">
            {quote.label}
          </h2>
          <figure className="gup-quote">
            <blockquote className="gup-quote__text">
              <span aria-hidden="true">“</span>
              {quote.quote}
              <span aria-hidden="true">”</span>
            </blockquote>
            <figcaption className="gup-quote__who">
              <Image
                className="gup-quote__portrait"
                src={quote.portrait}
                alt={quote.portraitAlt}
                width={44}
                height={44}
              />
              <span className="gup-quote__id">
                <span className="gup-quote__name">{quote.name}</span>
                <span className="gup-quote__role">{quote.role}</span>
              </span>
            </figcaption>
          </figure>
        </section>

        <GateStickyBar
          guaranteeDays={GUIDE_GUARANTEE_DAYS}
          onUnlock={() => void start("sticky")}
          priceCents={priceCents}
          state={state}
          ctaLabel={UNLOCK_COPY.sticky.cta(priceCents)}
        />
      </main>
    </div>
  );
}
