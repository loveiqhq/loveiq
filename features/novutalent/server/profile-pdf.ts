/**
 * The "Profile brief" PDF attached to the team's brief email (phase 2 of the novutalent.com/start
 * brief form, 18 Dec 2026), drawn with pdf-lib after Mark's ProfileBriefPDF.dc.html: page 1 the
 * role and its requirements, page 2 the team and the working style, page 3 the hiring on the
 * client's side, the process, the price and the client's confirmation. An answer taller than the
 * room left goes on at the top of the next page, under its question again marked "(continued)",
 * and every page counts "Page n of N". The team checks it, then sends it to the client, so it
 * holds the client's answers and never the AI flags.
 *
 * Standard PDF fonts only (Helvetica for Manrope, Times Italic for Lora's italic), so nothing is
 * embedded or fetched. They encode Windows-1252 only: any other character is spelt with its base
 * letter ("č" as "c", "đ" as "dj") or drawn as "?".
 */
import {
  PDFDocument,
  StandardFonts,
  rgb,
  setCharacterSpacing,
  type PDFFont,
  type PDFPage,
  type RGB,
} from "pdf-lib";

type Answer = { s: string; q: string; a: string };
export type ProfileBrief = { company: string; answers: Answer[] };

const [PW, PH] = [595.28, 841.89]; // A4
const X0 = 45; // 60px of the 794px design page
const W = PW - 2 * X0;
const TOP = PH - 42;
const BOTTOM = 36 + 20; // the footer's band
const GAP = 10.5;
/** Where a page's content starts, under its header. */
const START = TOP - 13.5 - 7.5 - GAP;
/** The longest word drawn whole; a longer one (a pasted blob, not a word) is cut. */
const MAX_WORD = 200;

const hex = (h: string) =>
  rgb(...([1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) as [number, number, number]));
const INK = hex("#0a0a0b");
const GREY = hex("#6e6e76");
const NAVY = hex("#14245c");
const RULE = hex("#e6e6e8");
const TICK = hex("#d4d4d8");
const WHITE = rgb(1, 1, 1);

/** Steps 01 to 06 of ProfileBriefPDF's "Process and timeline", as Mark wrote them. */
const PROCESS: Array<[string, string, string]> = [
  ["01", "Today", "You confirm this brief and the price."],
  [
    "02",
    "Days 1–5",
    "We source from our own network and channels. Your first interviewed profile by day 5.",
  ],
  ["03", "Days 5–10", "Our interview and the psychometric test for every candidate."],
  [
    "04",
    "Day 10",
    "Your shortlist of 3 to 5 people, interviewed and tested, within 10 working days.",
  ],
  ["05", "Then", "Your interviews and your own skills test."],
  ["06", "Hire", "Contract, onboarding and AI onboarding by our tech team."],
];
const INCLUDED = [
  "Contract, payments and support by us",
  "A named backup for sickness and holidays",
  "Weekly status, monthly report",
  "Billed monthly, cancellable monthly",
];
/** A full-time hire's terms instead, as the homepage's direct hire card has them (Mark, 21 Dec 2026). */
const DIRECT_HIRE = [
  "You employ the specialist directly",
  "A recruiting fee agreed before the search starts",
  "Paid in instalments while they stay with you",
];
/** The form's working-style levers and the words at each end of their scale (step 5). */
const LEVERS: Array<[string, string, string]> = [
  ["Interpersonal style", "Focused, works quietly", "Outgoing, energised by people"],
  ["Influence style", "Seeks consensus", "Challenges and pushes back"],
  ["Work structure", "Flexible, improvises", "Plans ahead, follows through"],
  ["Change orientation", "Sticks to proven ways", "Tries new ideas and tools"],
  ["Emotional resilience", "Suits a steady, calm pace", "Stays calm under pressure"],
  ["Need for autonomy", "Follows clear instructions", "Defines their own scope"],
  ["AI fluency", "Uses the tools they are given", "Automates and builds with AI every day"],
];

/** Letters the standard fonts lack: their usual spelling in plain Latin. */
const SPELLED: Record<string, string> = {
  đ: "dj",
  Đ: "Dj",
  ł: "l",
  Ł: "L",
  ı: "i",
  "−": "-",
  "→": "->",
};

type Fonts = { reg: PDFFont; bold: PDFFont; ital: PDFFont };
type Word = { t: string; f: PDFFont; c: RGB; w: number };
type Style = { f: PDFFont; size: number; lead: number; c?: RGB; track?: number };

/** The answer to one question of the form, "" when there is none. */
const answerOf = (b: ProfileBrief) => (q: string) =>
  b.answers.find((x) => x.q === q)?.a.trim() ?? "";
const joinAnd = (list: string[]) =>
  list.length < 2 ? (list[0] ?? "") : `${list.slice(0, -1).join(", ")} and ${list.at(-1)}`;
/** "Full-stack developer" reads "full-stack developer" mid-sentence; "SDR" and "AI engineer" don't change. */
const midSentence = (s: string) => (/^[A-Z][a-z]/.test(s) ? s[0]!.toLowerCase() + s.slice(1) : s);
const dot = (...parts: Array<string | false | undefined>) => parts.filter(Boolean).join(" · ");

/** The PDF's file name: Profile-brief-Acme-GmbH.pdf. */
export function profileBriefName(company: string): string {
  const slug = company
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .replace(/[^A-Za-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return `Profile-brief-${slug || "client"}.pdf`;
}

export async function profileBriefPdf(b: ProfileBrief): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(`Profile brief · ${b.company}`);
  pdf.setProducer("novutalent");
  const fonts: Fonts = {
    reg: await pdf.embedFont(StandardFonts.Helvetica),
    bold: await pdf.embedFont(StandardFonts.HelveticaBold),
    ital: await pdf.embedFont(StandardFonts.TimesRomanItalic),
  };
  const known = new Set(fonts.reg.getCharacterSet());
  const clean = (s: string) =>
    Array.from(s.normalize("NFC"), (c) => {
      if (known.has(c.codePointAt(0)!)) return c;
      if (SPELLED[c]) return SPELLED[c];
      const base = c.normalize("NFD").replace(/\p{M}+/gu, "");
      return base && Array.from(base).every((x) => known.has(x.codePointAt(0)!)) ? base : "?";
    }).join("");

  const a = answerOf(b);
  const LBL: Style = { f: fonts.bold, size: 7.1, lead: 10.5, c: GREY, track: 0.71 };
  const VAL: Style = { f: fonts.reg, size: 9.4, lead: 13.5, c: INK };
  const SM: Style = { f: fonts.reg, size: 7.5, lead: 10.5, c: GREY };

  // ---- the answers, worded as the design words them ----
  // Each choice once, so "Other" turns into its answer once: 571 "Other"s copied a 4,000-character
  // answer 571 times and held the server for seconds.
  const roles = [...new Set(a("Roles").split(", "))]
    .map((r) => (r === "Other" ? a("Other role") : r))
    .filter(Boolean);
  const yearsTo = a("Years of experience, to") || a("to");
  const yearsFrom = a("Years of experience, from");
  const years =
    yearsFrom && yearsTo
      ? `${yearsFrom.replace(/ years?$/, "")} to ${yearsTo}`
      : yearsFrom
        ? `${yearsFrom} or more`
        : yearsTo
          ? `Up to ${yearsTo}`
          : "";
  const title = (() => {
    const t =
      [a("Seniority"), joinAnd(roles.map(midSentence))].filter(Boolean).join(" ") || "A new role";
    return t[0]!.toUpperCase() + t.slice(1);
  })();
  const start = /^\d{4}-\d{2}-\d{2}$/.test(a("Ideal start date"))
    ? new Date(`${a("Ideal start date")}T12:00:00Z`).toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
        timeZone: "UTC",
      })
    : a("Ideal start date");
  const mode = a("Where they work");
  const place = a("Your location");
  /** A remote role's shared hours need the client's place: the form asks for no time zone. */
  const location = dot(
    mode,
    mode !== "Remote" && place,
    a("Working hours overlap"),
    mode === "Remote" && place && `Team in ${place}`
  );
  const approved = { Yes: "approved", Pending: "approval pending", "Not yet": "not yet approved" }[
    a("Budget approved")
  ];
  const budget = a("Rough monthly budget per person");
  const way = a("Way of working")
    .replace("through us", "through novutalent")
    .replace("We run the work for you", "novutalent runs the work for you");
  /** A full-time hire pays a one-off recruiting fee, not a monthly booking (Mark, 21 Dec 2026). */
  const hire = a("Way of working") === "Full-time hire";
  const languages = [1, 2]
    .map((i) => {
      const lang = a(`Language ${i}`);
      if (!lang || lang === "None") return "";
      const must = a(`Must or nice ${i}`).toLowerCase();
      return [lang, a(`Level ${i}`).replace(/\s*\(.*\)$/, ""), must && `(${must})`]
        .filter(Boolean)
        .join(" ");
    })
    .filter(Boolean)
    .join(" · ");
  const fields = [...new Set(a("Fields of study").split(", "))]
    .map((f) => (f === "Other" ? a("Other field of study") : f))
    .filter(Boolean)
    .join(", ");
  const replacement =
    a("New role or replacement") === "Replacement" && a("Why did the last person leave?")
      ? `Replacement: ${a("Why did the last person leave?")}`
      : a("New role or replacement");
  const price = !budget
    ? "Budget to agree"
    : /^Over /.test(budget)
      ? `${budget} a month`
      : `Up to ${/€[\d.,]+(?!.*€)/.exec(budget)?.[0] ?? budget} a month`;

  // ---- layout: words wrapped into lines, a cursor down the page ----
  const pages: PDFPage[] = [];
  let page!: PDFPage;
  let y = 0;

  const width = (t: string, s: Style | { f: PDFFont; size: number; track?: number }) =>
    s.f.widthOfTextAtSize(t, s.size) + (s.track ?? 0) * t.length;

  /** How many of `t`'s characters fit in `max` (at least one), adding their widths once. */
  function fits(t: string, s: Style, max: number) {
    let used = 0;
    for (let i = 0; i < t.length; i++) {
      used += width(t[i]!, s);
      if (used > max) return Math.max(1, i);
    }
    return t.length;
  }

  /** Lines of words no wider than `max`, a word too long for a line split across lines. */
  function wrap(runs: Array<[string, PDFFont, RGB?]>, s: Style, max: number): Word[][] {
    const lines: Word[][] = [];
    let line: Word[] = [];
    let used = 0;
    const space = width(" ", s);
    const push = (w: Word) => {
      if (line.length && used + space + w.w > max) {
        lines.push(line);
        line = [];
        used = 0;
      }
      used += (line.length ? space : 0) + w.w;
      line.push(w);
    };
    for (const [text, f, c] of runs) {
      const st = { ...s, f };
      text.split(/\r?\n/).forEach((para, i) => {
        if (i > 0 && line.length) {
          lines.push(line);
          line = [];
          used = 0;
        }
        for (const raw of para.split(/\s+/).filter(Boolean)) {
          // A word longer than any real one (a pasted blob) is cut, so no answer costs more
          // than its length to draw; a long one is split where it reaches the edge, in one walk.
          let t = clean(raw.length > MAX_WORD ? raw.slice(0, MAX_WORD) + "…" : raw);
          while (width(t, st) > max) {
            const n = fits(t, st, max);
            push({ t: t.slice(0, n), f, c: c ?? s.c ?? INK, w: width(t.slice(0, n), st) });
            t = t.slice(n);
          }
          push({ t, f, c: c ?? s.c ?? INK, w: width(t, st) });
        }
      });
    }
    if (line.length) lines.push(line);
    return lines.length ? lines : [[]];
  }

  function drawLines(
    lines: Word[][],
    s: Style,
    x: number,
    top: number,
    align: "left" | "right" = "left"
  ) {
    const space = width(" ", s);
    lines.forEach((line, i) => {
      const base = top - i * s.lead - (s.lead - s.size) / 2 - 0.78 * s.size;
      const total = line.reduce((n, w) => n + w.w, 0) + space * Math.max(0, line.length - 1);
      let cx = align === "right" ? x - total : x;
      if (s.track) page.pushOperators(setCharacterSpacing(s.track));
      // Words in one font go out as one string, so every viewer spaces them with its own metrics.
      for (let j = 0; j < line.length;) {
        let k = j + 1;
        while (k < line.length && line[k]!.f === line[j]!.f && line[k]!.c === line[j]!.c) k++;
        const run = line.slice(j, k);
        page.drawText(run.map((w) => w.t).join(" "), {
          x: cx,
          y: base,
          size: s.size,
          font: run[0]!.f,
          color: run[0]!.c,
        });
        cx += run.reduce((n, w) => n + w.w, 0) + space * run.length;
        j = k;
      }
      if (s.track) page.pushOperators(setCharacterSpacing(0));
    });
    return lines.length * s.lead;
  }

  /** One line of `t`, cut with "…" when it is wider than `max`. */
  function fit(t: string, s: Style, max: number) {
    const out = clean(t);
    return width(out, s) <= max ? out : out.slice(0, fits(out, s, max - width("…", s))) + "…";
  }

  const text = (
    t: string,
    s: Style,
    x: number,
    top: number,
    max: number,
    align?: "left" | "right"
  ) => drawLines(wrap([[t, s.f, s.c]], s, max), s, x, top, align);
  const rule = (x: number, yy: number, w: number, c = RULE, t = 0.75) =>
    page.drawLine({ start: { x, y: yy }, end: { x: x + w, y: yy }, thickness: t, color: c });

  function header(right: string) {
    const wm = { size: 13.5, lead: 13.5 };
    const novu = width("novu", { f: fonts.ital, size: wm.size });
    drawLines([[{ t: "novu", f: fonts.ital, c: INK, w: novu }]], { ...wm, f: fonts.ital }, X0, TOP);
    drawLines(
      [[{ t: "talent", f: fonts.bold, c: INK, w: 0 }]],
      { ...wm, f: fonts.bold },
      X0 + novu,
      TOP
    );
    text(fit(right, SM, W - 120), SM, X0 + W, TOP - 2, W - 120, "right");
    rule(X0, TOP - wm.lead - 7.5, W, INK);
    y = START;
  }
  const headRight = () =>
    pages.length === 1 ? `Profile brief · ${b.company}` : `Profile brief · ${b.company} · ${title}`;
  function newPage() {
    page = pdf.addPage([PW, PH]);
    pages.push(page);
    header(headRight());
  }
  /** Room for a block of height h, on a new page when this one is full (`more` opens it). */
  const room = (h: number, more?: () => void) => {
    if (y - h < BOTTOM) {
      newPage();
      more?.();
    }
  };

  /**
   * Lines drawn down from the cursor; those past the page's foot go on at the top of the next
   * pages, each opened with `more` (the question again). The height drawn on the last page.
   */
  function flow(lines: Word[][], s: Style, x: number, more?: () => void) {
    let rest = lines;
    while (y - rest.length * s.lead < BOTTOM) {
      const n = Math.max(0, Math.floor((y - BOTTOM) / s.lead));
      drawLines(rest.slice(0, n), s, x, y);
      rest = rest.slice(n);
      newPage();
      more?.();
    }
    return drawLines(rest, s, x, y);
  }

  function h2(t: string) {
    room(1.5 + 7.5 + 16.5 + 40);
    rule(X0, y, W, INK, 1.5);
    y -= 7.5;
    y -= text(t, { f: fonts.bold, size: 12.75, lead: 16.5, c: INK }, X0, y, W) + GAP;
  }

  type Cell = { l: Word[][]; v: Word[][] };
  /** A row's height: its tallest cell's label and value, padded. */
  const tall = (row: Cell[]) =>
    6 + Math.max(...row.map((c) => c.l.length * LBL.lead + 1.5 + c.v.length * VAL.lead)) + 6;

  /**
   * Label-and-value cells in rows of `cols` columns, each row kept on one page when it fits on one.
   * A taller row starts here and goes on over the next pages, each cell's label repeated there,
   * marked as continued. A `box` (the grey summary) is inset and padded, its grey drawn first on
   * each page, under its cells: so where every row goes is worked out before anything is drawn.
   */
  function cells(
    list: Array<[string, string]>,
    cols: number,
    x = X0,
    w = W,
    border = true,
    box = false
  ) {
    const [inset, pad] = box ? [13.5, 10.5] : [0, 0];
    const cw = (w - 2 * inset - 21 * (cols - 1)) / cols;
    const lbl = (t: string) => wrap([[t.toUpperCase(), LBL.f, LBL.c]], LBL, cw);
    const rows: Array<Array<Cell & { more: Word[][] }>> = [];
    for (let i = 0; i < list.length; i += cols) {
      rows.push(
        list.slice(i, i + cols).map(([l, v]) => ({
          l: lbl(l),
          more: lbl(`${l} (continued)`),
          v: wrap([[v || "–", VAL.f, VAL.c]], VAL, cw),
        }))
      );
    }
    const foot = BOTTOM + pad;
    if (box) {
      const h = pad + rows.reduce((n, r) => n + tall(r), 0) + pad;
      if (h <= START - BOTTOM) room(h);
    }

    const parts: Array<{ row: Cell[]; top: number; h: number; brk: boolean; end: boolean }> = [];
    let top = y - pad;
    for (const row of rows) {
      const h = tall(row);
      let rest = row;
      // A row that fits on a page starts on the next one when this one is full; a taller one
      // starts here when three lines of each cell fit.
      let brk =
        top - h < foot &&
        (h <= START - pad - foot ||
          top - tall(row.map((c) => ({ ...c, v: c.v.slice(0, 3) }))) < foot);
      for (;;) {
        if (brk) top = START - pad;
        if (top - tall(rest) >= foot) {
          parts.push({ row: rest, top, h: tall(rest), brk, end: true });
          top -= tall(rest);
          break;
        }
        // The lines of each cell that fit here; the rest goes on under its label, marked as continued.
        const cut = rest.map((c) => {
          const n = Math.max(0, Math.floor((top - foot - 15 - c.l.length * LBL.lead) / VAL.lead));
          return [
            { ...c, v: c.v.slice(0, n) },
            { ...c, l: c.v.length > n ? c.more : [], v: c.v.slice(n) },
          ] as const;
        });
        const here = cut.map(([c]) => c);
        parts.push({ row: here, top, h: tall(here), brk, end: false });
        rest = cut.map(([, c]) => c);
        brk = true;
      }
    }

    let boxTop = y;
    let boxH = 0;
    parts.forEach((p, i) => {
      if (p.brk) {
        newPage();
        boxTop = y;
      }
      if (box && (i === 0 || p.brk)) {
        const end = parts.findIndex((q, k) => k > i && q.brk);
        boxH = pad + parts.slice(i, end < 0 ? undefined : end).reduce((n, q) => n + q.h, 0) + pad;
        page.drawRectangle({ x, y: boxTop - boxH, width: w, height: boxH, color: hex("#f5f5f6") });
      }
      p.row.forEach((c, j) => {
        const cx = x + inset + j * (cw + 21);
        drawLines(c.l, LBL, cx, p.top - 6);
        drawLines(c.v, VAL, cx, p.top - 6 - c.l.length * LBL.lead - 1.5);
        if (border && p.end) rule(cx, p.top - p.h, cw);
      });
    });
    const last = parts.at(-1)!;
    y = (box ? boxTop - boxH : last.top - last.h) - GAP;
  }

  function label(t: string) {
    room(LBL.lead + VAL.lead * 2);
    y -= drawLines(wrap([[t.toUpperCase(), LBL.f, LBL.c]], LBL, W), LBL, X0, y) + 3;
  }

  // ---- page 1: the role and its requirements ----
  newPage();
  {
    const s: Style = { f: fonts.bold, size: 25.5, lead: 28.5, c: INK };
    const words = title.split(" ");
    const last = words.pop()!;
    const lines = wrap(
      [
        [words.join(" "), fonts.bold],
        [`${last}.`, fonts.ital],
      ],
      s,
      W
    );
    y -= flow(lines, s, X0) + GAP;
  }
  // The grey summary box: four columns.
  cells(
    [
      ["Roles", roles.join(", ")],
      ["Seniority", dot(a("Seniority"), years)],
      ["Number of hires", a("Number of hires")],
      ["Ideal start", start],
      ["Location", location],
      ["Hours", a("Hours")],
      ["Way of working", way],
      ["Budget", dot(budget && `${budget} a month`, approved)],
    ],
    4,
    X0,
    W,
    true,
    true
  );
  h2("The role");
  cells(
    [
      ["What they will work on", a("What will they work on?")],
      ["Success in a year", a("What would make this hire a success in a year?")],
      ["New role or replacement", replacement],
      ["Path to a bigger role", a("Path to a bigger role")],
      [
        "Why a great candidate would want this job",
        a("Why would a great candidate want this job?"),
      ],
      ["Anything else", a("Anything else?")],
    ],
    2
  );
  h2("Requirements");
  const musts = [1, 2, 3, 4, 5].map((i) => a(`Must-have ${i}`)).filter(Boolean);
  const mustsGoOn = () => label("Must-haves (continued)");
  label("Must-haves");
  if (!musts.length) y -= text("–", VAL, X0, y, W);
  musts.forEach((m, i) => {
    const lines = wrap([[m, VAL.f, VAL.c]], VAL, W - 13.5);
    // Kept on one page when it fits on one; a longer one starts here, three lines at least.
    room((lines.length * VAL.lead <= START - BOTTOM ? lines.length : 3) * VAL.lead, mustsGoOn);
    text(`${i + 1}.`, VAL, X0, y, 13.5);
    y -= flow(lines, VAL, X0 + 13.5, mustsGoOn) + 2.25;
  });
  y -= GAP;
  label("Tools and programming languages");
  {
    const s: Style = { f: fonts.bold, size: 8.25, lead: 12, c: WHITE };
    // A tag a tool; a tool too long for one line goes on in the next tag.
    const tags = a("Tools and programming languages")
      .split(", ")
      .flatMap((t) => wrap([[t, s.f, WHITE]], s, W - 12).map((l) => l.map((w) => w.t).join(" ")))
      .filter(Boolean);
    let x = X0;
    if (!tags.length) y -= text("–", VAL, X0, y, W);
    else room(16.5);
    for (const tag of tags) {
      const tw = width(tag, s) + 12;
      if (x > X0 && x + tw > X0 + W) {
        x = X0;
        y -= 16.5 + 4.5;
        room(16.5, () => label("Tools and programming languages (continued)"));
      }
      page.drawRectangle({ x, y: y - 16.5, width: tw, height: 16.5, color: NAVY });
      drawLines([[{ t: tag, f: s.f, c: WHITE, w: tw - 12 }]], s, x + 6, y - 2.25);
      x += tw + 4.5;
    }
    if (tags.length) y -= 16.5;
    y -= GAP;
  }
  cells(
    [
      ["Experience", years],
      ["Spoken languages", languages],
      ["Degree", dot(a("Degree"), a("Level of degree"), fields)],
      ["Example profiles", a("People you would hire on the spot")],
    ],
    2
  );

  // ---- page 2: the team and the working style ----
  newPage();
  h2("Team");
  const size = a("Team size");
  cells(
    [
      ["Reports to", a("Reports to")],
      ["Team size", size && `${size} people`],
      ["Works most with", a("Works most with")],
      [
        "How the team communicates",
        a("How the team talks").replace(/^A mix$/, "A mix of async and calls"),
      ],
    ],
    2
  );
  cells(
    [
      [
        "Who has not worked out before",
        a("What kind of person has not worked out in your team before?"),
      ],
      ["Best hire, and why", a("Who was your best hire, and what made them good?")],
    ],
    2,
    X0,
    W,
    false
  );
  h2("Working style");
  for (const [name, left, right] of LEVERS) {
    const v = a(name).match(/^(\d) of 5$/)?.[1];
    const h = 16.5 + 13.5 + 3 + SM.lead + 16.5;
    room(h);
    const top = y - 16.5;
    const nameW = 112.5;
    const valW = 30;
    const tx = X0 + nameW + 13.5;
    const tw = W - nameW - valW - 27;
    text(name, { f: fonts.bold, size: 9.75, lead: 13.5 }, X0, top, nameW);
    const mid = top - 6.75;
    page.drawLine({
      start: { x: tx, y: mid },
      end: { x: tx + tw, y: mid },
      thickness: 1.5,
      color: RULE,
    });
    for (let k = 0; k <= 5; k++) {
      page.drawLine({
        start: { x: tx + (tw * k) / 5, y: mid - 3 },
        end: { x: tx + (tw * k) / 5, y: mid + 3 },
        thickness: 0.75,
        color: TICK,
      });
    }
    if (v) page.drawCircle({ x: tx + (tw * Number(v)) / 5, y: mid, size: 4.5, color: NAVY });
    text(left, SM, tx, top - 13.5 - 3, tw / 2 - 6);
    text(right, SM, tx + tw, top - 13.5 - 3, tw / 2 - 6, "right");
    const shown = v ? `${v} / 5` : a(name) === "Any" ? "Any" : "–";
    text(
      shown,
      v ? { f: fonts.bold, size: 9.75, lead: 13.5, c: NAVY } : { ...SM, lead: 13.5 },
      X0 + W,
      top,
      valW,
      "right"
    );
    rule(X0, y - h, W);
    y -= h;
  }

  // ---- page 3: hiring on the client's side, process, price, confirmation ----
  newPage();
  h2("Hiring on your side");
  cells(
    [
      ["Who confirms the hire", a("Who confirms the hire?")],
      ["Interview steps", a("Interview steps on your side")],
      ["Who joins the interviews", a("Who joins the interviews?")],
      ["Your skills test", a("Own assessment")],
    ],
    2
  );
  h2("Process and timeline");
  for (const [n, when, what] of PROCESS) {
    const lines = wrap([[what, VAL.f, VAL.c]], VAL, W - 19.5 - 67.5 - 15);
    const h = 5.25 + lines.length * VAL.lead + 5.25;
    room(h);
    text(n, { f: fonts.ital, size: 11.25, lead: 13.5, c: NAVY }, X0, y - 5.25, 19.5);
    text(when, { f: fonts.bold, size: 9, lead: 13.5 }, X0 + 27, y - 5.25, 67.5);
    drawLines(lines, VAL, X0 + 102, y - 5.25);
    rule(X0, y - h, W);
    y -= h;
  }
  y -= GAP;
  h2("Price");
  {
    const offer = hire
      ? {
          kind: "DIRECT HIRE",
          amount: "2.5 monthly salaries",
          note: "A one-off recruiting fee, paid in 2 instalments. Net, plus VAT.",
          list: DIRECT_HIRE,
        }
      : {
          kind: "MONTHLY BOOKING",
          amount: price,
          note: "All in: we only put forward people whose rate plus our service fee fits within this budget. Net, plus VAT.\nFinal monthly fee is set when you pick the person.",
          list: INCLUDED,
        };
    const half = (W - 15) / 2;
    const big: Style = { f: fonts.bold, size: 18, lead: 21, c: INK };
    const priceLines = wrap([[offer.amount, big.f, INK]], big, half - 24);
    if (priceLines.length > 3) {
      // Only a budget the form doesn't offer runs this long; the summary box shows all of it.
      const t = fit(
        priceLines
          .splice(2)
          .flat()
          .map((w) => w.t)
          .join(" "),
        big,
        half - 24
      );
      priceLines.push([{ t, f: big.f, c: INK, w: width(t, big) }]);
    }
    const note = wrap([[offer.note, SM.f, SM.c]], SM, half - 24);
    const boxH =
      10.5 + LBL.lead + 3 + priceLines.length * big.lead + 3 + note.length * SM.lead + 10.5;
    const listH = offer.list.length * (VAL.lead + 2.25);
    room(Math.max(boxH, listH));
    page.drawRectangle({ x: X0, y: y - boxH, width: half, height: boxH, color: hex("#eef1f8") });
    let by = y - 10.5;
    by -= drawLines(wrap([[offer.kind, LBL.f, NAVY]], LBL, half - 24), LBL, X0 + 12, by) + 3;
    by -= drawLines(priceLines, big, X0 + 12, by) + 3;
    drawLines(note, SM, X0 + 12, by);
    let ly = y;
    for (const item of offer.list) {
      text("•", VAL, X0 + half + 15, ly, 12);
      ly -= text(item, VAL, X0 + half + 27, ly, half - 12) + 2.25;
    }
    y -= Math.max(boxH, listH) + GAP;
  }
  h2("Your confirmation");
  room(VAL.lead * 2 + 13.5 + 30);
  y -= text(
    `I confirm this profile brief and the ${hire ? "recruiting fee" : "maximum budget"} above. novutalent can start the search.`,
    VAL,
    X0,
    y,
    W
  );
  y -= 13.5 + 24;
  ["Name and role", "Date", "Signature"].forEach((t, i) => {
    const cw = (W - 30) / 3;
    const cx = X0 + i * (cw + 15);
    rule(cx, y, cw, INK);
    text(t, SM, cx, y - 4.5, cw);
  });

  // ---- footers, once the page count is known ----
  pages.forEach((p, i) => {
    page = p;
    rule(X0, 36 + 14, W);
    text("novutalent · an Applied Psychometrics company · Confidential", SM, X0, 36 + 10, W - 80);
    text(`Page ${i + 1} of ${pages.length}`, SM, X0 + W, 36 + 10, 80, "right");
  });
  return pdf.save();
}
