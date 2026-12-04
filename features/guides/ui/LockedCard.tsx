import Link from "next/link";
import type { ReactNode } from "react";
import { GUIDE_UNLOCK_PATH } from "@features/guide-purchase/logic/journey";
import { PRACTICE_OUTLINE } from "@features/guides/outline";
import { CARD_SHADOW, H2, INK_PILL, STAGE_BG, STAGE_DOT, STAGE_INK, TAG } from "./styles";

/**
 * A section of the guide that its free half shows locked: the section's title and anchor (so the
 * contents menu and Mira's links still land on it), what it holds in one line, and the way to the
 * paywall. `anchor` adds a second landing spot inside the card (#chat, Mira's card).
 */
export function LockedCard({
  id,
  anchor,
  tone,
  title,
  text,
  badge,
  unlock,
  children,
}: {
  id: string;
  anchor?: string;
  /** The section's background, as the whole guide draws it. */
  tone: string;
  title: string;
  text: string;
  badge: string;
  /** The link's words, with the price: "Unlock the full guide · €3.99". */
  unlock: string;
  children?: ReactNode;
}) {
  return (
    <section id={id} className={`${tone} py-[72px] max-[640px]:py-[48px]`}>
      <div className="wrap flex flex-col gap-[24px]">
        <h2 className={H2}>{title}</h2>
        <div
          id={anchor}
          className={`bg-white border border-ap-line rounded-[27px] p-[32px] flex flex-col gap-[20px] max-[640px]:p-[24px] ${CARD_SHADOW}`}
        >
          <span
            className={`${TAG} self-start inline-flex items-center gap-[6px] bg-ap-lilac text-[#6b5b95]`}
          >
            <svg
              aria-hidden="true"
              width="12"
              height="12"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <rect x="4" y="11" width="16" height="10" rx="2" />
              <path d="M8 11V7a4 4 0 0 1 8 0v4" />
            </svg>
            {badge}
          </span>
          <p className="m-0 text-[16px] leading-[1.75] text-ap-body max-w-[720px]">{text}</p>
          {children}
          <Link href={GUIDE_UNLOCK_PATH} className={`${INK_PILL} self-start no-underline`}>
            {unlock}
            <svg
              aria-hidden="true"
              width="15"
              height="15"
              viewBox="0 0 24 24"
              fill="none"
              stroke="#ffffff"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="flex-none"
            >
              <path d="M5 12h14M13 6l6 6-6 6" />
            </svg>
          </Link>
        </div>
      </div>
    </section>
  );
}

/**
 * The seven practices as the outline names them (features/guides/outline.ts, shown anywhere),
 * in their three stages. Each keeps its anchor, #practice-1 to 7, so a practice Mira links to
 * lands on its name here.
 */
export function PracticeOutlineList() {
  const stages = [...new Set(PRACTICE_OUTLINE.map((p) => p.stage))];
  return (
    <div className="flex flex-col gap-[16px]">
      {stages.map((stage, s) => {
        const practices = PRACTICE_OUTLINE.filter((p) => p.stage === stage);
        return (
          <div key={stage} className="flex flex-col gap-[8px]">
            <h3
              className="m-0 flex items-center gap-[8px] text-[12px] font-extrabold tracking-[.08em] uppercase"
              style={{ color: STAGE_INK[s] }}
            >
              <span
                aria-hidden="true"
                className="w-[8px] h-[8px] rounded-full"
                style={{ background: STAGE_DOT[s] }}
              />
              {stage}
            </h3>
            <ol start={practices[0]?.number} className="m-0 p-0 list-none flex flex-col gap-[8px]">
              {practices.map((p) => (
                <li
                  key={p.id}
                  id={`practice-${p.number}`}
                  className="flex items-center gap-[14px] py-[12px] px-[16px] rounded-[16px]"
                  style={{ background: STAGE_BG[s] }}
                >
                  <span
                    aria-hidden="true"
                    className="flex-none w-[32px] h-[32px] rounded-full bg-white inline-flex items-center justify-center text-[14px] font-bold"
                    style={{ color: STAGE_INK[s] }}
                  >
                    {p.number}
                  </span>
                  <span className="flex-1 min-w-0 text-[16px] font-bold text-ap-ink">{p.name}</span>
                  <span className="flex-none text-[13px] text-ap-muted">{p.time}</span>
                </li>
              ))}
            </ol>
          </div>
        );
      })}
    </div>
  );
}
