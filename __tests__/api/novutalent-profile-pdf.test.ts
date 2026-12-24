/**
 * The profile brief PDF (features/novutalent/server/profile-pdf.ts) keeps every answer on its
 * pages: an answer taller than a page goes on at the top of the next one, under its question again
 * marked "(continued)", and no text is drawn past the margins. Until 19 Dec 2026 a long answer ran
 * off the bottom of the page. Each test reads the PDF back with pdf.js, the way a viewer draws it.
 * Since 21 Dec 2026 a full-time hire's Price section shows the direct hire fee (Mark's decision),
 * and every other way of working keeps the monthly booking.
 */
import { describe, expect, it } from "vitest";
import { getDocumentProxy } from "unpdf";
import { profileBriefPdf, type ProfileBrief } from "@features/novutalent/server/profile-pdf";

// A4 and the margins the PDF keeps: 45 pt at each side, and under 56 pt only the footer.
const [PW, PH] = [595.28, 841.89];
const SIDE = 45;
const FOOT = 56;
const FOOTER = /^(novutalent · an Applied Psychometrics company · Confidential|Page \d+ of \d+)$/;

type Text = { page: number; s: string; x: number; y: number; w: number; h: number };

/** Every piece of text the PDF shows, with its page and where it is drawn. */
async function read(b: ProfileBrief) {
  const doc = await getDocumentProxy(await profileBriefPdf(b));
  const texts: Text[] = [];
  for (let page = 1; page <= doc.numPages; page++) {
    const { items } = await (await doc.getPage(page)).getTextContent();
    for (const i of items) {
      if (!("str" in i) || !i.str.trim()) continue;
      const [x, y] = (i.transform as number[]).slice(4);
      texts.push({ page, s: i.str.trim(), x: x!, y: y!, w: i.width, h: i.height });
    }
  }
  return { pages: doc.numPages, texts };
}

/** Text past a side or the top, or under the foot when it isn't the footer. */
const outside = (texts: Text[]) =>
  texts.filter(
    (t) =>
      t.x < SIDE - 0.5 ||
      t.x + t.w > PW - SIDE + 0.5 ||
      t.y > PH - SIDE ||
      (t.y < FOOT && !FOOTER.test(t.s))
  );

/** The numbered words of `answer` ("k3w0 k3w1 …") that the PDF doesn't show. */
function lost(texts: Text[], answer: string) {
  const shown = new Set(texts.flatMap((t) => t.s.toLowerCase().split(/[^a-z0-9]+/)));
  return (answer.match(/k\d+w\d+/g) ?? []).filter((w) => !shown.has(w));
}

/** Texts drawn over each other on one page. */
function overlaps({ pages, texts }: { pages: number; texts: Text[] }) {
  const found: string[] = [];
  for (let page = 1; page <= pages; page++) {
    const on = texts.filter((t) => t.page === page);
    on.forEach((a, k) => {
      for (const b of on.slice(k + 1)) {
        const across = a.x < b.x + b.w - 0.5 && b.x < a.x + a.w - 0.5;
        const down =
          a.y - 0.2 * a.h < b.y + 0.8 * b.h - 0.5 && b.y - 0.2 * b.h < a.y + 0.8 * a.h - 0.5;
        if (across && down) found.push(`page ${page}: "${a.s}" over "${b.s}"`);
      }
    });
  }
  return found;
}

/** At most `max` characters of numbered words, "k3w0 k3w1 …", so each one can be looked for. */
function words(key: string, max = 4000, sep = " ") {
  let out = "";
  for (let i = 0; ; i++) {
    const next = out ? `${out}${sep}${key}w${i}` : `${key}w${i}`;
    if (next.length > max) return out;
    out = next;
  }
}

const A = (q: string, a: string) => ({ s: "Step", q, a });

describe("profileBriefPdf keeps every answer on the page", () => {
  it("keeps a short brief to its three pages, nothing continued", async () => {
    const read3 = await read({
      company: "Acme GmbH",
      answers: [
        A("Roles", "Full-stack developer, Other"),
        A("Other role", "Data analyst"),
        A("Seniority", "Senior"),
        A("Ideal start date", "2027-02-01"),
        A("Where they work", "Hybrid"),
        A("Your location", "Berlin, Germany"),
        A("What will they work on?", "Our billing service and the new onboarding flow."),
        A("Must-have 1", "Ships production React"),
        A("Tools and programming languages", "TypeScript, React, Node.js"),
        A("Rough monthly budget per person", "€4,000 to €5,500"),
        A("Budget approved", "Yes"),
        A("Interpersonal style", "3 of 5"),
      ],
    });
    expect(read3.pages).toBe(3);
    expect(outside(read3.texts)).toEqual([]);
    expect(overlaps(read3)).toEqual([]);
    expect(read3.texts.filter((t) => t.s.includes("(CONTINUED)"))).toEqual([]);
  });

  it("goes on with a 4,000-character answer on the next page, under its question again", async () => {
    const long = words("k1");
    const brief = await read({
      company: "Acme GmbH",
      answers: [
        A("What will they work on?", long),
        A("What would make this hire a success in a year?", "Ships the billing work."),
      ],
    });
    expect(outside(brief.texts)).toEqual([]);
    expect(lost(brief.texts, long)).toEqual([]);
    expect(overlaps(brief)).toEqual([]);
    const label = brief.texts.find((t) => t.s === "WHAT THEY WILL WORK ON");
    const more = brief.texts.find((t) => t.s === "WHAT THEY WILL WORK ON (CONTINUED)");
    expect(more?.page).toBe(label!.page + 1);
    expect(more?.x).toBeCloseTo(label!.x);
    expect(brief.texts.find((t) => t.s === "Ships the billing work.")?.page).toBe(label!.page);
    expect(brief.texts.filter((t) => FOOTER.test(t.s) && t.s.startsWith("Page"))).toHaveLength(
      brief.pages
    );
  });

  it("keeps every answer whole and inside the margins when all of them run to 4,000 characters", async () => {
    const questions = [
      "Other role",
      "Seniority",
      "Years of experience, from",
      "Years of experience, to",
      "Ideal start date",
      "Where they work",
      "Your location",
      "Working hours overlap",
      "Rough monthly budget per person",
      "Way of working",
      "Number of hires",
      "Hours",
      "What will they work on?",
      "What would make this hire a success in a year?",
      "Why did the last person leave?",
      "Path to a bigger role",
      "Why would a great candidate want this job?",
      "Must-have 1",
      "Must-have 2",
      "Must-have 3",
      "Must-have 4",
      "Must-have 5",
      "Language 1",
      "Level 1",
      "Must or nice 1",
      "Language 2",
      "Level 2",
      "Must or nice 2",
      "Degree",
      "Level of degree",
      "Other field of study",
      "People you would hire on the spot",
      "Team size",
      "Works most with",
      "How the team talks",
      "What kind of person has not worked out in your team before?",
      "Who was your best hire, and what made them good?",
      "Who confirms the hire?",
      "Interview steps on your side",
    ];
    const answers = [
      ...questions.map((q, i) => A(q, words(`k${i}`))),
      // Line breaks: every word of these on a line of its own.
      A("Anything else?", words("k90", 4000, "\n")),
      A("Own assessment", words("k91", 4000, "\n\n")),
      // Many tools, then one too long for a tag.
      A("Tools and programming languages", `${words("k92", 1000, ", ")}, ${words("k93", 2900)}`),
      A("Roles", `${words("k94", 3990)}, Other`),
      A("Fields of study", `${words("k95", 3990)}, Other`),
      // Letters the PDF's fonts lack, spelt or drawn as "?" as before.
      A("Reports to", `Đorđe Čolić Ж 東京 🙂 ${words("k96", 3970)}`),
      // One word longer than any real one: cut to 200 characters, as before.
      A("Who joins the interviews?", "Z".repeat(250)),
      A("New role or replacement", "Replacement"),
      A("Budget approved", "Pending"),
      A("Interpersonal style", "4 of 5"),
    ];
    const started = performance.now();
    const brief = await read({ company: "Acme GmbH", answers });
    const ms = performance.now() - started;

    expect(outside(brief.texts)).toEqual([]);
    expect(answers.flatMap((x) => lost(brief.texts, x.a))).toEqual([]);
    expect(overlaps(brief)).toEqual([]);
    for (const shown of [
      "WHAT THEY WILL WORK ON (CONTINUED)",
      "MUST-HAVES (CONTINUED)",
      "TOOLS AND PROGRAMMING LANGUAGES (CONTINUED)",
      "ROLES (CONTINUED)",
      "SPOKEN LANGUAGES (CONTINUED)",
    ]) {
      expect(
        brief.texts.some((t) => t.s === shown),
        shown
      ).toBe(true);
    }
    expect(brief.texts.some((t) => t.s.startsWith("Djordje Colic ? ?? ?"))).toBe(true);
    const z = brief.texts.filter((t) => /^Z+…?$/.test(t.s)).map((t) => t.s);
    expect(z.join("")).toBe(`${"Z".repeat(200)}…`);
    for (let page = 1; page <= brief.pages; page++) {
      expect(brief.texts.some((t) => t.s === `Page ${page} of ${brief.pages}`)).toBe(true);
    }
    expect(ms).toBeLessThan(5_000);
  });
});

describe("profileBriefPdf names the client's place for a remote role", () => {
  it("next to the shared hours, which say no time zone", async () => {
    const { texts } = await read({
      company: "Acme GmbH",
      answers: [
        A("Where they work", "Remote"),
        A("Your location", "Berlin, Germany"),
        A("Working hours overlap", "6+ shared hours a day"),
      ],
    });
    expect(texts.map((t) => t.s).join(" ")).toContain(
      "Remote · 6+ shared hours a day · Team in Berlin, Germany"
    );
  });
});

describe("profileBriefPdf prices a full-time hire as a direct hire", () => {
  /** All of a brief's text, in the order it is drawn, for one way of working. */
  async function shown(way?: string) {
    const brief = await read({
      company: "Acme GmbH",
      answers: [
        A("Rough monthly budget per person", "€4,000 to €5,500"),
        A("Budget approved", "Yes"),
        ...(way ? [A("Way of working", way)] : []),
      ],
    });
    return { ...brief, text: brief.texts.map((t) => t.s).join(" ") };
  }

  it("shows a full-time hire 2.5 monthly salaries, what that includes and the fee to confirm", async () => {
    const hire = await shown("Full-time hire");
    for (const copy of [
      "DIRECT HIRE 2.5 monthly salaries A one-off recruiting fee, paid in 2 instalments. Net, plus VAT.",
      "• You employ the specialist directly • A recruiting fee agreed before the search starts • Paid in instalments while they stay with you",
      "I confirm this profile brief and the recruiting fee above. novutalent can start the search.",
    ]) {
      expect(hire.text).toContain(copy);
    }
    for (const gone of [
      "MONTHLY BOOKING",
      "Up to",
      "All in",
      "Billed monthly",
      "maximum budget",
      "fall away",
    ]) {
      expect(hire.text).not.toContain(gone);
    }
    expect(outside(hire.texts)).toEqual([]);
    expect(overlaps(hire)).toEqual([]);
  });

  it.each(["Freelance, through us", "We run the work for you", "Not sure yet", undefined])(
    "keeps the monthly booking for %s",
    async (way) => {
      const { text } = await shown(way);
      for (const copy of [
        "MONTHLY BOOKING Up to €5,500 a month All in: we only put forward people whose rate plus our service fee fits within this budget. Net, plus VAT. Final monthly fee is set when you pick the person.",
        "• Contract, payments and support by us • A named backup for sickness and holidays • Weekly status, monthly report • Billed monthly, cancellable monthly",
        "I confirm this profile brief and the maximum budget above. novutalent can start the search.",
      ]) {
        expect(text).toContain(copy);
      }
      for (const gone of ["DIRECT HIRE", "monthly salaries", "recruiting fee"]) {
        expect(text).not.toContain(gone);
      }
    }
  );
});
