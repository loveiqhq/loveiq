import type { INTRO } from "@features/guides/content/body-confidence";
import { RichText } from "./RichText";
import { GRAD_BUTTON } from "./styles";

/** The step number's ring: the brand gradient as a 2px border around a pale disc. */
const STEP_RING =
  "flex-none w-[44px] h-[44px] rounded-full box-border border-[2px] border-transparent [background:linear-gradient(#fcf9ff,#fcf9ff)_padding-box,linear-gradient(135deg,#fe6839_0%,#bf66d9_50%,#958ef6_100%)_border-box] text-[#3a2a55] font-serif font-semibold text-[20px] inline-flex items-center justify-center shadow-[0_0_0_6px_#ffffff]";

/** The second guide's board fills the ring, and draws the line between the steps in the gradient. */
const STEP_DISC = `flex-none w-[44px] h-[44px] rounded-full ${GRAD_BUTTON} text-white font-serif font-semibold text-[20px] inline-flex items-center justify-center shadow-[0_0_0_6px_#ffffff]`;

/** "About this guide": the welcome, and how to use the guide in three steps (#how). */
export function Intro({ copy, filled = false }: { copy: typeof INTRO; filled?: boolean }) {
  return (
    <section
      className="bg-white pt-[88px] pb-[88px] max-[640px]:pt-[48px] max-[640px]:pb-[56px]"
      id="intro"
      aria-label={copy.label}
    >
      <div className="wrap">
        <div className="g2 gap-y-[32px] gap-x-[56px] items-start">
          <div className="rounded-[27px] flex flex-col gap-[16px] bg-white">
            {copy.paragraphs.map((p, i) => (
              <p key={i} className="m-0 text-[17px] leading-[1.7] text-ap-body">
                <RichText parts={p} />
              </p>
            ))}
          </div>
          <div className="flex flex-col gap-[20px]" id="how">
            <ol className="relative m-0 p-0 list-none flex flex-col gap-[24px]">
              <span
                className={
                  filled
                    ? "absolute left-[21px] top-[22px] bottom-[90px] w-[2px] opacity-50 bg-[linear-gradient(180deg,#fe6839_0%,#bf66d9_50%,#958ef6_100%)]"
                    : "absolute left-[21.5px] top-[22px] bottom-[90px] w-[1px] bg-[#e7e2ee]"
                }
                aria-hidden="true"
              />
              {copy.steps.map((step, i) => (
                <li key={step.title} className="relative flex gap-[18px] items-start">
                  <span className={filled ? STEP_DISC : STEP_RING} aria-hidden="true">
                    {i + 1}
                  </span>
                  <div className="flex flex-col gap-[4px] pt-[2px]">
                    <span className="text-[13px] font-semibold text-ap-plum">{step.meta}</span>
                    <h3 className="m-0 font-serif font-medium text-[22px] text-ap-ink">
                      {step.title}
                    </h3>
                    <p className="m-0 text-[15px] leading-[1.6] text-ap-body">{step.text}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </div>
      </div>
    </section>
  );
}
