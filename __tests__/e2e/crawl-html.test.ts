import { describe, expect, it } from "vitest";

import { gluedWords, linkedPaths, mainHeadings } from "@/e2e/crawl-html";

/**
 * The helpers e2e/crawler-tags.spec.ts reads pages with: what a crawler that runs no JavaScript
 * takes from the raw HTML (GPTBot, ClaudeBot). GEO/SEO phase 1, the new-page skill (December 2026).
 */

describe("mainHeadings", () => {
  it("returns each h1's inner HTML", () => {
    expect(
      mainHeadings('<body><h1 class="x">Find <em>your</em> type</h1><p>Text</p></body>')
    ).toEqual(["Find <em>your</em> type"]);
  });

  it("returns two when a page has two", () => {
    expect(mainHeadings("<h1>One</h1><div><h1>Two</h1></div>")).toEqual(["One", "Two"]);
  });

  it("leaves out an h1 inside a comment or a script", () => {
    const html = '<!-- <h1>Old</h1> --><script>const s = "<h1>x</h1>";</script><h1>Real</h1>';
    expect(mainHeadings(html)).toEqual(["Real"]);
  });

  it("takes no h2 and no other tag that starts with h1", () => {
    expect(mainHeadings("<h2>Sub</h2><h1x>no</h1x>")).toEqual([]);
  });
});

describe("gluedWords", () => {
  it.each([
    "fast<br/>lane",
    "fast<br>lane",
    "fast<br />lane",
    "We</div><div>exist",
    "one</p><p>two",
    "end<!-- --><br/>start",
  ])("flags %s: a crawler reads the two words as one", (html) => {
    expect(gluedWords(html)).toHaveLength(1);
  });

  it.each([
    "fast <br/>lane",
    "fast<br/> lane",
    "fast<br/>\nlane",
    // The About hero animates letter by letter: a span per letter, words apart by spaces.
    "<span>W</span><span>e</span> <span>e</span><span>x</span>",
    "<em>word</em>, then",
    "Hello<!-- --> <!-- -->world",
  ])("does not flag %s", (html) => {
    expect(gluedWords(html)).toEqual([]);
  });

  it("names the place where the words meet", () => {
    expect(gluedWords("Decode your<br/>desire")).toEqual(["your<br/>desire"]);
  });
});

describe("linkedPaths", () => {
  const page = "http://localhost:3142/about";

  it("counts relative and absolute links to the site, with a slash, query or hash", () => {
    const html =
      '<a href="/glossary">a</a><a href="http://localhost:3142/trust-zone/">b</a>' +
      '<a class="x" href="/mira?x=1#top">c</a><a href="https://www.loveiq.org/imprint">d</a>' +
      "<a href='/cookies'>e</a>";
    expect([...linkedPaths(html, page)].sort()).toEqual([
      "/cookies",
      "/glossary",
      "/imprint",
      "/mira",
      "/trust-zone",
    ]);
  });

  it("keeps the home page as /", () => {
    const html = '<a href="/">home</a><a href="http://localhost:3142">logo</a>';
    expect([...linkedPaths(html, page)]).toEqual(["/"]);
  });

  it("leaves out other sites, mail links, scripts and the page's own address", () => {
    const html =
      '<a href="https://example.com/about">x</a><a href="mailto:hi@loveiq.org">m</a>' +
      '<a href="#faq">f</a><a href="/about/">self</a><a href="javascript:void(0)">j</a>';
    expect([...linkedPaths(html, page)]).toEqual([]);
  });

  it("reads only links, not other tags with an href", () => {
    const html = '<link rel="canonical" href="/glossary"><area href="/x"><abbr>y</abbr>';
    expect([...linkedPaths(html, page)]).toEqual([]);
  });

  it("reads no link inside a comment", () => {
    expect([...linkedPaths('<!-- <a href="/old">old</a> -->', page)]).toEqual([]);
  });
});
