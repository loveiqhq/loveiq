import Image from "next/image";
import type { ReactNode } from "react";
import type { CREDIBILITY } from "@features/guides/content/body-confidence";
import { RichText } from "./RichText";
import { GRAD_TEXT } from "./styles";

const ICON = {
  width: 18,
  height: 18,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.8,
  strokeLinecap: "round",
  strokeLinejoin: "round",
  "aria-hidden": true,
} as const;

/** The three points' icons: a paper, stacked layers (models), an open book. */
const POINT_ICONS: ReactNode[] = [
  <svg key="paper" {...ICON}>
    <path d="M14 2.5H7a2 2 0 0 0-2 2v15a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7.5z" />
    <path d="M14 2.5v5h5M9 13h6M9 17h6" />
  </svg>,
  <svg key="layers" {...ICON}>
    <path d="M12 3 3 7.5l9 4.5 9-4.5z" />
    <path d="m3 12 9 4.5 9-4.5M3 16.5 12 21l9-4.5" />
  </svg>,
  <svg key="book" {...ICON}>
    <path d="M3 5.5h6a3 3 0 0 1 3 3V20a2.5 2.5 0 0 0-2.5-2.5H3z" />
    <path d="M21 5.5h-6a3 3 0 0 0-3 3V20a2.5 2.5 0 0 1 2.5-2.5H21z" />
  </svg>,
];

const QUOTE_MARK = `[font-style:normal] font-bold ${GRAD_TEXT}`;

/** "Why you can trust this guide": Dr. Dijana Galijašević's quote and what the guide rests on. */
export function Credibility({ copy }: { copy: typeof CREDIBILITY }) {
  return (
    <section
      className="py-[40px] bg-transparent border border-solid border-ap-lilac"
      id="credibility"
      aria-label={copy.label}
    >
      <div className="wrap">
        <div className="credrow grid grid-cols-[minmax(0,1fr)_1px_minmax(0,1fr)] gap-[40px] items-center">
          <figure className="m-0 flex flex-col gap-[16px]">
            <blockquote className="m-0 font-serif italic text-[19px] leading-[1.5] text-ap-ink">
              <span className={QUOTE_MARK} aria-hidden="true">
                “
              </span>
              {copy.quote}
              <span className={QUOTE_MARK} aria-hidden="true">
                ”
              </span>
            </blockquote>
            <figcaption className="flex items-center gap-[12px]">
              <Image
                className="flex-none w-[44px] h-[44px] rounded-full object-cover bg-[#e4ddf3]"
                src={copy.portrait}
                alt={copy.portraitAlt}
                width={44}
                height={44}
              />
              <span className="flex flex-col gap-[1px]">
                <span className="text-[15px] font-bold text-ap-ink">{copy.name}</span>
                <span className="text-[13px] text-ap-muted">{copy.role}</span>
              </span>
            </figcaption>
          </figure>
          <span className="cred-div self-stretch w-[1px] bg-ap-line" aria-hidden="true" />
          <div className="flex flex-col gap-[8px]">
            <ul className="m-0 p-0 list-none flex flex-col">
              {copy.points.map((point, i) => (
                <li
                  key={i}
                  className={`flex items-center gap-[12px] py-[8px] ${i ? "[border-top:1px_solid_#f0edf4]" : ""}`}
                >
                  <span className="flex-none w-[30px] h-[30px] rounded-[9px] box-border inline-flex items-center justify-center bg-[#fff1ea] border border-[#ffd2c2] text-[#c2410c]">
                    {POINT_ICONS[i]}
                  </span>
                  <span className="text-[14px] leading-[1.45] text-ap-body">
                    <RichText parts={point} />
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </section>
  );
}
