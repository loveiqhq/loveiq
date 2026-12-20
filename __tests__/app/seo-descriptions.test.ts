import { describe, expect, it } from "vitest";

import { metadata as about } from "@/app/about/page";
import { metadata as glossary } from "@/app/glossary/page";
import { metadata as mira } from "@/app/mira/page";
import { metadata as home } from "@/app/page";
import { metadata as trustZone } from "@/app/trust-zone/page";

/**
 * The text under a page's title in search results. The main pages' descriptions run 140 to 160
 * characters, the page brief's rule (GEO/SEO phase 1, page basics, December 2026): until then the
 * home page had 127, Mira 110 and Trust Zone 164. Legal pages and glossary terms are not held
 * to it.
 */
const MAIN_PAGES = [
  ["/", home],
  ["/about", about],
  ["/trust-zone", trustZone],
  ["/glossary", glossary],
  ["/mira", mira],
] as const;

describe("main pages' descriptions", () => {
  it.each(MAIN_PAGES)("%s runs 140 to 160 characters", (_path, metadata) => {
    const length = String(metadata.description ?? "").length;
    expect(length).toBeGreaterThanOrEqual(140);
    expect(length).toBeLessThanOrEqual(160);
  });

  // A link preview (Open Graph, X) says what the search result says: until December 2026 Trust
  // Zone's previews kept an older wording of its description.
  it.each(MAIN_PAGES)("%s's link previews repeat its description", (_path, metadata) => {
    expect(metadata.openGraph?.description).toBe(metadata.description);
    expect(metadata.twitter?.description).toBe(metadata.description);
  });
});
