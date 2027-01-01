import { readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  READING_LINKS,
  bodyConfidenceEmail,
  fantasyEmail,
  noveltyPlayEmail,
  pedalsEmail,
  readingEmail,
  stateOfDesireEmail,
  welcomeEmail,
  type Common,
} from "../emails/series";
import { CTA_GRADIENT, pill } from "../emails/kit";
import { MAIN_LINK, newsletterLink } from "../logic/links";
import { LIBRARY, PAPERS } from "@features/guides/content/body-confidence-lists";
import {
  LIBRARY as NOVELTY_LIBRARY,
  PRACTICES as NOVELTY_PRACTICES,
  TOP3 as NOVELTY_TOP3,
} from "@features/guides/content/novelty-play-lists";

/**
 * The six emails of Mark's "Newsletter Issues" page (emails/series.ts), built as run.ts builds
 * them: the reader's name and archetype, the report's links tagged for the email, the footer's
 * signed links.
 */

const SITE = "https://www.loveiq.org";
const PREFS = `${SITE}/api/email-preferences/open?t=tok.abc&from=topics`;
const UNSUB = `${SITE}/api/email-preferences/open?t=tok.abc`;
const REASON = "You get this email because you asked for LoveIQ hints and insights in the test.";
/** Kept by the name cleaning (no digit, @ or _), so it reaches the HTML: it must arrive escaped. */
const HOSTILE = "<img/src=x/onerror=alert(document.cookie)>";

const report = (stage: string, chapter?: string) =>
  newsletterLink(
    `${SITE}/report/rpt_1?from=email${chapter ? `&chapter=${chapter}` : ""}`,
    stage,
    MAIN_LINK
  );
const tagged = (url: string, stage: string, content: string) => newsletterLink(url, stage, content);

const LINKS = {
  2: report("nl_loveiq_2", "typical_sexual_fantasy_amp_practice_tendencies"),
  3: report("nl_loveiq_3", "typical_arousal_accelerators_turn_ons_of_the_core_archetype"),
  4: tagged(`${SITE}/guides/body-confidence`, "nl_loveiq_4", MAIN_LINK),
  5: report("nl_loveiq_5", "typical_beliefs"),
  6: tagged(`${SITE}/state-of-desire`, "nl_loveiq_6", MAIN_LINK),
  7: tagged(`${SITE}/guides/novelty-and-play`, "nl_loveiq_7", MAIN_LINK),
} as const;

/** When the reader took the test (their opt-in), their zone, and the send's time. */
const TESTED = {
  testedAt: "2026-11-03T10:00:00.000Z",
  timeZone: "Europe/Berlin",
  nowMs: Date.parse("2026-12-10T09:00:00.000Z"),
};

interface Reader {
  firstName: string | null;
  archetype: string | null;
  priceNote?: string | null;
}

/** Every email for one reader, with the link its main button carries (none for the welcome). */
function series({ firstName, archetype, priceNote = null }: Reader) {
  const c: Common = { siteUrl: SITE, firstName, prefsUrl: PREFS, unsubscribeUrl: UNSUB };
  return {
    1: { email: welcomeEmail(c), main: null },
    2: { email: fantasyEmail({ ...c, archetype, chapterUrl: LINKS[2] }), main: LINKS[2] },
    3: {
      email: pedalsEmail({
        ...c,
        archetype,
        chapterUrl: LINKS[3],
        priceNote,
        bookUrl: tagged(READING_LINKS.comeAsYouAre, "nl_loveiq_3", "book_come_as_you_are"),
      }),
      main: LINKS[3],
    },
    4: {
      email: bodyConfidenceEmail({ ...c, guideUrl: LINKS[4], ...TESTED }),
      main: LINKS[4],
    },
    5: {
      email: readingEmail({
        ...c,
        archetype,
        chaptersUrl: LINKS[5],
        reportUrl: report("nl_loveiq_5"),
        links: {
          matingInCaptivity: tagged(READING_LINKS.matingInCaptivity, "nl_loveiq_5", "book_mating"),
          tellMeWhatYouWant: tagged(READING_LINKS.tellMeWhatYouWant, "nl_loveiq_5", "book_tell"),
          podcastSpotify: tagged(READING_LINKS.podcastSpotify, "nl_loveiq_5", "podcast_spotify"),
          podcastApple: tagged(READING_LINKS.podcastApple, "nl_loveiq_5", "podcast_apple"),
        },
      }),
      main: LINKS[5],
    },
    6: { email: stateOfDesireEmail({ ...c, reportUrl: LINKS[6] }), main: LINKS[6] },
    7: {
      email: noveltyPlayEmail({ ...c, guideUrl: LINKS[7], ...TESTED }),
      main: LINKS[7],
    },
  } as const;
}

const named = series({
  firstName: "Alex",
  archetype: "Spiritual Lover",
  priceNote: "14-day money-back guarantee",
});
const anonymous = series({ firstName: null, archetype: null });

const every = (s: ReturnType<typeof series>) =>
  Object.entries(s).map(([step, v]) => [`email ${step}`, v.email, v.main] as const);
const both = () => [...every(named), ...every(anonymous)];

const attr = (s: string) => s.replace(/&/g, "&amp;");
const hrefs = (html: string) =>
  [...html.matchAll(/href="([^"]*)"/g)].map((m) => m[1]!.replace(/&amp;/g, "&"));

/** The 14 archetypes' names, from their breakdown images ("sensual-connector.svg"). */
function archetypeNames(): string[] {
  return readdirSync(join(process.cwd(), "public/images/archetypes/breakdown"))
    .filter((f) => f.endsWith(".svg") && !/^(cta-|methodology|pill-)/.test(f))
    .map((f) =>
      f
        .replace(/\.svg$/, "")
        .split("-")
        .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
        .join(" ")
    );
}

describe("the newsletter's emails", () => {
  it("each has the subject on Mark's board", () => {
    expect(Object.values(named).map((v) => v.email.subject)).toEqual([
      "Welcome to LoveIQ. The science of better sex, in your inbox.",
      "What over 2,000 people told us about what turns them on",
      "Why desire disappears, even when you love your partner",
      "You said you want more body confidence. So we built you a guide.",
      "The best books on desire",
      "Women and men want mostly the same in sex. Except 3 things.",
      "You said you want more excitement. So we made you a guide.",
    ]);
  });

  it.each(both())("%s: no placeholder from the board is left", (_name, email) => {
    for (const part of [email.subject, email.html, email.text]) {
      // [Name], [Alex], [Archetype], [URL]… (Outlook's own <!--[if mso]> is lower case).
      expect(part).not.toMatch(/\[[A-Z][^\]]{0,40}\]/);
      expect(part).not.toMatch(/\b(undefined|null|NaN)\b/);
    }
  });

  it.each(both())("%s: an HTML part Gmail shows whole, and a plain-text part", (_name, email) => {
    expect(email.html.startsWith("<!DOCTYPE html>")).toBe(true);
    // Gmail clips an email over 102 KB and hides the rest behind "View entire message".
    expect(Buffer.byteLength(email.html)).toBeLessThan(100_000);
    expect(email.text.length).toBeGreaterThan(200);
    expect(email.text).not.toMatch(/<[a-z/]/i);
  });

  it("greets by the first name, or says Hi there", () => {
    expect(named[1].email.html).toContain("Welcome, Alex.");
    expect(named[1].email.text.startsWith("Welcome, Alex.\n")).toBe(true);
    expect(anonymous[1].email.html).toContain(">Welcome.</h1>");
    expect(anonymous[1].email.text.startsWith("Welcome.\n")).toBe(true);
    for (const step of [2, 3, 4, 5, 6, 7] as const) {
      for (const part of [named[step].email.html, named[step].email.text]) {
        expect(part).toContain("Hi Alex,");
        expect(part).not.toContain("Hi there,");
      }
      for (const part of [anonymous[step].email.html, anonymous[step].email.text]) {
        expect(part).toContain("Hi there,");
      }
    }
    const blank = series({ firstName: "   ", archetype: null });
    expect(blank[1].email.text.startsWith("Welcome.\n")).toBe(true);
    expect(blank[2].email.text).toContain("Hi there,");
  });

  it("cleans the first name as the other emails do", () => {
    const cases = [
      ["alex", "Alex"],
      ["ALEX SMITH", "Alex"],
      ["j", null],
      ["user_123", null],
      ["alex@example.com", null],
    ] as const;
    for (const [typed, shown] of cases) {
      const s = series({ firstName: typed, archetype: null });
      expect(s[1].email.text.startsWith(shown ? `Welcome, ${shown}.\n` : "Welcome.\n"), typed).toBe(
        true
      );
      expect(s[2].email.text, typed).toContain(shown ? `Hi ${shown},` : "Hi there,");
    }
  });

  it("names the reader's archetype in its chapters, or says 'your archetype'", () => {
    const owner = '– of the <span style="color:#c2410c;">Spiritual Lover</span>';
    expect(named[2].email.html).toContain(owner);
    expect(named[3].email.html).toContain(owner);
    expect(named[5].email.html).toContain(
      '– written for the <span style="color:#c2410c;">Spiritual Lover</span>'
    );
    expect(named[5].email.text).toContain("FOUR CHAPTERS, WRITTEN FOR THE SPIRITUAL LOVER");
    expect(anonymous[2].email.html).toContain("– for your archetype</h2>");
    expect(anonymous[3].email.html).toContain("– for your archetype</h2>");
    expect(anonymous[5].email.html).toContain("– written for your archetype</h2>");
    expect(anonymous[5].email.text).toContain("FOUR CHAPTERS, WRITTEN FOR YOUR ARCHETYPE");
  });

  it("names no archetype at all when the reader may not see theirs yet (the €1.99 step sells it)", () => {
    const names = archetypeNames();
    expect(names).toHaveLength(14);
    for (const [label, email] of every(anonymous)) {
      for (const n of names) {
        for (const part of [email.subject, email.html, email.text]) {
          expect(part, `${label}: ${n}`).not.toContain(n);
        }
      }
    }
  });

  it.each(both())("%s: the footer's two links and why the reader gets it", (_name, email) => {
    expect(email.html).toContain(`<a href="${attr(PREFS)}"`);
    expect(email.html).toContain(">Choose your topics</a>");
    expect(email.html).toContain(`<a href="${attr(UNSUB)}"`);
    expect(email.html).toContain(">Unsubscribe from these emails</a>");
    expect(email.html).toContain(REASON);
    expect(email.text).toContain(`Choose your topics: ${PREFS}`);
    expect(email.text).toContain(`Unsubscribe: ${UNSUB}`);
    expect(email.text).toContain(REASON);
    expect(email.text).toContain("Applied Psychometrics UG");
  });

  it.each(both())("%s: every link is a full web address or an email address", (_name, email) => {
    const links = hrefs(email.html);
    expect(links.length).toBeGreaterThan(2);
    for (const href of links)
      expect(href).toMatch(/^(https?:\/\/[a-z0-9.-]+\.[a-z]{2,}\/|mailto:)/);
    for (const src of email.html.matchAll(/<img [^>]*src="([^"]*)"/g)) {
      expect(src[1]).toMatch(/^https:\/\/www\.loveiq\.org\/images\//);
    }
  });

  it.each(both())("%s: every image has its alt text", (_name, email) => {
    const images = email.html.match(/<img\b[^>]*>/g) ?? [];
    expect(images.length).toBeGreaterThan(0);
    for (const tag of images) expect(tag).toMatch(/\salt="[^"]*"/);
  });

  it.each(every(named).filter(([, , main]) => main))(
    "%s: the main button, its Outlook twin, the paste-this-link line and the plain text carry the main link",
    (_name, email, main) => {
      const href = attr(main!);
      expect(email.html).toContain(`<a class="btn" href="${href}"`);
      expect(email.html).toContain(
        `<v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" xmlns:w="urn:schemas-microsoft-com:office:word" href="${href}"`
      );
      expect(email.html).toContain(`Or paste this link into your browser: <a href="${href}"`);
      expect(email.text).toContain(main!);
    }
  );

  it("email 3 states the price line it is given, and none without one", () => {
    const line = "With your €10 credit · 14-day money-back guarantee";
    const withLine = series({ firstName: "Alex", archetype: null, priceNote: line })[3].email;
    expect(withLine.html).toContain(`>${line}</p>`);
    expect(withLine.text).toContain(`\n${line}\n`);
    for (const part of [anonymous[3].email.html, anonymous[3].email.text]) {
      expect(part).not.toContain("money-back");
      expect(part).not.toContain("credit");
    }
  });

  // Mark, 8 Dec 2026: email 4 goes once, apart, so email 5 follows email 3. The line is the one
  // Mark wrote for the old email 4's P.S., which pointed at email 5.
  it("email 3's P.S. points at email 5, the next in the series", () => {
    for (const part of [named[3].email.html, named[3].email.text]) {
      expect(part).toContain("Next Tuesday: what to read next about desire.");
      expect(part).not.toContain("45% of women");
    }
  });

  it("escapes what a reader typed as their first name", () => {
    const hostile = series({ firstName: HOSTILE, archetype: null });
    for (const [label, email] of every(hostile)) {
      expect(email.html, label).not.toContain("<img/src");
      expect(email.html, label).toContain("&lt;img/src=x/onerror=alert(document.cookie)&gt;");
    }
  });
});

describe("Mark's feedback of 7 Dec 2026 (#all-loveiq)", () => {
  it.each(both())(
    "%s: loads Lora and Manrope from the site's own font files, out of Outlook's sight",
    (_name, email) => {
      const block = email.html.match(
        /<!--\[if !mso\]><!-->\n<style>([\s\S]*?)<\/style>\n<!--<!\[endif\]-->/
      );
      expect(block).not.toBeNull();
      const faces = [
        ...block![1]!.matchAll(
          /font-family: "(\w+)";[^}]*url\("https:\/\/www\.loveiq\.org\/fonts\/([^"]+)"\)/g
        ),
      ];
      expect(new Set(faces.map((f) => f[1]))).toEqual(new Set(["Lora", "Manrope"]));
      const served = readdirSync(join(process.cwd(), "public/fonts"));
      for (const [, , file] of faces) expect(served).toContain(file);
    }
  );

  it("email 1 breaks the line after “behind LoveIQ.”", () => {
    const { email } = named[1];
    expect(email.html).toContain("one of the people behind LoveIQ.<br>You took the LoveIQ test");
    expect(email.text).toContain("one of the people behind LoveIQ.\nYou took the LoveIQ test");
  });

  it("email 6 draws each number in a circle of its own, which the text beside it can't stretch", () => {
    const { email } = named[6];
    for (const n of ["1", "2", "3"])
      expect(email.html).toMatch(
        new RegExp(
          `<td width="36" style="width:36px; vertical-align:top;"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td style="width:32px; height:32px;[^"]*">${n}</td></tr></table></td>`
        )
      );
  });
});

/** What a reader sees of an email's HTML. */
const text = (html: string) =>
  html
    .replace(/<!--[\s\S]*?-->/g, "")
    // Line ends (breaks and closed blocks) read as spaces; inline tags (b, span, sup) as nothing.
    .replace(/<(br|\/(p|div|td|h[1-6]|li|a))\b[^>]*>/gi, " ")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&rarr;/g, "→")
    .replace(/&middot;/g, "·")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");

/**
 * Email 4 as Mark's board "NL-Email4-Promo" draws it (canvas "Body Confidence Guide", 7 Dec
 * 2026), with his review of the same day held: Mira in her new words, and the guide's own price,
 * guarantee and refund.
 */
describe("email 4, the guide's promotional email", () => {
  const four = named[4].email;

  it("says the board's words, at the guide's price", () => {
    const html = text(four.html);
    for (const line of [
      "With just 2 minutes a day to more body confidence in sex.",
      "Your guide to more body confidence in sex",
      "Hi Alex, On 3 November you took the LoveIQ test and told us you’d like to feel more confident in your own body. Thank you for the trust and honesty. We took it seriously, and wrote a guide for exactly this.",
      "The good news: The underlying problem is a habit of where you point your attention, and attention can be trained. The guide will show you how.",
      "Nearly 1 in 2 women want to feel more confident in their bodies. The most-wanted change of all.1)",
      "Why it works",
      "Sex researchers call it spectatoring: watching yourself from the outside during sex instead of feeling it.",
      "reported more desire and arousal in just a few weeks.2)",
      "What you get",
      "The theory Why low body confidence happens, distilled from 100+ scientific papers.",
      "7 practices Short, step-by-step exercises to do alone or with a partner, from 2 minutes a day.",
      "Mira Your body confidence trained AI companion.",
      "“This guide turns the strongest research on attention and body image into steps people can actually follow.”",
      "Dr. Dijana Galijašević · Business Ethics & Social Science · HHL & ESADE",
      "New guide",
      "The Body Confidence Guide",
      "Get my guide→",
      "14-day money-back guarantee",
      "€3.99, paid once",
      "With kindness, Your LoveIQ team",
      "1) LoveIQ State of Desire 2026 · 2,369 adults who finished our test (to 14 Oct 2026) · multiple choice",
      "2) Brotto & Basson (2014), Behaviour Research and Therapy",
    ]) {
      expect(html, line).toContain(line);
    }
  });

  it("names the library's size as the guide holds it: its top 3 books, and the rest", () => {
    const rest = Object.values(LIBRARY).flat().length + PAPERS.length - 3;
    expect(text(four.html)).toContain(
      `Further reading Our top 3 books, plus ${rest} more resources.`
    );
    expect(four.text).toContain(`Our top 3 books, plus ${rest} more resources.`);
  });

  it("promises what the guide's paywall promises, and no test-taker price", () => {
    for (const part of [four.html, four.text]) {
      expect(part).not.toMatch(/Test-taker|until \[|\[€|receipt/);
      expect(part).not.toMatch(/permanently/);
    }
    expect(four.text).toContain("Get my guide: ");
    expect(four.text).toContain("€3.99, paid once · 14-day money-back guarantee");
  });

  it("has the board's header: the brand line on top, no reading time", () => {
    expect(four.html).not.toContain("Reading Time");
    expect(four.html).toContain(
      "background-image:linear-gradient(135deg,#fe6839 0%,#bf66d9 43%,#958ef6 100%)"
    );
    // The other five keep the newsletter's header.
    for (const step of [1, 2, 3, 5, 6] as const)
      expect(named[step].email.html).toContain("Reading Time");
  });

  // Mark, 8 Dec 2026: email 4 goes once to everyone who wants more body confidence, newsletter
  // reader or not. Without a newsletter row the topics page has nothing to save.
  it("offers only the unsubscribe link to someone who isn't a newsletter reader", () => {
    const c: Common = { siteUrl: SITE, firstName: "Alex", prefsUrl: null, unsubscribeUrl: UNSUB };
    const once = bodyConfidenceEmail({ ...c, guideUrl: LINKS[4], ...TESTED });
    expect(hrefs(once.html).filter((h) => h.startsWith(`${SITE}/api/email-preferences/`))).toEqual([
      UNSUB,
    ]);
    expect(once.html).toContain(">Unsubscribe from these emails</a>");
    expect(once.text).toContain(`\nUnsubscribe: ${UNSUB}`);
    for (const part of [once.html, once.text]) expect(part).not.toContain("Choose your topics");
    // A reader's copy keeps both.
    expect(four.html).toContain(">Choose your topics</a>");
    expect(four.text).toContain(`\nChoose your topics: ${PREFS}\n`);
  });

  it("breaks its headline where the board's balanced headline breaks, after “more”", () => {
    // The board sets the h1 with text-wrap: balance, which most mail apps ignore: the break is
    // written into the headline instead, so every inbox shows the board's two lines.
    expect(four.html).toMatch(
      /<h1 class="nl-h1"[^>]*>Your guide to more<br>body confidence in sex<\/h1>/
    );
  });

  it("signs as the LoveIQ team, as drawn; the other five still sign as Marcus", () => {
    for (const part of [four.html, four.text]) {
      expect(part).toContain("Your LoveIQ team");
      expect(part).not.toContain("Marcus, for the LoveIQ team");
    }
    for (const step of [1, 2, 3, 5, 6] as const)
      expect(named[step].email.text).toContain("Marcus, for the LoveIQ team");
  });

  it("dates the test in the reader's own time zone, with the year only when it was another year", () => {
    const at = (testedAt: string | null, timeZone: string) =>
      bodyConfidenceEmail({
        siteUrl: SITE,
        firstName: null,
        prefsUrl: PREFS,
        unsubscribeUrl: UNSUB,
        guideUrl: LINKS[4],
        testedAt,
        timeZone,
        nowMs: TESTED.nowMs,
      }).text;
    // 23:30 in London on 3 Nov is already 4 Nov in Berlin.
    expect(at("2026-11-03T23:30:00.000Z", "Europe/Berlin")).toContain(
      "On 4 November you took the LoveIQ test"
    );
    expect(at("2026-11-03T23:30:00.000Z", "America/New_York")).toContain(
      "On 3 November you took the LoveIQ test"
    );
    expect(at("2025-06-20T12:00:00.000Z", "Europe/Berlin")).toContain(
      "On 20 June 2025 you took the LoveIQ test"
    );
    expect(at(null, "Europe/Berlin")).toContain("When you took the LoveIQ test, you told us");
  });
});

/**
 * The Novelty and Play guide's email as Mark's board "NP-Email4-Promo" draws it (28 Dec 2026), without
 * Mira and with its research lines as their studies found them.
 */
describe("the Novelty and Play guide's promotional email", () => {
  const { email } = named[7];

  it("says the board's words, at the guide's price", () => {
    const html = text(email.html);
    for (const line of [
      "Small practical pointers that bring back anticipation, curiosity and play.",
      "Your guide to more novelty and play in sex",
      "Hi Alex, On 3 November you took the LoveIQ test and told us you’d like to bring more excitement, freshness or playfulness into your sex life. Thank you for the trust and honesty. We took it seriously, and wrote a guide for exactly this.",
      "The good news: It doesn’t mean the attraction is gone. Often the routine has become predictable, and routines can change. The guide will show you how.",
      "4 in 10 men want more excitement, freshness or playfulness. It’s their most-wanted change.1)",
      "Why it works Researchers call it habituation: your brain gets used to what it can predict.",
      "after four weeks, and were still above where they started four months later.2)",
      "6 practices Short, step-by-step practices to do alone or with a partner, from 5 minutes.",
      "Further reading Our top 3 books, plus podcasts, talks and people to follow.",
      "“This guide turns the strongest research on novelty, play and desire into steps people can actually follow.”",
      "New guide The Novelty and Play guide Learn how to bring back anticipation, curiosity and play.",
      "How to bring the excitement back. Easy-to-try practices, with the research on why they may help.",
      "Works alone or together. Every practice has a solo version.",
      "Get my guide→",
      "14-day money-back guarantee €3.99, paid once",
      "With kindness, Your LoveIQ team",
      "1) LoveIQ live survey, question 16001 · 2,312 respondents (881 men), to 21 Oct 2026 · multiple choice",
      "2) Coulter & Malouff (2013), Couple and Family Psychology: Research and Practice",
    ]) {
      expect(html, line).toContain(line);
    }
    expect(email.html).toMatch(
      /<h1 class="nl-h1"[^>]*>Your guide to more<br>novelty and play in sex<\/h1>/
    );
  });

  it("claims what the studies found and what the guide holds, and leaves Mira out", () => {
    for (const part of [text(email.html), email.text]) {
      expect(part).not.toMatch(
        /Mira|in the bedroom|rarely means|brings it back|25\+|practices that work/
      );
      expect(part).toContain(
        "reported more excitement and satisfaction with their relationship after four weeks"
      );
    }
    expect(NOVELTY_PRACTICES).toHaveLength(6);
    for (const p of NOVELTY_PRACTICES) expect(p.mode, p.title).toMatch(/^Alone|solo version/);
    expect(NOVELTY_TOP3).toHaveLength(3);
    for (const group of ["listen", "watch", "people"] as const)
      expect(NOVELTY_LIBRARY[group].length, group).toBeGreaterThan(1);
  });
});

describe("the guides' emails, as their boards draw them", () => {
  it.each([4, 7] as const)("email %i: the badge sits on the card's top edge", (n) => {
    const { html } = named[n].email;
    expect(html).toMatch(/text-transform:\s*uppercase[^>]*>New guide/);
    // The edge runs up to the badge on either side, and the card goes on under it without one.
    expect(html).toMatch(/border-top:1\.5px solid #baa2fa; border-left:1\.5px solid #baa2fa;/);
    expect(html).toMatch(/border-top:1\.5px solid #baa2fa; border-right:1\.5px solid #baa2fa;/);
    expect(html).toMatch(/border:1\.5px solid #baa2fa; border-top:0;/);
  });

  it.each([4, 7] as const)("email %i: the line to paste is the guide's bare address", (n) => {
    const { html, text: plain } = named[n].email;
    const [, href, shown] =
      /Or paste this link into your browser: <a href="([^"]+)"[^>]*>([^<]+)</.exec(html)!;
    expect(href!.replaceAll("&amp;", "&")).toBe(LINKS[n]);
    expect(`https://${shown}`).toBe(LINKS[n].split("?")[0]);
    expect(plain).toContain(`Get my guide: ${LINKS[n]}`);
  });

  it("have a lower button without a shadow; the series' own stays as it was", () => {
    const own = pill("https://x.example/", "Read it");
    expect(own).toContain("padding:16px 32px;");
    expect(own).toContain("box-shadow:");
    expect(own.match(/Read it&nbsp;<span style="padding-left:6px;">/g)).toHaveLength(2);
    const across = pill("https://x.example/", "Read it", { full: true });
    expect(across).toContain("padding:14px 32px;");
    expect(across).not.toContain("box-shadow:");
    // Outlook reads no padding on a span, so its twin keeps a space before the arrow.
    expect(across).toMatch(/<center[^>]*>Read it&nbsp;/);
  });

  it("show their gradient words in Gmail, which the series' emails don't ask for", () => {
    for (const [n, { email }] of Object.entries(named)) {
      const rule = email.html.includes("u + .body .nl-grad { color: transparent !important; }");
      expect(rule, n).toBe(n === "4" || n === "7");
    }
    for (const n of [4, 7] as const) {
      expect(named[n].email.html).toContain('<body class="body"');
      expect(named[n].email.html.match(/class="nl-grad"/g)).toHaveLength(2);
      expect(named[n].email.html).not.toContain("font-smoothing");
    }
  });
});

describe("Mark's last touches (#all-loveiq, 9 Dec 2026)", () => {
  it.each(every(named))(
    "%s: the header's logo is the white mark, as on his boards and the site",
    (_name, email) => {
      expect(email.html).toContain("/images/email/newsletter/loveiq-mark.png");
      expect(email.html).not.toContain("/images/loveiq-mark-512.png");
    }
  );

  it.each(every(named))(
    "%s: loads Plus Jakarta Sans for the labels his boards set in it",
    (_name, email) => {
      expect(email.html).toMatch(
        /font-family: "Plus Jakarta Sans";[^}]*plus-jakarta-sans-latin\.cd8db90c\.woff2/
      );
    }
  );

  it("email 1's \"Why we started with sex\" is medium, and email 3's two pedals are ink", () => {
    expect(named[1].email.html).toMatch(/font-weight:500;[^"]*">Why we started with sex</);
    expect(named[3].email.html).toContain('<b style="color:#161021;">accelerator</b>');
    expect(named[3].email.html).toContain('<b style="color:#161021;">brake</b>');
  });
});

describe("the buttons' contrast (Eman, 14 Dec 2026)", () => {
  /** WCAG's relative luminance of a #rrggbb colour. */
  const luminance = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => {
      const v = parseInt(hex.slice(i, i + 2), 16) / 255;
      return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };

  it("keeps the buttons' white text at 4.5:1 or more at every stop of their gradient", () => {
    const stops = CTA_GRADIENT.match(/#[0-9a-f]{6}/gi)!;
    expect(stops).toHaveLength(3);
    for (const stop of stops)
      expect(1.05 / (luminance(stop) + 0.05), stop).toBeGreaterThanOrEqual(4.5);
    expect(pill("https://www.loveiq.org/", "Read it")).toContain(
      `background-image:${CTA_GRADIENT}`
    );
  });
});
