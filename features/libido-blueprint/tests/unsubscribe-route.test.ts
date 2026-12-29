/**
 * /api/libido-blueprint/unsubscribe: LoveIQ's unsubscribe (shared/emails/unsubscribe-page.ts, whose own
 * test is shared/emails/tests/unsubscribe-route.test.ts) in the company's words, at an address the
 * company's site hands to the app.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const suppress = vi.hoisted(() => vi.fn(async (..._: unknown[]) => true));
vi.mock("@shared/emails/suppression", () => ({ addToSuppression: suppress }));
const slack = vi.hoisted(() => vi.fn());
vi.mock("@shared/observability/slack", async (original) => ({
  ...(await original<typeof import("@shared/observability/slack")>()),
  notifySlack: slack,
}));

import { GET, POST } from "@/app/api/libido-blueprint/unsubscribe/route";
import { COMPANY_SITE } from "@shared/env/company-site";

import { unsubscribeUrl } from "../emails/kit";

const post = (url: string, body: string) =>
  new Request(url, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("DEPLOY_ENV", "production");
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://www.loveiq.org");
  vi.stubEnv("UNSUBSCRIBE_SECRET", "a-secret-for-tests-32-bytes-long");
});
afterEach(() => vi.unstubAllEnvs());

const link = () => unsubscribeUrl("mia@example.com", "libido_full_report")!;

describe("/api/libido-blueprint/unsubscribe", () => {
  it("is where the company's site hands the app its links", () => {
    expect(link()).toMatch(
      /^https:\/\/appliedpsychometrics\.org\/api\/libido-blueprint\/unsubscribe\?/
    );
  });

  it("no email carries a link that can't be made", () => {
    vi.stubEnv("UNSUBSCRIBE_SECRET", "");
    expect(unsubscribeUrl("mia@example.com", "libido_full_report")).toBeUndefined();
  });

  it("asks first: opening it takes nobody off the list", async () => {
    const res = await GET(new Request(link()));
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(html).toContain("Unsubscribe from our emails?");
    expect(html).toContain(`href="${COMPANY_SITE}"`);
    // The page's address names the reader's, so no other page may learn it.
    expect(html).toContain('rel="noreferrer"');
    expect(suppress).not.toHaveBeenCalled();
  });

  it("its button and a mail app's one click both do, with the email it came from", async () => {
    const page = await POST(post(link(), "confirm=1"));
    expect(await page.text()).toContain("You've been unsubscribed");
    const oneClick = await POST(post(link(), "List-Unsubscribe=One-Click"));
    expect(await oneClick.json()).toEqual({ ok: true });
    expect(suppress.mock.calls).toEqual(
      ["footer", "one-click"].map((channel) => [
        "mia@example.com",
        "unsubscribed",
        { campaign: "libido_full_report", channel },
      ])
    );
    expect(slack.mock.calls[0]![0].text).toContain("What the full report opens");
    expect(JSON.stringify(slack.mock.calls)).not.toContain("mia@example.com");
  });

  it("a link someone changed does nothing", async () => {
    const url = link().replace(/token=./, "token=x");
    expect((await GET(new Request(url))).status).toBe(400);
    expect((await POST(post(url, "confirm=1"))).status).toBe(400);
    expect(suppress).not.toHaveBeenCalled();
  });
});
