import { describe, expect, it } from "vitest";
import { MIRA_SYSTEM_PROMPT } from "@features/mira/content/system-prompt";

/**
 * 13 Dec 2026: the guide has been sold for €3.99 since 11 Dec (guide_paywall on), but Mira's
 * instructions still said it was free and "not one of the products". She must not tell people
 * a paid guide is free.
 */
describe("Mira's instructions about the guide", () => {
  it("say it is sold, with its price, and never that it is free", () => {
    expect(MIRA_SYSTEM_PROMPT).toContain(
      "on sale on LoveIQ's site at loveiq.org/mira/guide for €3.99"
    );
    expect(MIRA_SYSTEM_PROMPT).toContain("never call it free");
    expect(MIRA_SYSTEM_PROMPT).not.toMatch(/free and open to anyone/);
    expect(MIRA_SYSTEM_PROMPT).not.toMatch(/it is free, so it is not one of the products/);
  });

  it("count it as a live product under the one-product rule", () => {
    expect(MIRA_SYSTEM_PROMPT).toContain("and the body confidence guide (€3.99)");
    expect(MIRA_SYSTEM_PROMPT).toContain("The guide is one of the products below");
  });

  it("keep the guide as the default toolbox, with its practice links", () => {
    expect(MIRA_SYSTEM_PROMPT).toContain("are your default tools");
    expect(MIRA_SYSTEM_PROMPT).toContain("loveiq.org/mira/guide#practice-2");
  });
});
