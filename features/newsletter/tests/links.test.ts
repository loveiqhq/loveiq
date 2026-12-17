import { describe, expect, it } from "vitest";
import { MAIN_LINK, newsletterClickKind, newsletterLink } from "../logic/links";

/**
 * The newsletter's links (logic/links.ts): every one carries the four UTM tags of its email, and
 * the Resend webhook reads a click's link back into "main", "other" or "admin" (AP-Analytics'
 * "CTR · main CTA" and "CTR · other links"; a preferences or unsubscribe click is no click).
 */

const SITE = "https://www.loveiq.org";

describe("newsletterLink", () => {
  it("adds the four UTM tags and keeps the path, the query and the hash", () => {
    const out = new URL(
      newsletterLink(
        `${SITE}/report/rpt_1?from=email&chapter=typical_beliefs#top`,
        "nl_loveiq_2",
        MAIN_LINK
      )
    );
    expect(`${out.origin}${out.pathname}${out.hash}`).toBe(`${SITE}/report/rpt_1#top`);
    expect([...out.searchParams]).toEqual([
      ["from", "email"],
      ["chapter", "typical_beliefs"],
      ["utm_source", "email"],
      ["utm_medium", "newsletter"],
      ["utm_campaign", "nl_loveiq_2"],
      ["utm_content", "main"],
    ]);
  });

  it("replaces a tag the link already carried instead of adding a second one", () => {
    const out = new URL(
      newsletterLink(
        "https://www.amazon.com/dp/1982165316?utm_source=x&utm_campaign=old",
        "nl_loveiq_3",
        "book_come_as_you_are"
      )
    );
    expect(out.searchParams.getAll("utm_source")).toEqual(["email"]);
    expect(out.searchParams.getAll("utm_campaign")).toEqual(["nl_loveiq_3"]);
    expect(out.searchParams.get("utm_content")).toBe("book_come_as_you_are");
  });
});

describe("newsletterClickKind", () => {
  it("reads the main call to action as main", () => {
    expect(
      newsletterClickKind(newsletterLink(`${SITE}/report/rpt_1`, "nl_loveiq_2", MAIN_LINK))
    ).toBe("main");
    expect(newsletterClickKind(`${SITE}/mira/guide?utm_content=main`)).toBe("main");
  });

  it("reads any other link as other, a book's, a podcast's or one with no tags", () => {
    for (const link of [
      newsletterLink("https://www.amazon.com/dp/1982165316", "nl_loveiq_3", "book_come_as_you_are"),
      newsletterLink("https://open.spotify.com/show/x", "nl_loveiq_5", "podcast_spotify"),
      `${SITE}/report/rpt_1?utm_content=mainly`,
      `${SITE}/`,
    ]) {
      expect(newsletterClickKind(link), link).toBe("other");
    }
  });

  it("reads the preferences page, the unsubscribe link and an email address as admin", () => {
    for (const link of [
      `${SITE}/api/email-preferences/open?t=abc&from=topics`,
      `${SITE}/api/email-preferences/open?t=abc`,
      `${SITE}/email-preferences?from=topics`,
      // Even tagged as the main call to action: leaving is never a read.
      `${SITE}/email-preferences?t=abc&utm_content=main`,
      `${SITE}/api/unsubscribe?token=abc&src=nl_loveiq_1`,
      "mailto:hello@loveiq.org",
    ]) {
      expect(newsletterClickKind(link), link).toBe("admin");
    }
  });

  it("reads nothing that is no link, and nothing too long to be one", () => {
    for (const junk of [undefined, null, 42, {}, "", "not a link", "/email-preferences?t=abc"]) {
      expect(newsletterClickKind(junk), String(junk)).toBeNull();
    }
    const at4096 = `${SITE}/?q=${"a".repeat(4096 - `${SITE}/?q=`.length)}`;
    expect(at4096).toHaveLength(4096);
    expect(newsletterClickKind(at4096)).toBe("other");
    expect(newsletterClickKind(`${at4096}a`)).toBeNull();
  });
});
