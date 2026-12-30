import { Fragment } from "react";
import type { SOURCES } from "@features/guides/content/body-confidence";
import type { Paper } from "@features/guides/content/body-confidence-lists";
import { LegalLinks } from "@features/mira/ui/MiraShell";

/** The sources' words. A guide that lists its `papers` links each one, then names its `books`. */
export type SourcesCopy = typeof SOURCES & {
  papers?: Array<Pick<Paper, "authors" | "journal" | "doi">>;
  books?: string;
};

/**
 * The guide's foot: its sources and the note that it's educational, then the legal links every
 * Mira page carries (the board has none; the page no longer sits in Mira's frame).
 * `mira`: whether she is on the page, and with her the link to how she handles data.
 */
export function SourcesFooter({ copy, mira }: { copy: SourcesCopy; mira: boolean }) {
  return (
    <footer className="bg-ap-ground pt-[56px] pb-[72px]">
      <div className="wrap flex flex-col gap-[14px]">
        <div className="text-[12px] font-bold tracking-[.1em] uppercase text-[#5f6675]">
          {copy.title}
        </div>
        <p className="m-0 text-[13px] leading-[1.7] text-ap-muted">
          {copy.text}
          {copy.papers?.map((p) => (
            <Fragment key={p.doi}>
              {" "}
              <a
                className="underline"
                href={`https://doi.org/${p.doi}`}
                target="_blank"
                rel="noopener noreferrer"
              >
                {p.authors}
              </a>
              , {p.journal} ·
            </Fragment>
          ))}
          {copy.books ? ` ${copy.books}` : null}
        </p>
        <p className="m-0 text-[13px] text-ap-muted">{copy.note}</p>
        <LegalLinks mira={mira} />
      </div>
    </footer>
  );
}
