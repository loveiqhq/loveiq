import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import HeroSection from "@features/about/ui/HeroSection";

/**
 * What a crawler that runs no JavaScript reads (GPTBot, ClaudeBot): the HTML's text, tags
 * dropped and nothing added for them, not even for a <br>. The h1 animates letter by letter, and
 * its words were spaced by CSS gaps alone, so until December 2026 crawlers read
 * "Weexisttohelppeoplebetterunderstandthemselves." (GEO/SEO phase 1, page basics).
 */
const textOf = (html: string) =>
  html
    .replace(/<[^>]+>/g, "")
    .replace(/\s+/g, " ")
    .trim();

describe("About hero — what crawlers read", () => {
  it("the h1 reads as words in the HTML", () => {
    const html = renderToStaticMarkup(<HeroSection />);
    const h1 = html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/)?.[1] ?? "";
    expect(textOf(h1)).toBe("We exist to help people better understand themselves.");
  });

  // Each letter is its own animated box, so a screen reader spelled the h1 out ("W e e x i s t",
  // Chrome's accessibility tree, December 2026). The letters are hidden from it and the h1 is
  // named with the same words.
  it("names the h1 for screen readers with the words it shows", () => {
    const html = renderToStaticMarkup(<HeroSection />);
    const [, attributes = "", inner = ""] = html.match(/<h1\b([^>]*)>([\s\S]*?)<\/h1>/) ?? [];
    expect(attributes).toContain(`aria-label="${textOf(inner)}"`);
    expect(inner.match(/aria-hidden="true"/g)).toHaveLength(3);
  });
});
