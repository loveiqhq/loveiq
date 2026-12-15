import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { faqs } from "@/data/faqs";
import { surveyQuestions } from "@/data/survey-data";

/**
 * The FAQ check (15 Dec 2026): three answers said more than we can show. "Is it anonymous?" said
 * an email address is all we ask for, while the survey also asks for a name; "How accurate are the
 * insights?" leaned on what "many users report", with no source; and two answers used a long
 * dash, where the house voice uses a full stop or a comma. Marcus, 13 Nov: no claims we can't
 * deliver on.
 *
 * The same check against the code (16 Dec 2026): a nickname and an anonymous email still leave
 * the IP address, which the survey's own saves keep; progress lives in the browser, not behind an
 * emailed magic link; deleting or exporting data is a request to us; and PostHog keeps answers
 * per person, so the data answer claims no "anonymized" use.
 */
const answer = (question: string) => faqs.find((f) => f.question === question)?.answer ?? "";
const source = (path: string) => readFileSync(join(process.cwd(), path), "utf8");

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

  it("calls it partly anonymous and names the IP address, which the survey's saves keep", () => {
    // The reason: a draft save and each survey step write the visitor's IP with the answers.
    // If both stop, the answer can say more.
    for (const route of ["app/api/survey-partial/route.ts", "app/api/survey-tracking/route.ts"]) {
      expect(source(route), `${route} keeps the IP: the FAQ says so`).toMatch(/client_ip: ip\b/);
    }
    const anonymous = answer("Is it anonymous?");
    expect(anonymous).toMatch(/^Partly\./);
    expect(anonymous).toMatch(/\bIP address\b/);
  });

  it("says progress is saved in the browser, not by an emailed magic link", () => {
    // The reason: the reminder email links to the bare /survey, so only the browser that saved
    // the progress can pick it up.
    expect(source("app/api/cron/survey-paused/route.ts")).toMatch(
      /const resumeUrl = tagEmailLink\(`\$\{siteUrl\}\/survey`/
    );
    const save = answer("Can I save progress, revisit results, or share with a partner?");
    expect(save).not.toMatch(/magic link/i);
    expect(save).toMatch(/saved in your browser/);
  });

  it("says deleting or exporting data is asked of us, and claims no anonymized use", () => {
    const data = answer("How is my data used and protected?");
    expect(data).toMatch(/ask us to delete or export/);
    expect(data).not.toMatch(/anonymi[sz]ed/i);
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
    expect(day >= "2026-12-16", `the home page is dated ${day}`).toBe(true);
  });
});
