import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The About page's vision diagram: three labels (Identity, Needs, Pattern) take turns, by
 * keyframes. In the component's <style jsx> they reached the page only once JavaScript ran (the
 * app has no styled-jsx registry to render them on the server), so without JavaScript every label
 * stayed at opacity 0. In the stylesheet they come with the page (e2e/about-no-js.spec.ts checks
 * it in browsers with JavaScript off).
 */
const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8");

describe("About · the vision diagram", () => {
  const source = read("features/about/ui/ChallengeVisionSection.tsx");
  const css = read("app/globals.css");

  it("finds every animation it names in the stylesheet the page is sent with", () => {
    const names = new Set([...source.matchAll(/animate-\[([a-z-]+)_/g)].map((m) => m[1]!));
    expect([...names].sort()).toEqual(["mist-cycle", "pulse-core", "rotate-slow"]);
    for (const name of names) expect(css).toMatch(new RegExp(`@keyframes ${name} \\{`));
  });

  it("keeps no styles that only JavaScript puts on the page", () => {
    expect(source).not.toContain("<style jsx");
  });
});
