import { decodeEntities } from "@shared/format/html-escape";
import logger from "@shared/observability/logger";
import { isPersonalDataExport, listsAddresses } from "./upsert";

/**
 * A spreadsheet as text, the same whether it is a Google Sheet (drive.ts) or an Excel workbook
 * (drive.ts and gmail.ts): each tab under its own heading, a line per row, cells joined with ", ".
 */

/**
 * 800,000 characters a spreadsheet, SHARED FAIRLY BETWEEN ITS TABS.
 *
 * The whole file used to be cut at 400,000, so every tab after the first big one was never
 * indexed. The "Assessments" workbook holds 3.2 million characters in 22 tabs, 2.3 million of
 * them in Challenges, and only its first 5 tabs were in the corpus when the team searched for
 * its Emotions, Areas of life and Life Situations tabs on 2026-10-16. Now a tab smaller than
 * its fair share goes in whole, what it leaves is shared among the larger ones, and a cut is
 * said where it is made, so every tab is there.
 */
export const SHEET_TEXT_LIMIT = 800_000;

export const TAB_CUT =
  "[truncated: this tab is longer than the brain indexes; open the sheet for the rest]";

/** The tabs' texts joined, each cut to its fair share of `budget`. */
export function fitTabs(
  tabs: string[],
  budget: number = SHEET_TEXT_LIMIT,
  cutNote: string = TAB_CUT
): string {
  const allow = new Array<number>(tabs.length).fill(0);
  let left = budget;
  // Smallest first: a tab under the even share frees the rest for the bigger ones.
  const bySize = tabs.map((t, i) => [t.length, i] as const).sort((a, b) => a[0] - b[0]);
  bySize.forEach(([size, i], k) => {
    const share = Math.floor(left / (tabs.length - k));
    allow[i] = Math.min(size, share);
    left -= allow[i]!;
  });
  return tabs
    .map((tab, i) => {
      if (tab.length <= allow[i]!) return tab;
      // On a line, so a row is never half shown; the heading always stays.
      const head = tab.indexOf("\n") + 1 || tab.length;
      const at = tab.lastIndexOf("\n", allow[i]);
      return `${tab.slice(0, Math.max(at, head))}\n${cutNote}`;
    })
    .join("\n\n");
}

/**
 * One cell as a row holds it: on one line. A line break inside a cell would let it forge the
 * "## <tab>" heading `markedParts` splits a spreadsheet at (cutting an example tab's later rows
 * away from its mark), and let `fitTabs`, which cuts at line ends, cut a row in the middle.
 *
 * Split at the breaks: one pattern for a break and the spaces around it took 9 seconds on a cell
 * of 130,000 spaces.
 */
export function sheetCell(cell: unknown): string {
  return String(cell ?? "")
    .split(/[\r\n]+/)
    .map((line) => line.trim())
    .filter(Boolean)
    .join(" ");
}

/** A row on its line, or "" when no cell holds anything. */
export function sheetLine(row: unknown[]): string {
  const line = row.map(sheetCell).join(", ").trim();
  return line.replace(/,/g, "").trim() ? line : "";
}

/**
 * A tab's rows under its name, or "" for a tab without any. NAME THE TAB: without it two tables run
 * together and a reader cannot tell which sheet a number came from, the same reason chunks carry
 * their document title.
 */
export function tabText(title: string, lines: string[]): string {
  return lines.length > 0 ? `## ${title}\n${lines.join("\n")}` : "";
}

/**
 * A spreadsheet's tabs as they may go in: null when it lists people's addresses, which keeps the whole file
 * out, and only the name of a tab with one row per person. The tabs beside it, the totals and the method,
 * are what the team looks for.
 */
export function tabsWithoutPeople(tabs: string[]): string[] | null {
  if (listsAddresses(tabs.join("\n"))) return null;
  return tabs.map((t) =>
    isPersonalDataExport(t)
      ? `${t.split("\n", 1)[0]}\n[left out: this tab has one row per person]`
      : t
  );
}

export type ZipEntry = {
  internalStream(type: "uint8array"): ZipStream;
  /** The size its header claims. */
  _data: { uncompressedSize?: number };
};
type ZipStream = {
  on(event: "data", cb: (chunk: Uint8Array) => void): ZipStream;
  on(event: "error", cb: (err: Error) => void): ZipStream;
  on(event: "end", cb: () => void): ZipStream;
  resume(): ZipStream;
  pause(): ZipStream;
};

/**
 * One entry, unpacked while COUNTING the bytes that really come out, and stopped past `max`: a
 * zip's header can lie about an entry's size, the inflated stream cannot. `size` is what came out:
 * when that is more than `max`, `data` is only the start. `data` is null when it is unreadable.
 */
export function readCapped(
  entry: ZipEntry,
  max: number
): Promise<{ data: Uint8Array | null; size: number }> {
  return new Promise((resolve) => {
    const chunks: Uint8Array[] = [];
    let size = 0;
    let settled = false;
    const settle = (data: Uint8Array | null) => {
      if (settled) return;
      settled = true;
      resolve({ data, size });
    };
    const stream = entry.internalStream("uint8array");
    stream
      .on("data", (chunk) => {
        if (settled) return;
        size += chunk.length;
        if (size > max) {
          stream.pause();
          settle(Buffer.concat(chunks));
          return;
        }
        chunks.push(chunk);
      })
      .on("error", () => settle(null))
      .on("end", () => settle(Buffer.concat(chunks)));
    stream.resume();
  });
}

/** An `.xlsx`, a zip of XML parts. The old `.xls` is another format, and stays unread. */
export const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/**
 * WHAT ONE WORKBOOK MAY COST. Anyone can send one by mail, and 4 MB of it can unpack to gigabytes.
 *
 * All its parts together unpack to at most 20 MB, as a job description's Word file may
 * (app/api/novutalent/jd): a workbook the size of "Assessments", 3.2 million characters in 22 tabs,
 * comes to 6 MB, and the slowest file made to attack this takes 2.5 seconds on a laptop. JSZip builds
 * an object per part before anything is unpacked, and 20 MB of nothing but headers made it take
 * 600 MB, so they are counted first; a big real workbook has a few hundred.
 */
const MAX_UNPACKED_BYTES = 20 * 1024 * 1024;
const MAX_PARTS = 5_000;
const MAX_TABS = 500;
/** Read from all tabs together, before `fitTabs` shares out SHEET_TEXT_LIMIT. */
const MAX_TEXT = 4 * SHEET_TEXT_LIMIT;
/** Excel's own limit for a cell. */
const MAX_CELL_CHARS = 32_767;

/** Text as a cell holds it. Excel writes a carriage return inside one as `_x000D_`. */
const plain = (xml: string): string =>
  decodeEntities(
    xml.replace(/_x([0-9a-f]{4})_/gi, "&#x$1;").replace(/&#(?:x0*[ad]|1[03]);/gi, "\n")
  );

/**
 * The tags of an XML text in order, each with the text since the one before it, and without its
 * prefix (`x:row` is `row`). A tag that closes itself comes twice, as `c` and `/c`. One pass, front
 * to back, so no file can make it slow. What a DOCTYPE defines is never expanded: `decodeEntities`
 * knows only names that stand for one character.
 */
function* tagsOf(xml: string): Generator<{ name: string; tag: string; text: string }> {
  let text = "";
  for (let at = 0; ;) {
    const open = xml.indexOf("<", at);
    if (open < 0) return;
    if (open > at) text += plain(xml.slice(at, open));
    const cdata = xml.startsWith("<![CDATA[", open);
    if (cdata || xml.startsWith("<!--", open)) {
      const end = xml.indexOf(cdata ? "]]>" : "-->", open + 4);
      if (end < 0) return;
      if (cdata) text += xml.slice(open + 9, end);
      at = end + 3;
      continue;
    }
    // Up to its ">", which may also stand inside a quoted value.
    let end = open + 1;
    for (let quote = 0; end < xml.length; end++) {
      const c = xml.charCodeAt(end);
      if (quote) quote = c === quote ? 0 : quote;
      else if (c === 34 || c === 39) quote = c;
      else if (c === 62) break;
    }
    if (end === xml.length) return;
    const tag = xml.slice(open + 1, end);
    const [, slash = "", prefixed = ""] = /^(\/?)([^\s/]*)/.exec(tag) ?? [];
    const name = prefixed.slice(prefixed.indexOf(":") + 1);
    yield { name: slash + name, tag, text };
    text = "";
    if (tag.endsWith("/")) yield { name: `/${name}`, tag, text };
    at = end + 1;
  }
}

/**
 * A tag's attributes, also without their prefixes (`r:id` is `id`). From its first 4,000 characters:
 * no real tag has more.
 */
function attributesOf(tag: string): Map<string, string> {
  const found = new Map<string, string>();
  const each = /([^\s=:"']{1,16})\s{0,9}=\s{0,9}(?:"([^"]*)"|'([^']*)')/g;
  for (const [, name = "", double, single] of tag.slice(0, 4_000).matchAll(each))
    found.set(name, plain(double ?? single ?? ""));
  return found;
}

/** The texts that cells name by number, each cleaned here once, however many cells name it. */
function sharedTexts(xml: string): string[] {
  const texts: string[] = [];
  let whole = "";
  for (const { name, text } of tagsOf(xml)) {
    if (name === "si") whole = "";
    else if (name === "/t") whole += text;
    else if (name === "/si") texts.push(sheetCell(whole).slice(0, MAX_CELL_CHARS));
  }
  return texts;
}

/** What a number format makes of a number. */
type NumberKind = "day" | "hours" | "percent" | null;

function kindOf(code: string): NumberKind {
  // Letters in quotes, behind a backslash or in brackets are text, a color or a language.
  const bare = code.slice(0, 255).replace(/"[^"]*"|\\.|[_*]./g, "");
  if (/\[(?:h+|m+|s+)\]/i.test(bare)) return "hours";
  const letters = bare.replace(/\[[^\]]*\]/g, "");
  return /[ymdhs]/i.test(letters) ? "day" : letters.includes("%") ? "percent" : null;
}

/** Excel's own formats, which a file names by number alone. 27-36 and 50-58 are East Asian days. */
function builtInFormat(id: string): string {
  if (/^(?:9|10)$/.test(id)) return "0%";
  if (id === "46") return "[h]:mm:ss";
  return /^(?:1[4-9]|2[0-27-9]|3[0-6]|4[57]|5[0-8])$/.test(id) ? "yyyy-mm-dd" : "";
}

/** Per cell style, in the order cells count them. */
function numberKinds(xml: string): NumberKind[] {
  const codes = new Map<string, string>();
  const kinds: NumberKind[] = [];
  let inCells = false;
  for (const { name, tag } of tagsOf(xml)) {
    if (name === "/cellXfs") break;
    if (name === "cellXfs") inCells = true;
    else if (name === "numFmt") {
      const format = attributesOf(tag);
      codes.set(format.get("numFmtId") ?? "", format.get("formatCode") ?? "");
    } else if (name === "xf" && inCells) {
      const id = attributesOf(tag).get("numFmtId") ?? "";
      kinds.push(kindOf(codes.get(id) ?? builtInFormat(id)));
    }
  }
  return kinds;
}

const DAY_SECONDS = 86_400;
/** 31 December 9999, the last day Excel has. */
const LAST_DAY = 2_958_465;
const clock = (seconds: number): string =>
  [seconds / 3600, (seconds / 60) % 60, seconds % 60]
    .map((n) => String(Math.floor(n)).padStart(2, "0"))
    .join(":");

/** A stored number as its format shows it: 46387 as 2026-12-31, 1.5625 in hours as 37:30:00. */
function numberText(stored: string, kind: NumberKind, from1904: boolean): string {
  const n = Number(stored);
  if (!Number.isFinite(n)) return stored;
  // To 15 digits, as Excel does: it stores 8.1 as 8.0999999999999996.
  const shown = (x: number) => String(Number(x.toPrecision(15)));
  if (kind === "percent") return `${shown(n * 100)}%`;
  if (!kind || n < 0 || n > LAST_DAY) return shown(n);
  if (kind === "hours" || n < 1) return clock(Math.round(n * DAY_SECONDS));
  // Day 1 is 1 January 1900 and day 60 a 29 February that never was. Old Macs counted from 1904.
  const seconds = Math.round((from1904 ? n + 1_462 : n < 60 ? n + 1 : n) * DAY_SECONDS);
  const time = seconds % DAY_SECONDS;
  const day = new Date((seconds - time - 25_569 * DAY_SECONDS) * 1000).toISOString().slice(0, 10);
  return time ? `${day} ${clock(time)}` : day;
}

/**
 * A tab's rows, every cell in its own column. `cut` when rows are missing at the end: past `max`
 * characters, where the XML stops, or from a cell on whose text is not there.
 */
function rowsOf(
  xml: string,
  max: number,
  valueOf: (cell: Map<string, string>, stored: string) => string | undefined
): { lines: string[]; cut: boolean } {
  const lines: string[] = [];
  let size = 0;
  let row: string[] = [];
  let column = -1;
  let cell = new Map<string, string>();
  let stored = "";
  for (const { name, tag, text } of tagsOf(xml)) {
    if (name === "row") {
      row = [];
      column = -1;
    } else if (name === "c") {
      cell = attributesOf(tag);
      // "C5" is the third column; without a reference it is the next one. Excel's last is XFD.
      const letters = /^[A-Z]{1,3}/.exec(cell.get("r") ?? "")?.[0];
      column = letters
        ? [...letters].reduce((n, letter) => n * 26 + letter.charCodeAt(0) - 64, 0) - 1
        : column + 1;
      stored = "";
    } else if (name === "/v") {
      stored = text;
    } else if (name === "/t") {
      stored += text;
    } else if (name === "/c") {
      const value = stored ? valueOf(cell, stored) : "";
      if (value === undefined || size > max) return { lines, cut: true };
      if (value) row[column] = value.slice(0, MAX_CELL_CHARS);
      size += value.length;
    } else if (name === "/row") {
      const line = sheetLine(row);
      if (line) lines.push(line);
      size += 2 * row.length;
    } else if (name === "/sheetData") {
      return { lines, cut: false };
    }
  }
  return { lines, cut: true };
}

/** A zip's parts by path, whatever their letter case, unpacked within MAX_UNPACKED_BYTES in all. */
async function partsOf(bytes: Uint8Array) {
  const file = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const HEADER = "PK\x01\x02";
  let parts = 0;
  for (let at = file.indexOf(HEADER); at >= 0; at = file.indexOf(HEADER, at + 4))
    if (++parts > MAX_PARTS) throw new Error(`more than ${MAX_PARTS} parts`);
  const { default: JSZip } = await import("jszip");
  const { files } = await JSZip.loadAsync(file);
  const entries = new Map(
    Object.values(files).map((f) => [f.name.toLowerCase(), f as unknown as ZipEntry])
  );
  let left = MAX_UNPACKED_BYTES;
  return {
    sizeOf: (path: string): number => entries.get(path.toLowerCase())?._data.uncompressedSize ?? 0,
    /** "" for a part that is missing or damaged, the start of one past its `share` of what is left. */
    read: async (path: string, share = 1): Promise<string> => {
      const entry = entries.get(path.toLowerCase());
      if (!entry) return "";
      const { data, size } = await readCapped(entry, left * share);
      left -= size;
      return data ? new TextDecoder().decode(data) : "";
    },
  };
}

type Links = Map<string, { type: string; path: string }>;

/**
 * The tabs of an Excel workbook, each as a Google Sheet's: a formula gives its stored value, a day
 * reads 2026-12-31. Hidden tabs are left out, hidden rows and columns are not. A cut is said where
 * it is made, and a last line says how many tabs could not be read. [] for a file that is damaged,
 * locked or no workbook.
 *
 * What a number looks like on screen is kept for days, hours and percentages only: €2,000.00 comes
 * out as 2000.
 */
export async function workbookTabs(bytes: Uint8Array): Promise<string[]> {
  try {
    const { read, sizeOf } = await partsOf(bytes);
    /** What a part points at, by id. Some files have a workbook2.xml, so a name proves nothing. */
    const linksOf = async (path: string): Promise<Links> => {
      const folder = path.slice(0, path.lastIndexOf("/") + 1);
      const links: Links = new Map();
      const file = `${folder}_rels/${path.slice(folder.length)}.rels`;
      for (const { name, tag } of tagsOf(await read(file, 1 / 10))) {
        if (name !== "Relationship") continue;
        const link = attributesOf(tag);
        const target = link.get("Target") ?? "";
        links.set(link.get("Id") ?? "", {
          type: (link.get("Type") ?? "").split("/").pop() ?? "",
          path: target.startsWith("/") ? target.slice(1) : folder + target,
        });
      }
      return links;
    };
    const first = (links: Links, type: string): string =>
      [...links.values()].find((link) => link.type === type)?.path ?? "";

    const book = first(await linksOf(""), "officeDocument");
    const links = await linksOf(book);
    const kinds = numberKinds(await read(first(links, "styles"), 1 / 4));
    const texts = sharedTexts(await read(first(links, "sharedStrings"), 1 / 2));
    let from1904 = false;
    const tabs: Array<{ title: string; path: string; text: string }> = [];
    for (const { name, tag } of tagsOf(await read(book, 1 / 10))) {
      if (name !== "workbookPr" && name !== "sheet") continue;
      const has = attributesOf(tag);
      if (name === "workbookPr") from1904 = /^(?:1|true)$/.test(has.get("date1904") ?? "");
      const link = links.get(has.get("id") ?? "");
      // A chart can have a tab to itself, without rows.
      if (name !== "sheet" || /hidden/i.test(has.get("state") ?? "")) continue;
      if (link && link.type !== "worksheet") continue;
      tabs.push({
        title: sheetCell(has.get("name")).slice(0, 100),
        path: link?.path ?? "",
        text: "",
      });
    }

    const valueOf = (cell: Map<string, string>, stored: string): string | undefined => {
      const type = cell.get("t") ?? "n";
      if (type === "s") return texts[Number(stored)];
      if (type === "b") return /^(?:1|true)$/.test(stored) ? "TRUE" : "FALSE";
      if (type !== "n") return stored;
      return numberText(stored, kinds[Number(cell.get("s") ?? 0)] ?? null, from1904);
    };
    let chars = MAX_TEXT;
    let missing = Math.max(0, tabs.length - MAX_TABS);
    // Smallest first, as in `fitTabs`: what a small tab leaves of its even share goes to the others.
    const bySize = tabs.slice(0, MAX_TABS).sort((a, b) => sizeOf(a.path) - sizeOf(b.path));
    for (const [done, tab] of bySize.entries()) {
      const share = 1 / (bySize.length - done);
      const { lines, cut } = rowsOf(await read(tab.path, share), chars * share, valueOf);
      tab.text = tabText(tab.title, lines) + (cut && lines.length > 0 ? `\n${TAB_CUT}` : "");
      if (cut && lines.length === 0) missing += 1;
      chars -= tab.text.length;
    }
    const found = tabs.map((tab) => tab.text).filter(Boolean);
    return missing > 0 && found.length > 0
      ? [
          ...found,
          `[tabs left out of this workbook: ${missing}, damaged, too big or past the first ${MAX_TABS}]`,
        ]
      : found;
  } catch (err) {
    logger.warn({ err }, "brain-ingest: a workbook could not be read");
    return [];
  }
}
