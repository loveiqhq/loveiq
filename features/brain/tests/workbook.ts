import JSZip from "jszip";

/** One tab of a test workbook. `name` is XML, so "&amp;amp;" is one character. */
export interface Tab {
  name: string;
  /** What its `<sheetData>` holds. */
  rows?: string;
  state?: "hidden" | "veryHidden";
}

export const row = (...cells: string[]): string => `<row>${cells.join("")}</row>`;
/** A cell with a stored value: a number, or what `attrs` says it is (`t="s"`, a style). */
export const cell = (ref: string, value: string | number, attrs = ""): string =>
  `<c r="${ref}" ${attrs}><v>${value}</v></c>`;
/** A cell with its text inside it, as most programs other than Excel write one. */
export const text = (ref: string, value: string): string =>
  `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${value}</t></is></c>`;

const TYPES = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const link = (id: string, type: string, target: string): string =>
  `<Relationship Id="${id}" Type="${TYPES}/${type}" Target="${target}"/>`;

/** An .xlsx, packed here so that no binary file sits in the repository. */
export async function workbook(
  tabs: Tab[],
  more: {
    /** What each `<si>` of the shared strings holds; "" is an empty one. */
    strings?: string[];
    /** Number formats of cell styles 1, 2, 3…: one of Excel's own by its id, or a code. */
    formats?: Array<number | string>;
    date1904?: boolean;
    /** Parts to add, or to replace. */
    parts?: Record<string, string>;
  } = {}
): Promise<Uint8Array<ArrayBuffer>> {
  const { strings = [], formats = [], date1904 = false, parts = {} } = more;
  const zip = new JSZip();
  const part = (path: string, xml: string) =>
    zip.file(path, `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n${xml}`);
  part(
    "_rels/.rels",
    `<Relationships>${link("rId1", "officeDocument", "xl/workbook.xml")}</Relationships>`
  );
  part(
    "xl/workbook.xml",
    `<workbook xmlns:r="${TYPES}"><workbookPr${date1904 ? ' date1904="1"' : ""}/><sheets>` +
      tabs
        .map(
          ({ name, state }, i) =>
            `<sheet name="${name}" sheetId="${i + 1}"${state ? ` state="${state}"` : ""} r:id="rId${i + 1}"/>`
        )
        .join("") +
      "</sheets></workbook>"
  );
  // The files count down while the tabs count up, so only the relationships say which is which.
  const file = (i: number) => `worksheets/sheet${tabs.length - i}.xml`;
  part(
    "xl/_rels/workbook.xml.rels",
    "<Relationships>" +
      tabs.map((_, i) => link(`rId${i + 1}`, "worksheet", file(i))).join("") +
      link("rId901", "styles", "styles.xml") +
      link("rId902", "sharedStrings", "sharedStrings.xml") +
      "</Relationships>"
  );
  part(
    "xl/sharedStrings.xml",
    `<sst>${strings.map((s) => (s ? `<si>${s}</si>` : "<si/>")).join("")}</sst>`
  );
  // Two named styles that are dates come first: only the list of cell styles counts.
  part(
    "xl/styles.xml",
    "<styleSheet><numFmts>" +
      formats
        .map((f, i) =>
          typeof f === "string"
            ? `<numFmt numFmtId="${164 + i}" formatCode="${f.replaceAll('"', "&quot;")}"/>`
            : ""
        )
        .join("") +
      '</numFmts><cellStyleXfs><xf numFmtId="14"/><xf numFmtId="14"/></cellStyleXfs>' +
      '<cellXfs><xf numFmtId="0"/>' +
      formats.map((f, i) => `<xf numFmtId="${typeof f === "string" ? 164 + i : f}"/>`).join("") +
      "</cellXfs></styleSheet>"
  );
  tabs.forEach(({ rows = "" }, i) =>
    part(`xl/${file(i)}`, `<worksheet><sheetData>${rows}</sheetData></worksheet>`)
  );
  for (const [path, xml] of Object.entries(parts)) part(path, xml);
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
}
