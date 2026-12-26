import type { LibidoReportPayload, ReportScreen, ScreenKey } from "../../server/reportView";
import type { RequestKind } from "../../server/store";

export type { LibidoReportPayload, ReportScreen, ScreenKey };

/** Every report screen gets the reader's whole payload, its own entry, and a way to move. */
export interface ScreenProps {
  payload: LibidoReportPayload;
  screen: ReportScreen;
  /** For a reason page: which one, 0 for the first. */
  reasonIndex?: number;
  /** Opens another screen (the paywall's button, a link to the sources). */
  go: (key: ScreenKey) => void;
  /** The paywall's button: opens the price choice. Set by the shell. */
  onUnlock?: () => void;
  /** A request was stored, or taken back: the shell keeps it for when the reader comes back here. */
  onRequest?: (kind: RequestKind, on: boolean, remindOn?: string) => void;
}

/** The fixed design text with this Text Library id, or "" if it isn't in the payload. */
export const s = (payload: LibidoReportPayload, id: string): string => payload.statics[id] ?? "";
