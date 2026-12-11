import type { SPECIALISTS } from "@features/guides/content/body-confidence";
import type {
  MatchQuestion,
  SpecialistExample,
} from "@features/guides/content/body-confidence-lists";
import { RichText } from "./RichText";
import { ScrollStrip } from "./ScrollStrip";
import { SpecialistMatch } from "./SpecialistMatch";
import { H2 } from "./styles";

/**
 * "Find a qualified specialist" (#experts): three example specialists and the lead survey beside
 * them (SpecialistMatch). The example cards share their rows (a subgrid), so names, titles and
 * focus lines line up across them. From 900px down the survey comes first; on phones the
 * examples swipe (guide.css). The page draws this section only where it may show
 * (features/guides/server/access.ts showSpecialists).
 */
export function Specialists({
  copy,
  examples,
  questions,
}: {
  copy: typeof SPECIALISTS;
  examples: SpecialistExample[];
  questions: MatchQuestion[];
}) {
  const { title, intro, examplesNote, ...tile } = copy;
  return (
    <section
      id="experts"
      className="bg-ap-lilac py-[80px] max-[640px]:pt-[48px] max-[640px]:pb-[56px]"
    >
      <div className="wrap flex flex-col gap-[32px]">
        {/* The board fixes the heading at 732px across its empty grid, capped here at the page's
            width; the phone board leaves it out, as here from 720px down (where the grid's one
            column would grow to a fixed width). */}
        <div className="g2 gap-y-[24px] gap-x-[56px] items-end">
          <h2 className={`${H2} col-span-full w-[732px] max-w-full max-[720px]:w-auto`}>
            <RichText parts={title} />
          </h2>
        </div>
        <p className="m-0 text-[16px] leading-[1.75] text-ap-body max-w-[760px]">{intro}</p>
        <div className="fdgrid grid grid-cols-[repeat(3,minmax(0,1fr))_minmax(0,1.75fr)] gap-[16px] items-start">
          <div className="[grid-column:1/span_3] flex flex-col gap-[12px]">
            <ScrollStrip className="fdex grid grid-cols-3 gap-x-[12px] gap-y-0 items-start">
              {examples.map((e) => (
                <article
                  key={e.id}
                  className="bg-white border border-ap-line rounded-[24px] p-[20px] grid [grid-row:span_3] grid-rows-subgrid gap-y-[10px] content-start min-w-0"
                >
                  <div className="flex gap-[10px] items-center">
                    <span
                      aria-hidden="true"
                      className="w-[40px] h-[40px] rounded-full bg-[#ece6fb] text-ap-ink text-[14px] font-bold inline-flex items-center justify-center flex-none"
                    >
                      {e.ini}
                    </span>
                    <div className="flex flex-col gap-[1px] min-w-0">
                      <span className="text-[15px] font-bold leading-[1.3] text-ap-ink">
                        {e.name}
                      </span>
                      <span className="flex items-center gap-[4px] text-[12px] text-ap-muted">
                        <svg
                          aria-hidden="true"
                          width="12"
                          height="12"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="#795fc8"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          className="flex-none"
                        >
                          <path d="M12 21s7-6.2 7-11.5A7 7 0 0 0 5 9.5C5 14.8 12 21 12 21z" />
                          <circle cx="12" cy="9.5" r="2.5" />
                        </svg>
                        {e.city}
                      </span>
                    </div>
                  </div>
                  <span className="text-[13px] leading-[1.5] text-ap-muted">{e.title}</span>
                  <span className="text-[14px] leading-[1.55] text-ap-body">{e.focus}</span>
                </article>
              ))}
            </ScrollStrip>
            <div className="flex items-start gap-[10px] py-[14px] px-[16px] rounded-[16px] border border-dashed border-[#d9cdf3] text-[13px] leading-[1.5] text-ap-plum">
              <svg
                aria-hidden="true"
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="#795fc8"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="flex-none"
              >
                <circle cx="12" cy="12" r="9" />
                <path d="M12 11v5" />
                <path d="M12 8h.01" />
              </svg>
              {examplesNote}
            </div>
          </div>
          <SpecialistMatch copy={tile} questions={questions} />
        </div>
      </div>
    </section>
  );
}
