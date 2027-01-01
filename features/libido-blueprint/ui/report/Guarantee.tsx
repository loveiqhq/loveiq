import type { FC, ReactNode } from "react";

/** The money-back line under a price, as the guide card's board draws it. */
export const Guarantee: FC<{ children: ReactNode }> = ({ children }) => (
  // The board's green (#00892f) one shade darker: 4.5:1 on that card.
  <p className="flex items-center justify-center gap-2 text-[14px] font-bold leading-5 text-[#00832d]">
    <svg
      width={20}
      height={20}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.4}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
      <path d="M9 12l2 2 4-4" />
    </svg>
    {children}
  </p>
);
