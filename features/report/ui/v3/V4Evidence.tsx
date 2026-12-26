"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FC,
  type FocusEvent,
  type ReactNode,
} from "react";
import type { Report3Run } from "@/data/report3-archetype-page";
import { trackReportEvidence } from "@features/analytics/client";
import type { ReaderEvidence } from "@features/report/server/evidence";
import { lockBodyScroll, unlockBodyScroll } from "@shared/ui/body-scroll-lock";
import { useCloseOnBack } from "../hooks/useCloseOnBack";

/**
 * "How do you know?": the study behind a claim of the report, one tap from the claim.
 *
 * The payload's `evidence` holds only studies whose claim stands in copy this reader can read
 * (features/report/server/evidence.ts), and none at all while the `report_evidence` switch is
 * off. V4Runs draws the copy, so it asks here where a claim's sentence ends and puts the button
 * there. The window is the share window's own (report-share-modal), as a native modal dialog:
 * the browser keeps the focus inside and the report behind it inert.
 */

interface Evidence {
  entries: readonly ReaderEvidence[];
  open: (entry: ReaderEvidence) => void;
}

const V4EvidenceContext = createContext<Evidence | null>(null);

const tracked = ({ id, chapter }: ReaderEvidence) => ({ evidence_id: id, section_id: chapter });

/**
 * A sentence's end: its stop, and the quote or bracket that closes with it. Before a small
 * letter it is no end: the copy quotes whole questions inside its sentences.
 */
const SENTENCE_END = /[.!?…]["'”’)\]]*(?=\s+[^\sa-z]|\s*$)/;
/** The same at the end of a claim, so a claim that is a whole sentence ends where it ends. */
const CLAIM_TAIL = /[\s.!?…"'”’)\]]+$/;

/** The runs, with each study right behind the sentence its claim stands in. */
function withStudies(
  runs: readonly Report3Run[],
  entries: readonly ReaderEvidence[]
): readonly (Report3Run | ReaderEvidence)[] {
  // A veiled run is a paywall's: its words are blurred, so nothing stands behind them.
  const text = runs.map((run) => (run.veiled ? "" : run.text)).join("");
  const due = entries
    .flatMap((entry) => {
      const start = text.indexOf(entry.claim);
      if (start < 0) return [];
      const last = start + entry.claim.replace(CLAIM_TAIL, "").length;
      const end = SENTENCE_END.exec(text.slice(last));
      return [{ entry, at: end ? last + end.index + end[0].length : text.length }];
    })
    .sort((a, b) => a.at - b.at);
  if (!due.length) return runs;

  let from = 0;
  return runs.flatMap((run) => {
    if (run.veiled) return [run];
    const pieces: (Report3Run | ReaderEvidence)[] = [];
    const to = from + run.text.length;
    let cut = from;
    for (const { entry, at } of due) {
      if (at <= from || at > to) continue;
      pieces.push({ ...run, text: text.slice(cut, at) }, entry);
      cut = at;
    }
    from = to;
    return [...pieces, { ...run, text: text.slice(cut, to) }];
  });
}

export function useRunsWithEvidence(runs: readonly Report3Run[]) {
  const entries = useContext(V4EvidenceContext)?.entries;
  return entries ? withStudies(runs, entries) : runs;
}

/**
 * For a fold's `onFocus`: it opens once the focus is on a study's button its fade covers or its
 * peek leaves out, so the focus is never out of sight. A button in plain sight leaves it as it is.
 */
export const openForEvidence =
  (setOpen: (open: true) => void) =>
  ({ currentTarget: copy, target }: FocusEvent) => {
    // A folded copy's fade stands right behind it; an open one has none.
    const fade = copy.nextElementSibling;
    if (!fade || !target.matches(".rv4-evidence")) return;
    const end = target.getBoundingClientRect().bottom + copy.scrollTop;
    if (end > fade.getBoundingClientRect().top) setOpen(true);
  };

export const V4EvidenceButton: FC<{ entry: ReaderEvidence }> = ({ entry }) => {
  const evidence = useContext(V4EvidenceContext);
  return (
    <>
      {" "}
      <button
        type="button"
        className="rv4-evidence"
        aria-haspopup="dialog"
        aria-label={`How do you know? ${entry.claim}`}
        onClick={(event) => {
          // WebKit leaves a tapped button without the focus the window hands back to it.
          event.currentTarget.focus({ preventScroll: true });
          trackReportEvidence("report_evidence_opened", tracked(entry));
          evidence?.open(entry);
        }}
      >
        How do you know?
      </button>
    </>
  );
};

const V4EvidenceWindow: FC<{ entry: ReaderEvidence; onClose: () => void }> = ({
  entry,
  onClose,
}) => {
  const { claim, did, found, careful, study } = entry;
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const titleId = useId();
  useCloseOnBack(true, onClose);

  useEffect(() => {
    const dialog = dialogRef.current!;
    const opener = document.activeElement;
    lockBodyScroll();
    dialog.showModal();
    // The claim, not the close button: it is heard first, and the arrow keys scroll the window.
    titleRef.current?.focus({ preventScroll: true });
    return () => {
      unlockBodyScroll();
      // Shut first: an open modal keeps the focus, and React runs this twice in development.
      dialog.close();
      if (opener instanceof HTMLElement) opener.focus({ preventScroll: true });
    };
  }, []);

  return (
    <dialog
      ref={dialogRef}
      className="report-share-modal is-visible rv4-evidence-window"
      aria-modal="true"
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <div className="report-share-modal__backdrop" aria-hidden="true" />
      <div
        className="report-share-modal__viewport"
        data-lenis-prevent
        onClick={(event) => {
          if (event.target === event.currentTarget) onClose();
        }}
      >
        <div className="report-share-modal__dialog">
          <button
            type="button"
            className="report-share-modal__close"
            aria-label="Close"
            onClick={onClose}
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              aria-hidden="true"
            >
              <path d="m6 6 12 12M18 6 6 18" strokeLinecap="round" />
            </svg>
          </button>
          <div className="report-share-modal__inner">
            <h2
              ref={titleRef}
              id={titleId}
              tabIndex={-1}
              className="rv4-evidence-window__claim"
              data-long={claim.length > 110 || undefined}
            >
              {claim}
            </h2>
            {[
              ["What they did", did],
              ["What they found", found],
              ["What it can’t tell us", careful],
            ].map(([heading, text]) => (
              <div key={heading}>
                <h3>{heading}</h3>
                <p>{text}</p>
              </div>
            ))}
            <div className="rv4-evidence-window__study">
              <p>
                {study.authors} ({study.year}). {study.title.replace(/[^.?!]$/, "$&.")}{" "}
                <cite>{study.journal}</cite>.
              </p>
              <a
                href={`https://doi.org/${study.doi}`}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => trackReportEvidence("report_evidence_paper_opened", tracked(entry))}
              >
                Read the paper<span className="sr-only"> (opens in a new tab)</span>
              </a>
            </div>
          </div>
        </div>
      </div>
    </dialog>
  );
};

/** Around the report: hands its copy the studies, and opens one over it. */
export const V4EvidenceProvider: FC<{
  entries: readonly ReaderEvidence[] | undefined;
  children: ReactNode;
}> = ({ entries, children }) => {
  const [entry, open] = useState<ReaderEvidence | null>(null);
  const close = useCallback(() => open(null), []);
  const value = useMemo(() => (entries?.length ? { entries, open } : null), [entries]);
  return (
    <V4EvidenceContext.Provider value={value}>
      {children}
      {entry ? <V4EvidenceWindow entry={entry} onClose={close} /> : null}
    </V4EvidenceContext.Provider>
  );
};
