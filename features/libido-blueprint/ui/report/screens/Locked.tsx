import type { FC } from "react";

import type { ScreenProps } from "../types";

/** A chapter behind the paywall, before payment: its name, a lock, and the way to the paywall. */
const Locked: FC<ScreenProps> = ({ screen, go }) => (
  <div className="flex flex-1 flex-col items-start justify-center gap-5">
    <span
      aria-hidden
      className="flex h-12 w-12 items-center justify-center rounded-full bg-[#f3ecff] text-[#795fc8]"
    >
      <svg
        width="20"
        height="20"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <rect x="5" y="11" width="14" height="10" rx="2" />
        <path d="M8 11V8a4 4 0 0 1 8 0v3" />
      </svg>
    </span>
    <h1 className="font-serif text-[30px] font-semibold leading-[1.15] text-[#161021]">
      {screen.title}
    </h1>
    <p className="text-[16px] leading-[25px] text-[#3f3a4d]">This page is in your full report.</p>
    <button
      type="button"
      onClick={() => go("unlock")}
      className="min-h-[44px] rounded-full bg-[#161021] px-6 text-[15px] font-semibold text-white focus-visible-ring"
    >
      See the full report
    </button>
  </div>
);

export default Locked;
