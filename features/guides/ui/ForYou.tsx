import type { FOR_YOU } from "@features/guides/content/body-confidence";
import type { TypicalRow } from "@features/guides/content/body-confidence-lists";
import { RichText } from "./RichText";
import { TypicalRows } from "./TypicalRows";
import { H2_BASE } from "./styles";

const ICON = {
  width: 28,
  height: 28,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "url(#lgb)",
  strokeWidth: 1.6,
  strokeLinecap: "round",
  strokeLinejoin: "round",
  "aria-hidden": true,
} as const;

const ICONS = {
  heart: (
    <svg {...ICON}>
      <path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 1 0-7.8 7.8l1 1L12 21l7.8-7.6 1-1a5.5 5.5 0 0 0 0-7.8z" />
    </svg>
  ),
  clock: (
    <svg {...ICON}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </svg>
  ),
  people: (
    <svg {...ICON}>
      <circle cx="9" cy="8" r="4" />
      <path d="M2 21a7 7 0 0 1 14 0" />
      <path d="M16 4a4 4 0 0 1 0 8" />
      <path d="M18 14.5a7 7 0 0 1 4 6.5" />
    </svg>
  ),
};

/** "About low body confidence in sex": how it feels, when, who, and what's typical (#for-you). */
export function ForYou({ copy, rows }: { copy: typeof FOR_YOU; rows: TypicalRow[] }) {
  return (
    <section
      className="bg-white py-[80px] max-[640px]:pt-[48px] max-[640px]:pb-[56px]"
      id="for-you"
    >
      <div className="wrap">
        <article className="challenge-card bg-white border border-ap-line rounded-[28px] overflow-hidden shadow-[0_22px_54px_-20px_rgba(103,60,120,0.25)]">
          <div className="pt-[32px] px-[32px] pb-[28px] flex flex-col gap-[24px]">
            <h2 className={`${H2_BASE} text-[34px]`}>{copy.title}</h2>
            <div className="g3 gap-[14px]">
              {copy.cards.map((card) => (
                <div
                  key={card.title}
                  className="bg-[#faf8fd] rounded-[20px] p-[22px] flex flex-col gap-[10px]"
                >
                  {ICONS[card.icon]}
                  <div className="font-serif text-[19px] font-medium text-ap-ink">{card.title}</div>
                  <p className="m-0 text-[14px] leading-[1.6] text-ap-body">
                    <RichText parts={card.text} />
                  </p>
                </div>
              ))}
            </div>
          </div>
          <TypicalRows
            rows={rows}
            copy={{
              typicalTitle: copy.typicalTitle,
              typicalHint: copy.typicalHint,
              typicalHintPhone: copy.typicalHintPhone,
              showLess: copy.showLess,
              more: copy.more,
              expand: copy.expand,
              collapse: copy.collapse,
            }}
          />
        </article>
      </div>
    </section>
  );
}
