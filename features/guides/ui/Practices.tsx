import type { ReactNode } from "react";
import type { PRACTICE_COPY } from "@features/guides/content/body-confidence";
import type { Practice } from "@features/guides/content/body-confidence-lists";
import { PracticeCarousel } from "./PracticeCarousel";
import { RichText } from "./RichText";
import { H2, H2_LINE } from "./styles";

/**
 * "The Practice" (#practices): the practices in three stages, a roadmap over the weeks and one card
 * per practice (#practice-1 and on, the anchors Mira links to). `children` follows the cards (the
 * second guide's quick wins). The carousel reaches to the window's right edge on wide screens; the section clips it there, so a window
 * whose scrollbar takes width never scrolls sideways.
 */
export function Practices({
  copy,
  practices,
  stages,
  weeks,
  children,
}: {
  copy: typeof PRACTICE_COPY;
  practices: Practice[];
  stages: Array<{ weeks: string; theme: string; items: number[] }>;
  weeks: string[];
  children?: ReactNode;
}) {
  const { title, lead, intro, ...labels } = copy;
  return (
    <section
      className="bg-[#faf6f4] pt-[56px] pb-[80px] max-[640px]:pt-[48px] max-[640px]:pb-[56px] overflow-x-clip"
      id="practices"
    >
      <div className="wrap flex flex-col gap-[20px]">
        <div className="flex flex-col gap-[16px] min-w-0">
          <h2 className={H2}>{title}</h2>
          <p className={H2_LINE}>{lead}</p>
          <p className="m-0 text-[16px] leading-[1.75] text-ap-body">
            <RichText parts={intro} />
          </p>
        </div>
        <PracticeCarousel copy={labels} practices={practices} stages={stages} weeks={weeks} />
        {children}
      </div>
    </section>
  );
}
