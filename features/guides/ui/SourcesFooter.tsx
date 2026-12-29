import type { SOURCES } from "@features/guides/content/body-confidence";
import { LegalLinks } from "@features/mira/ui/MiraShell";

/**
 * The guide's foot: its sources and the note that it's educational, then the legal links every
 * Mira page carries (the board has none; the page no longer sits in Mira's frame).
 * `mira`: whether she is on the page, and with her the link to how she handles data.
 */
export function SourcesFooter({ copy, mira }: { copy: typeof SOURCES; mira: boolean }) {
  return (
    <footer className="bg-ap-ground pt-[56px] pb-[72px]">
      <div className="wrap flex flex-col gap-[14px]">
        <div className="text-[12px] font-bold tracking-[.1em] uppercase text-[#5f6675]">
          {copy.title}
        </div>
        <p className="m-0 text-[13px] leading-[1.7] text-ap-muted">{copy.text}</p>
        <p className="m-0 text-[13px] text-ap-muted">{copy.note}</p>
        <LegalLinks mira={mira} />
      </div>
    </footer>
  );
}
