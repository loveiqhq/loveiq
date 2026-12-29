import type { HERO } from "@features/guides/content/body-confidence";
import { RichText } from "./RichText";
import { CARD_SHADOW, GRAD_BUTTON, GRAD_TEXT } from "./styles";

/** One person in the "almost half" figure: the brand gradient, or the quiet grey of the rest. */
function Person({ on }: { on: boolean }) {
  const stroke = on ? "url(#lgp)" : "#D8D5DE";
  return (
    <svg width="36" height="36" viewBox="0 0 38 38" fill="none" aria-hidden="true">
      <path
        d="M19 20.5833C23.3723 20.5833 26.9167 17.0389 26.9167 12.6667C26.9167 8.29441 23.3723 4.75 19 4.75C14.6277 4.75 11.0833 8.29441 11.0833 12.6667C11.0833 17.0389 14.6277 20.5833 19 20.5833Z"
        stroke={stroke}
        strokeWidth="3.16667"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M31.6667 33.25C31.6667 29.8906 30.3321 26.6688 27.9567 24.2933C25.5812 21.9179 22.3594 20.5833 19 20.5833C15.6406 20.5833 12.4188 21.9179 10.0433 24.2933C7.66785 26.6688 6.33333 29.8906 6.33333 33.25"
        stroke={stroke}
        strokeWidth="3.16667"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

const ROW = Array.from({ length: 10 }, (_, i) => i);

/** The second guide has no Mira, and names its figure's source on the card. */
export type HeroCopy = Omit<typeof HERO, "ctaMira"> & { ctaMira?: string; source?: string };

/** The board's hero: the promise, the ways in, and the card that says how many want this. */
export function Hero({ copy }: { copy: HeroCopy }) {
  return (
    <section className="bg-white pt-[80px] pb-[64px]">
      <div className="wrap hero">
        <div className="flex flex-col gap-[20px]">
          <h1 className="m-0 font-serif font-semibold text-[58px] max-[720px]:text-[38px] leading-[1.1] tracking-[-0.01em] text-ap-ink text-balance">
            <RichText parts={copy.title} />
          </h1>
          <p className="m-0 text-[19px] leading-[1.6] text-ap-body max-w-[560px]">{copy.lead}</p>
          <div className="m-herocta flex flex-wrap items-center gap-[12px] mt-[8px]">
            <a
              className={`lift inline-flex items-center gap-[10px] py-[16px] px-[28px] rounded-full ${GRAD_BUTTON} text-white font-bold text-[16px] no-underline shadow-[0_10px_26px_-12px_rgba(191,102,217,0.75)]`}
              href="#practices"
            >
              {copy.ctaPractice}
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
                <path d="M5 12h14M13 6l6 6-6 6" />
              </svg>
            </a>
            {copy.ctaMira ? (
              <a
                className="lift inline-flex items-center gap-[10px] py-[16px] px-[28px] rounded-full bg-ap-ink text-white font-bold text-[16px] no-underline"
                href="#chat"
              >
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
                {copy.ctaMira}
              </a>
            ) : null}
          </div>
        </div>
        <div
          className={`bg-white border border-ap-line rounded-[27px] p-[40px] flex flex-col gap-[18px] ${CARD_SHADOW}`}
        >
          <div className="text-[12px] font-bold tracking-[.1em] uppercase text-ap-plum">
            {copy.kicker}
          </div>
          <div
            className="w-[396px] max-w-full flex flex-col gap-[12px] -ml-[3px]"
            role="img"
            aria-label={copy.figureLabel}
          >
            {copy.figureLit.map((lit, row) => (
              <div key={row} className="flex gap-[4px]">
                {ROW.map((i) => (
                  <Person key={i} on={i < lit} />
                ))}
              </div>
            ))}
          </div>
          {/* 36px below 360px: "Almost half" can't wrap, and at 44px it is wider than a 320px phone's card. */}
          <div className="font-serif font-semibold text-[44px] leading-[1.1] tracking-[-0.01em] text-ap-ink max-[360px]:text-[36px]">
            <span className={`whitespace-nowrap ${GRAD_TEXT}`}>{copy.stat}</span>
            {copy.statTail}
          </div>
          <p className="m-0 font-serif text-[21px] leading-[1.45] text-ap-ink text-balance">
            <RichText parts={copy.text} />
          </p>
          {copy.source ? <div className="text-[12px] text-ap-muted">{copy.source}</div> : null}
        </div>
      </div>
    </section>
  );
}
