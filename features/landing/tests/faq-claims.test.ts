import { afterEach, describe, expect, it, vi } from "vitest";
import { faqs } from "@/data/faqs";
import { surveyQuestions } from "@/data/survey-data";

/**
 * The FAQ check (15 Dec 2026): three answers said more than we can show. "Is it anonymous?" said
 * an email address is all we ask for, while the survey also asks for a name; "How accurate are the
 * insights?" leaned on what "many users report", with no source; and two answers used a long
 * dash, where the house voice uses a full stop or a comma. Marcus, 13 Nov: no claims we can't
 * deliver on.
 */
const answer = (question: string) => faqs.find((f) => f.question === question)?.answer ?? "";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("what the FAQ claims", () => {
  it("says the survey asks for a name as well as an email, and that a nickname and an anonymous email are fine", () => {
    // The reason: "What is your name?" (qId 00001) is required, though any name will do.
    expect(surveyQuestions.find((q) => q.qId === "00001")?.required).toBe(true);
    const anonymous = answer("Is it anonymous?");
    expect(anonymous).not.toMatch(/only an email/i);
    expect(anonymous).toMatch(/\bname\b/);
    expect(anonymous).toMatch(/\bnickname\b/);
    expect(anonymous).toMatch(/\banonymous email\b/);
  });

  it("quotes no unnamed users", () => {
    for (const { answer: text } of faqs) {
      expect(text).not.toMatch(
        /\b(many|most|some) (users|people|readers|customers) (report|say|find|feel)\b/i
      );
    }
  });

  it("uses no long dashes", () => {
    for (const { question, answer: text } of faqs) {
      expect(`${question} ${text}`).not.toMatch(/[–—]/);
    }
  });

  // The home page prints the FAQ, so its sitemap date moves with it (app/sitemap.ts's rule).
  it("dates the home page no earlier than this change", async () => {
    vi.resetModules();
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://www.loveiq.org");
    const sitemap = (await import("@/app/sitemap")).default;
    const home = sitemap().find(({ url }) => url === "https://www.loveiq.org");
    const day = String(home?.lastModified ?? "missing");
    expect(day >= "2026-12-15", `the home page is dated ${day}`).toBe(true);
  });
});
