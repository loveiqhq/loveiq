/**
 * A report payload for one of Sanjin's seven test people (fixtures/report-profiles.json), with every
 * text replaced by its own Text Library id: the screens can be drawn and checked without the private
 * texts. A men's row reads "<id>:men", a rarity row "rarity <key>".
 */
import type { EngineProfile, ReportTexts, TextRow } from "@features/libido-blueprint/logic/report";
import { payloadFor, type LibidoReportPayload } from "@features/libido-blueprint/server/reportView";

import PEOPLE from "./fixtures/report-profiles.json";

/** jsdom has none, and the stories watch their own height: one look when the watching starts. */
globalThis.ResizeObserver ??= class {
  constructor(private look: ResizeObserverCallback) {}
  observe() {
    this.look([], this);
  }
  unobserve() {}
  disconnect() {}
};

/** Every id is there, so the statics are the fixed rows the screens ask for by name. */
const STATIC_IDS = [
  "C01-SUB",
  ...[
    "TITLE",
    "MAP-ON",
    "MAP-OFF",
    "MAP-LEVELS",
    "MAP-CENTER",
    "MAP-YOU",
    "MAP-HINT",
    "SCALE-ON",
    "SCALE-OFF",
    "SCALE-BANDS",
    "STYLE-HEAD",
    "STYLE-SPONT",
    "STYLE-RESP",
    "ON-HEAD",
    "OFF-HEAD",
    "LINES-HEAD",
    "LINES-NAMES",
    "LINES-SCALE",
    "LINES-NORM",
  ].map((k) => `C02-${k}`),
  "C03-RES-HEAD",
  ...["COUNT", "HEAD", "INTRO", "LIST-1", "LIST-2", "LIST-3", "LIST-4", "BUTTON", "CHAPTER"].map(
    (k) => `C06-${k}`
  ),
  ...[
    "HEAD",
    "INTRO",
    "CHECKIN-HEAD",
    "CHECKIN-TEXT",
    "CHECKIN-OPTIONS",
    "CHECKIN-WHEN",
    "REMIND",
    "HELP-HEAD",
    "HELP-TEXT",
    "SOURCES-HEAD",
    "SOURCES-COUNT",
    "SOURCES-BTN",
  ].map((k) => `C15-${k}`),
  ...["TITLE", "HEAD", "INTRO", "STORY", "LIST", "GROUP-MEASURE", "GROUP-BACKGROUND", "FOOTER"].map(
    (k) => `C16-${k}`
  ),
];

class Ids extends Map<string, TextRow> {
  override get(id: string): TextRow {
    return { w: id, m: `${id}:men` };
  }
  /** Every row but the versions for some readers only (S9: a strong desire, no partner). */
  override has(id: string): boolean {
    return !/:(high|single)$/.test(id);
  }
  override keys(): MapIterator<string> {
    return STATIC_IDS[Symbol.iterator]() as MapIterator<string>;
  }
}

export const ID_TEXTS: ReportTexts = {
  blocks: new Ids(),
  rarity: {
    get: (k: string) => ({ share: 12, text: `rarity ${k}` }),
  } as unknown as ReportTexts["rarity"],
};

export type TestPerson = keyof typeof PEOPLE;

export function testPayload(name: TestPerson, unlocked = true): LibidoReportPayload {
  return payloadFor(PEOPLE[name].input as EngineProfile, unlocked, ID_TEXTS);
}
