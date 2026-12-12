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
});
