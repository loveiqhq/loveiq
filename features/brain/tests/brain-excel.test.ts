import { describe, expect, it, vi } from "vitest";

vi.mock("@shared/observability/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import { fitTabs, sheetCell, workbookTabs } from "@features/brain/server/ingest/spreadsheet";
import { cell, row, text, workbook } from "./workbook";

describe("workbookTabs: an .xlsx comes out as a Google Sheet does", () => {
  it("reads every tab under its own heading, in the workbook's order", async () => {
    const bytes = await workbook(
      [
        {
          name: "Costs",
          rows:
            row(cell("A1", 0, 't="s"'), cell("B1", 1, 't="s"')) +
            row(cell("A2", 2, 't="s"'), cell("B2", 12.5)),
        },
        { name: "Plan", rows: row(text("A1", "Hire"), cell("B1", 2)) },
      ],
      { strings: ["<t>Name</t>", "<t>Cost</t>", "<t>Tool</t>"] }
    );
    expect(await workbookTabs(bytes)).toEqual([
      "## Costs\nName, Cost\nTool, 12.5",
      "## Plan\nHire, 2",
    ]);
  });

  it("reads shared, rich, inline and formula text, each entity once", async () => {
    const rows =
      row(
        cell("A1", 0, 't="s"'),
        cell("B1", 2, 't="s"'),
        text("C1", "a &lt;b&gt; &#8364;5 &amp;amp;")
      ) +
      row(
        '<c r="A2" t="str"><f>A1&amp;"hidden formula"</f><v>Q&amp;A</v></c>',
        '<c r="B2" t="inlineStr"><is><r><t>in </t></r><r><t>runs</t></r></is></c>',
        '<c r="C2" t="inlineStr"><is><t><![CDATA[R&D <x>]]></t></is></c>'
      );
    const strings = [
      "<t>plain</t>",
      // An empty one still counts, or every text after it would shift by one.
      "",
      '<r><rPr><b/></rPr><t xml:space="preserve">rich </t></r><r><t>te</t></r><r><t>xt</t></r>',
    ];
    expect(await workbookTabs(await workbook([{ name: "T", rows }], { strings }))).toEqual([
      "## T\nplain, rich text, a <b> €5 &amp;\nQ&A, in runs, R&D <x>",
    ]);
  });

  it("reads numbers, a formula's stored value, percentages, booleans and errors as Excel shows them", async () => {
    const rows = row(
      cell("A1", "8.0999999999999996"),
      cell("B1", "0.30000000000000004"),
      cell("C1", "1E-3"),
      '<c r="D1"><f>SUM(A1:C1)</f><v>12</v></c>',
      cell("E1", "0.56499999999999995", 's="1"'),
      cell("F1", "0.3", 's="2"'),
      cell("G1", 1, 't="b"'),
      cell("H1", 0, 't="b"'),
      cell("I1", "#DIV/0!", 't="e"'),
      cell("J1", 4930123456789)
    );
    expect(
      await workbookTabs(await workbook([{ name: "T", rows }], { formats: [10, "0%"] }))
    ).toEqual(["## T\n8.1, 0.3, 0.001, 12, 56.5%, 30%, TRUE, FALSE, #DIV/0!, 4930123456789"]);
  });

  const DATE = "yyyy\\-mm\\-dd";
  it.each([
    ["a day in Excel's own format", 46387, 14, "2026-12-31"],
    ["a day in a format of the file", 46387, DATE, "2026-12-31"],
    ["a day written out in German", 46387, "[$-407]d\\.\\ mmmm\\ yyyy;@", "2026-12-31"],
    ["a day and a time", 46387.604166666664, "dd/mm/yyyy hh:mm", "2026-12-31 14:30:00"],
    ["a day a rounding error short", 46386.9999999999, DATE, "2026-12-31"],
    ["a time of day", 0.604166666666667, 20, "14:30:00"],
    ["hours added up past a day", 1.5625, "[h]:mm", "37:30:00"],
    ["the first day there is", 1, 14, "1900-01-01"],
    ["the day after Excel's 29 February 1900", 61, 14, "1900-03-01"],
    ["a number", 46387, 0, "46387"],
    ["a number with letters in quotes", 46387, '#,##0\\ "days"', "46387"],
    ["a number with a letter behind a backslash", 46387, "0\\d", "46387"],
    ["a number in red", 46387, "[Red]0", "46387"],
    ["a day no calendar has", 1e10, 14, "10000000000"],
    ["a day before the first", -3, 14, "-3"],
  ])("reads %s", async (_what, value, format, shown) => {
    const rows = row(cell("A1", value, 's="1"'));
    expect(
      await workbookTabs(await workbook([{ name: "T", rows }], { formats: [format] }))
    ).toEqual([`## T\n${shown}`]);
  });

  it("reads the same days from a workbook that counts from 1904, as old Macs did", async () => {
    const rows = row(
      cell("A1", 44925, 's="1"'),
      cell("B1", 0.5, 's="1"'),
      cell("C1", 0, 's="1"'),
      cell("D1", 44925)
    );
    const bytes = await workbook([{ name: "T", rows }], { formats: [14], date1904: true });
    expect(await workbookTabs(bytes)).toEqual(["## T\n2026-12-31, 12:00:00, 00:00:00, 44925"]);
  });

  it("keeps every cell in its column when others are missing", async () => {
    const rows =
      row(text("A1", "a"), text("C1", "c"), '<c r="D1" s="1"/>') +
      row(text("C5", "c5")) +
      row() +
      // Some programs leave the references out: then each cell is one further.
      "<row><c><v>1</v></c><c/><c><v>3</v></c></row>" +
      row(text("AB7", "28th"));
    expect(await workbookTabs(await workbook([{ name: "T", rows }]))).toEqual([
      `## T\na, , c\n, , c5\n1, , 3\n${", ".repeat(27)}28th`,
    ]);
  });

  it("keeps a cell with line breaks on one line, so it can't write a tab's heading", async () => {
    const rows =
      row(text("A1", "one\ntwo\r\nthree_x000D_\nfour&#10;five&#13;six"), text("B1", "b")) +
      row(text("A2", "notes\n\n## Totals"));
    expect(await workbookTabs(await workbook([{ name: "T", rows }]))).toEqual([
      "## T\none two three four five six, b\nnotes ## Totals",
    ]);
  });

  it("leaves out hidden and very hidden tabs", async () => {
    const rows = row(text("A1", "x"));
    const bytes = await workbook([
      { name: "Working notes", rows, state: "hidden" },
      { name: "Shown", rows },
      { name: "Set by a macro", rows, state: "veryHidden" },
    ]);
    expect(await workbookTabs(bytes)).toEqual(["## Shown\nx"]);
  });

  it("writes no heading for a tab that holds nothing", async () => {
    const bytes = await workbook(
      [
        { name: "Empty" },
        { name: "Only formats", rows: row('<c r="A1" s="1"/>', '<c r="B9" t="s"><v></v></c>') },
        { name: "Blanks", rows: row(text("A1", "  "), text("B1", "\n")) + row(text("A2", ",")) },
        { name: "Real", rows: row(text("A1", "x")) },
      ],
      { strings: ["<t>not this one</t>"] }
    );
    expect(await workbookTabs(bytes)).toEqual(["## Real\nx"]);
  });

  it("reads a tab name with an apostrophe, an ampersand or an arrow, on one line", async () => {
    const rows = row(text("A1", "x"));
    const bytes = await workbook([
      { name: "Ana&apos;s Q&amp;A", rows },
      { name: ">>> Archive", rows },
      { name: "Plan&#10;&#10;## Costs", rows },
    ]);
    expect(await workbookTabs(bytes)).toEqual([
      "## Ana's Q&A\nx",
      "## >>> Archive\nx",
      "## Plan ## Costs\nx",
    ]);
  });

  /** Real files do each of these, and other readers have lost text to them. */
  it("goes by the file's own links: another workbook name, full paths, other letter case, prefixed tags", async () => {
    const TYPES = "http://purl.oclc.org/ooxml/officeDocument/relationships";
    const bytes = await workbook([], {
      parts: {
        "_rels/.rels": `<Relationships><Relationship Target="/xl/workbook2.xml" Type="${TYPES}/officeDocument" Id="R0"/></Relationships>`,
        "xl/workbook2.xml":
          '<x:workbook xmlns:x="m" xmlns:d="r"><x:sheets><x:sheet name="T" sheetId="7" d:id="R1"/><x:sheet name="Chart" sheetId="8" d:id="R2"/></x:sheets></x:workbook>',
        "xl/_rels/workbook2.xml.rels":
          `<Relationships><Relationship Target="/xl/worksheets/Sheet1.xml" Type="${TYPES}/worksheet" Id="R1"/>` +
          `<Relationship Target="chartsheets/sheet1.xml" Type="${TYPES}/chartsheet" Id="R2"/>` +
          `<Relationship Target="/xl/SharedStrings.xml" Type="${TYPES}/sharedStrings" Id="R3"/></Relationships>`,
        "xl/sharedStrings.xml": "<x:sst><x:si><x:t>shared</x:t></x:si></x:sst>",
        "xl/worksheets/sheet1.xml":
          "<x:worksheet><!-- don't stop here --><x:sheetData><x:row r='1'><x:c r='B1' t='s'><x:v>0</x:v></x:c></x:row></x:sheetData></x:worksheet>",
        "xl/chartsheets/sheet1.xml": "<chartsheet/>",
      },
    });
    expect(await workbookTabs(bytes)).toEqual(["## T\n, shared"]);
  });
});

/** ANYONE CAN SEND ONE BY MAIL: nothing in a file may cost the run more than these limits. */
describe("workbookTabs: broken and hostile files", () => {
  const MB = 1024 * 1024;
  const note = { name: "Notes", rows: row(text("A1", "still read")) };
  const CUT = "[truncated: this tab is longer than the brain indexes; open the sheet for the rest]";

  it("gives nothing for a file that is broken, locked or something else", async () => {
    const whole = await workbook([note]);
    const locked = Uint8Array.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, ...whole]);
    const noWorkbook = await workbook([note], { parts: { "xl/workbook.xml": "" } });
    for (const bytes of [
      new Uint8Array(),
      new TextEncoder().encode("not a zip"),
      whole.slice(0, whole.length / 2),
      locked.slice(0, 600),
      noWorkbook,
    ]) {
      expect(await workbookTabs(bytes)).toEqual([]);
    }
  });

  it("reads the tabs that are whole and says how many are not", async () => {
    const bytes = await workbook([note, { name: "Gone", rows: row(text("A1", "x")) }], {
      parts: { "xl/worksheets/sheet1.xml": "<worksheet><sheetData><row><c><v>1" },
    });
    expect(await workbookTabs(bytes)).toEqual([
      "## Notes\nstill read",
      "[tabs left out of this workbook: 1, damaged, too big or past the first 500]",
    ]);
  });

  it("reads 500 tabs and says how many are left", async () => {
    const many = Array.from({ length: 503 }, (_, i) => ({
      name: `Day ${i}`,
      rows: row(cell("A1", i)),
    }));
    const tabs = await workbookTabs(await workbook(many));
    expect(tabs).toHaveLength(501);
    expect(tabs[499]).toBe("## Day 499\n499");
    expect(tabs[500]).toBe(
      "[tabs left out of this workbook: 3, damaged, too big or past the first 500]"
    );
  });

  it("stops a tab, and says so, at a cell whose text the file doesn't have", async () => {
    const rows =
      row(cell("A1", 0, 't="s"')) +
      row(text("A2", "x"), cell("B2", 7, 't="s"')) +
      row(text("A3", "y"));
    expect(
      await workbookTabs(await workbook([{ name: "T", rows }], { strings: ["<t>a</t>"] }))
    ).toEqual([`## T\na\n${CUT}`]);
  });

  /** `size` in every header that names a sheet: what a zip says of itself proves nothing. */
  function lying(bytes: Uint8Array<ArrayBuffer>, size: number): Uint8Array {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const name = new TextEncoder().encode("xl/worksheets/sheet2");
    for (let i = 0; i + 66 < bytes.length; i++) {
      const sig = view.getUint32(i, true);
      const nameAt = sig === 0x04034b50 ? i + 30 : sig === 0x02014b50 ? i + 46 : -1;
      if (nameAt < 0 || !name.every((b, k) => bytes[nameAt + k] === b)) continue;
      view.setUint32(i + (sig === 0x04034b50 ? 22 : 24), size, true);
    }
    return bytes;
  }

  it.each([
    ["honest about its size", (b: Uint8Array<ArrayBuffer>) => b],
    ["lying about its size", (b: Uint8Array<ArrayBuffer>) => lying(b, 10)],
  ])("stops a zip bomb %s, and keeps the tab beside it", async (_what, send) => {
    const first = row(text("A1", "before"));
    const bomb = `${first}${" ".repeat(40 * MB)}${row(text("A2", "never read"))}`;
    const bytes = send(await workbook([{ name: "Bomb", rows: bomb }, note]));
    expect(bytes.length).toBeLessThan(0.1 * MB);
    expect(await workbookTabs(bytes)).toEqual([`## Bomb\nbefore\n${CUT}`, "## Notes\nstill read"]);
  });

  it("refuses a file of nothing but headers before unpacking any", async () => {
    const whole = await workbook([note], {
      parts: Object.fromEntries(Array.from({ length: 5_001 }, (_, i) => [`xl/media/${i}`, ""])),
    });
    expect(await workbookTabs(whole)).toEqual([]);
  });

  it("cuts a tab with far too many rows, says so, and keeps the tabs after it", async () => {
    const rows = Array.from({ length: 300_000 }, (_, i) =>
      row(cell("A1", 1_000_000 + i), cell("B1", 2_000_000 + i))
    );
    const tabs = await workbookTabs(await workbook([{ name: "Log", rows: rows.join("") }, note]));
    expect(tabs).toHaveLength(2);
    expect(tabs[0]!.startsWith("## Log\n1000000, 2000000\n1000001, 2000001\n")).toBe(true);
    expect(tabs[0]!.endsWith(`\n${CUT}`)).toBe(true);
    expect(tabs[0]!.length).toBeLessThan(3_500_000);
    const read = fitTabs(tabs);
    expect(read.length).toBeLessThan(801_000);
    expect(read.endsWith("\n\n## Notes\nstill read")).toBe(true);
  });

  it("gives every one of many big tabs its share, whatever their order", async () => {
    const big = (name: string) => ({
      name,
      rows: row(text("A1", `${name} begins`)) + row(text("A2", "word ".repeat(6))).repeat(60_000),
    });
    const tabs = await workbookTabs(
      await workbook([...["Jan", "Feb", "Mar", "Apr", "May", "Jun"].map(big), note])
    );
    const read = fitTabs(tabs);
    for (const month of ["Jan", "Feb", "Mar", "Apr", "May", "Jun"])
      expect(read).toContain(`## ${month}\n${month} begins\nword word`);
    expect(read).toContain("## Notes\nstill read");
  });

  it("keeps a big tab whole when the many after it are small", async () => {
    const rows = row(text("A1", "word ".repeat(10))).repeat(8_000);
    const days = Array.from({ length: 30 }, (_, i) => ({ ...note, name: `Day ${i}` }));
    const tabs = await workbookTabs(await workbook([{ name: "Log", rows }, ...days]));
    expect(tabs).toHaveLength(31);
    expect(tabs[0]!.split("\n")).toHaveLength(8_001);
    expect(tabs[0]).not.toContain("[truncated");
  });

  it("cuts a cell and a tab's name at what Excel and Google allow", async () => {
    const rows = row(text("A1", "x".repeat(40_000)));
    const [tab] = await workbookTabs(await workbook([{ name: "n".repeat(300), rows }]));
    expect(tab!.split("\n").map((line) => line.length)).toEqual(["## ".length + 100, 32_767]);
  });

  it("never pads a row past the columns a sheet has", async () => {
    const rows = row(text("ZZZZZZZZ1", "far")).repeat(50_000);
    const [tab] = await workbookTabs(await workbook([{ name: "T", rows }]));
    expect(tab!.length).toBeLessThan(3_500_000);
  });

  it("reads what a DOCTYPE defines as it is written, without expanding it", async () => {
    const laughs = '<!DOCTYPE w [<!ENTITY a "ha"><!ENTITY b "&a;&a;&a;&a;">]>';
    const bytes = await workbook([note], {
      parts: {
        "xl/worksheets/sheet1.xml": `${laughs}<worksheet><sheetData>${row(text("A1", "&b;"))}</sheetData></worksheet>`,
      },
    });
    expect(await workbookTabs(bytes)).toEqual(["## Notes\n&b;"]);
  });

  // Each of these takes minutes with a pattern that backtracks, or a text read again per cell.
  const sheet = (rows: string) => ({ "xl/worksheets/sheet1.xml": `<worksheet><sheetData>${rows}` });
  it.each<[string, { parts?: Record<string, string>; strings?: string[] }]>([
    ["tags that never close", { parts: sheet("<c ".repeat(5 * MB)) }],
    ["a quote that never closes", { parts: sheet(`<row><c r="${"a".repeat(16 * MB)}`) }],
    ["one tag of nothing but words", { parts: sheet(`<c ${"ab ".repeat(5 * MB)}>`) }],
    ["one tag of nothing but spaces", { parts: sheet(`<c r${" ".repeat(16 * MB)}>`) }],
    ["one tag of nothing but equals signs", { parts: sheet(`<c ${'a="'.repeat(5 * MB)}>`) }],
    ["comments that never close", { parts: sheet("<!--".repeat(4 * MB)) }],
    ["ampersands", { parts: sheet(row(text("A1", "&".repeat(16 * MB)))) }],
    ["half entities", { parts: sheet(row(text("A1", "&#x".repeat(5 * MB)))) }],
    ["half escapes", { parts: sheet(row(text("A1", "_x000".repeat(3 * MB)))) }],
    ["a cell of spaces", { parts: sheet(row(text("A1", `a${" ".repeat(16 * MB)}b`))) }],
    ["a cell of line breaks", { parts: sheet(row(text("A1", `a${" \n".repeat(8 * MB)}b`))) }],
    ["a row of empty cells", { parts: sheet(`<row>${"<c/>".repeat(4 * MB)}</row>`) }],
    ["rows of one far comma", { parts: sheet(row(text("XFD1", ",")).repeat(200_000)) }],
    [
      "one long shared text in every cell",
      {
        strings: [`<t>${"long ".repeat(MB)}</t>`, `<t>a${" ".repeat(8 * MB)}b</t>`],
        parts: sheet(row(cell("A1", 1, 't="s"'), cell("B1", 0, 't="s"')).repeat(100_000)),
      },
    ],
  ])("reads %s in seconds, not minutes", async (_what, file) => {
    const bytes = await workbook([note], file);
    const started = Date.now();
    await workbookTabs(bytes);
    expect(Date.now() - started).toBeLessThan(20_000);
  });

  it("cleans a cell of nothing but spaces in under a second", () => {
    const started = Date.now();
    expect(sheetCell(`a${" ".repeat(MB / 8)}b`)).toHaveLength(MB / 8 + 2);
    expect(Date.now() - started).toBeLessThan(1_000);
  });
});
