"use client";

import { useState } from "react";
import { SupportPanel } from "@features/mira/ui/SupportPanel";

/** Mira's support lines, for a guide without her: `country`'s first, where we know it. */
export function HelpLines({ country }: { country: string | null }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="self-start min-h-[44px] mt-[6px] py-[10px] px-[20px] rounded-full border border-ap-line bg-white font-bold text-[15px] text-ap-ink"
      >
        See help lines by country
      </button>
      {open ? (
        <SupportPanel
          highlight={country ? { code: country } : null}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}
