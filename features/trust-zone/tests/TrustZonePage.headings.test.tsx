import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import TrustZonePage from "@features/trust-zone/ui/TrustZonePage";

// The site's nav and footer are not under test here.
vi.mock("@features/landing/ui/white/WNavSection", () => ({ default: () => null }));
vi.mock("@features/landing/ui/white/WFooterSection", () => ({ default: () => null }));

/**
 * What a crawler that runs no JavaScript reads (GPTBot, ClaudeBot): the HTML's text, tags
 * dropped and nothing added for them, not even for a <br>. Until December 2026 the hero read
 * "Your privacycomes first." and the safe-haven heading came twice, once per screen size, its
 * words glued at the line breaks (GEO/SEO phase 1, page basics).
 */
const textOf = (html: string) =>
  html
    .replace(/<[^>]+>/g, "")
    .replace(/\s+/g, " ")
    .trim();

const html = renderToStaticMarkup(<TrustZonePage />);
const headings = (level: number) =>
  [...html.matchAll(new RegExp(`<h${level}\\b[^>]*>([\\s\\S]*?)</h${level}>`, "g"))].map((m) =>
    textOf(m[1] ?? "")
  );

describe("Trust Zone — what crawlers read", () => {
  it("the hero h1 reads as words", () => {
    expect(headings(1)).toEqual(["Your privacy comes first."]);
  });

  it("the safe-haven h2 is written once, as words", () => {
    expect(headings(2)).toContain("Delivering a safe haven for your most intimate reflections");
    expect(textOf(html).split("Delivering a safe").length - 1).toBe(1);
  });

  // Until December 2026 two taglines read "No judgment.Just insights." and "Built by
  // humans,for humans.": a line break is no space to a reader that drops the tags.
  it("no heading glues two words at a line break", () => {
    const glued = [1, 2, 3, 4].flatMap((level) =>
      [...html.matchAll(new RegExp(`<h${level}\\b[^>]*>([\\s\\S]*?)</h${level}>`, "g"))]
        .map((m) => m[1] ?? "")
        .filter((inner) => textOf(inner) !== textOf(inner.replace(/<br\b[^>]*>/g, " ")))
        .map(textOf)
    );
    expect(glued).toEqual([]);
  });
});
