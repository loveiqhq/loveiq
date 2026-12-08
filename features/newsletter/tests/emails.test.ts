import { readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  READING_LINKS,
  bodyConfidenceEmail,
  fantasyEmail,
  pedalsEmail,
  readingEmail,
  stateOfDesireEmail,
  welcomeEmail,
  type Common,
} from "../emails/series";
import { MAIN_LINK, newsletterLink } from "../logic/links";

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
  4: tagged(`${SITE}/mira/guide`, "nl_loveiq_4", MAIN_LINK),
  5: report("nl_loveiq_5", "typical_beliefs"),
  6: tagged(`${SITE}/state-of-desire`, "nl_loveiq_6", MAIN_LINK),
} as const;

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
    4: { email: bodyConfidenceEmail({ ...c, guideUrl: LINKS[4] }), main: LINKS[4] },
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

describe("the newsletter's six emails", () => {
  it("each has the subject on Mark's board", () => {
    expect(Object.values(named).map((v) => v.email.subject)).toEqual([
      "Welcome to LoveIQ. The science of better sex, in your inbox.",
      "What over 2,000 people told us about what turns them on",
      "Why desire disappears, even when you love your partner",
      "The one change 45% of women want in their sex life",
      "The best books on desire",
      "Women and men want mostly the same in sex. Except 3 things.",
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
    for (const step of [2, 3, 4, 5, 6] as const) {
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
