import type { ReactNode } from "react";
import type { HELP } from "@features/guides/content/body-confidence";

/** "When a guide isn’t enough": where a professional helps more than a guide can. */
export function Help({ copy, children }: { copy: typeof HELP; children?: ReactNode }) {
  return (
    <section className="bg-white py-[72px]">
      <div className="wrap">
        <div className="border border-ap-line rounded-[27px] p-[32px] grid grid-cols-[auto_minmax(0,1fr)] gap-[24px] items-start max-[640px]:grid-cols-[minmax(0,1fr)] max-[640px]:p-[24px] max-[640px]:gap-[16px]">
          <span
            aria-hidden="true"
            className="w-[52px] h-[52px] rounded-[13px] box-border border-[2px] border-transparent [background:linear-gradient(#fcf9ff,#fcf9ff)_padding-box,linear-gradient(135deg,#fe6839_0%,#bf66d9_50%,#958ef6_100%)_border-box] inline-flex items-center justify-center"
          >
            <svg
              width="26"
              height="26"
              viewBox="0 0 24 24"
              fill="none"
              stroke="#3a2a55"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M12 3l7 3v5c0 4.5-3 8.5-7 10-4-1.5-7-5.5-7-10V6l7-3z" />
              <path d="M9 12l2 2 4-4" />
            </svg>
          </span>
          <div className="flex flex-col gap-[10px]">
            <h2 className="m-0 font-serif font-medium text-[30px] text-ap-ink">{copy.title}</h2>
            <p className="m-0 text-[16px] leading-[1.65] text-ap-body">{copy.text}</p>
            {children}
          </div>
        </div>
      </div>
    </section>
  );
}
