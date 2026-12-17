import { beforeEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { GET } from "@/app/api/email-preferences/open/route";
import { generateUnsubscribeToken } from "@shared/emails/unsubscribe-token";

/**
 * GET /api/email-preferences/open: a newsletter footer link's first stop. The signed token names
 * the reader's address, so it moves into an httpOnly cookie and never reaches the address of the
 * page that Clarity and GA4 record.
 */

const SECRET = "s".repeat(64);
// Behind AWS the request names 0.0.0.0: the redirect must not.
const open = (query: string) =>
  GET(new NextRequest(`https://0.0.0.0:3000/api/email-preferences/open${query}`));

beforeEach(() => {
  process.env.UNSUBSCRIBE_SECRET = SECRET;
});

describe("GET /api/email-preferences/open", () => {
  it("keeps a good link's token in an httpOnly cookie and opens the page without it", async () => {
    const token = generateUnsubscribeToken("reader@example.com", SECRET, "nl_loveiq_2");
    for (const [query, page] of [
      [`?t=${encodeURIComponent(token)}&from=topics`, "/email-preferences?from=topics"],
      [`?t=${encodeURIComponent(token)}`, "/email-preferences"],
    ] as const) {
      const res = await open(query);
      expect(res.status).toBe(303);
      expect(res.headers.get("location")).toBe(page);
      expect(res.headers.get("cache-control")).toBe("no-store");
      const cookie = res.headers.get("set-cookie")!;
      expect(cookie).toContain(`nl_prefs=${token}`);
      expect(cookie).toMatch(/HttpOnly/i);
      expect(cookie).toMatch(/SameSite=lax/i);
      expect(cookie).toMatch(/Path=\//);
      expect(cookie).toMatch(/Max-Age=3600/);
    }
  });

  it("clears the cookie for a link that is not ours or has expired, and still opens the page", async () => {
    for (const query of ["?t=garbage", "", `?t=${"a".repeat(1001)}`]) {
      const res = await open(query);
      expect(res.status).toBe(303);
      expect(res.headers.get("location")).toBe("/email-preferences");
      expect(res.headers.get("set-cookie")).toMatch(/^nl_prefs=;/);
    }
  });

  it("opens only the preferences page, whatever else the link carries", async () => {
    const res = await open("?t=x&from=https://evil.example");
    expect(res.headers.get("location")).toBe("/email-preferences");
  });
});
