import { describe, it, expect, vi, beforeEach, afterEach, type Mock } from "vitest";
import { http, HttpResponse } from "msw";
import { server } from "@/__tests__/__fixtures__/msw-server";

// Mock crypto for deterministic nonce generation
vi.stubGlobal("crypto", {
  randomUUID: () => "test-uuid-1234-5678-9abc-def012345678",
  getRandomValues: (arr: Uint8Array) => {
    for (let i = 0; i < arr.length; i++) arr[i] = i % 256;
    return arr;
  },
  subtle: {
    digest: async () => new Uint8Array(Array.from({ length: 32 }, (_, index) => index)).buffer,
  },
});

// Mock pino logger (path relative to THIS test file)
vi.mock("@shared/observability/logger", () => ({
  default: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

// Mock next/server
const {
  mockCookiesSet,
  mockCookiesDelete,
  mockRedirect,
  mockJson,
  mockResponseHeaders,
  mockNextOpts,
} = vi.hoisted(() => ({
  mockResponseHeaders: new Map<string, string>(),
  mockCookiesSet: vi.fn(),
  mockCookiesDelete: vi.fn(),
  // Captures the request headers passed to NextResponse.next({ request: { headers } })
  // so tests can assert the cloned-request header injection (e.g. x-landing-variant).
  mockNextOpts: { value: null as { request?: { headers?: Headers } } | null },
  mockRedirect: vi.fn((url: URL) => ({
    redirectedTo: url.toString(),
    headers: { set: vi.fn() },
    cookies: { delete: vi.fn(), set: vi.fn() },
  })),
  mockJson: vi.fn((body: unknown, init?: { status?: number }) => ({
    status: init?.status ?? 200,
    body,
    cookies: { set: vi.fn(), delete: vi.fn() },
  })),
}));

// The work the proxy leaves for after the response: an AI robot's fetch count, and the visit of
// someone sent past the landing page.
const { mockAfter, mockRecordAiRobotFetch, mockRecordUniqueVisit } = vi.hoisted(() => ({
  mockAfter: vi.fn(),
  mockRecordAiRobotFetch: vi.fn(async () => undefined),
  mockRecordUniqueVisit: vi.fn(async () => undefined),
}));
vi.mock("@shared/observability/recordAiRobotFetch", () => ({
  recordAiRobotFetch: mockRecordAiRobotFetch,
}));
vi.mock("@shared/observability/recordVisit", async (original) => ({
  ...(await original<typeof import("@shared/observability/recordVisit")>()),
  recordUniqueVisit: mockRecordUniqueVisit,
}));

vi.mock("next/server", () => {
  return {
    after: mockAfter,
    NextResponse: {
      next: vi.fn((opts?: { request?: { headers?: Headers } }) => {
        mockNextOpts.value = opts ?? null;
        return {
          headers: {
            set: (key: string, value: string) => mockResponseHeaders.set(key, value),
            get: (key: string) => mockResponseHeaders.get(key),
          },
          cookies: {
            set: mockCookiesSet,
            delete: mockCookiesDelete,
          },
        };
      }),
      redirect: mockRedirect,
      json: mockJson,
    },
  };
});

// Admin gate Supabase mock. Default: no user (anonymous). Admin-path tests
// override mockGetUser to return an authenticated user. Non-admin tests never
// reach createSupabaseMiddleware, so this default is inert for them.
const { mockGetUser } = vi.hoisted(() => ({
  mockGetUser: vi.fn(async () => ({ data: { user: null as { email?: string } | null } })),
}));
vi.mock("@shared/auth/supabase-middleware", () => ({
  createSupabaseMiddleware: () => ({ auth: { getUser: mockGetUser } }),
}));

// Short links (features/short-links): the database lookup the redirect waits on.
const { mockFollowShortLink } = vi.hoisted(() => ({ mockFollowShortLink: vi.fn() }));
vi.mock("@features/short-links/server/shortLinks", () => ({
  followShortLink: mockFollowShortLink,
}));

import {
  config,
  isPayToStartPage,
  payToStartOfferOf,
  proxy,
  REDIRECT_DOMAINS,
  shouldCountSurveyView,
  shouldCountVisit,
} from "@/proxy";
import { renderBrandHeader } from "@shared/emails/shared";
import { SKIPPED_WAY_BACK } from "@shared/experiments/landingVariant";
import { __resetSystemFlagsCacheForTests } from "@shared/flags/system-flags";
import logger from "@shared/observability/logger";
import { reportingDay } from "@shared/time/reporting-day";
import { stageConfig } from "@/infra/lib/config";

function makeNextRequest(
  url = "http://localhost:3000/",
  cookieValue?: string,
  visitorIdCookie?: string,
  /**
   * T-02: when set, supplies a `cookieyes-consent` cookie value. Tests that
   * want to verify the post-consent mint behaviour pass `"analytics:yes"`
   * here. Default = no consent cookie present.
   */
  consentCookieValue?: string,
  /**
   * R-13: supplies a `__admin_activity` cookie value (epoch-ms string) for
   * admin idle-timeout tests. Default = absent.
   */
  adminActivityValue?: string,
  /** White-landing A/B: supplies an existing `__liq_lv` cookie value. */
  landingCookie?: string,
  /** Override the User-Agent (e.g. a bot UA for the SEO-control test). */
  userAgent?: string
) {
  // Use a real Headers object so `new Headers(request.headers)` works
  const headers = new Headers();
  headers.set("user-agent", userAgent ?? "TestAgent/1.0");
  headers.set("x-real-ip", "1.2.3.4");

  return {
    method: "GET",
    headers,
    url,
    cookies: {
      get: (name: string) => {
        // In test (NODE_ENV=test !== "production"), cookie name is "__csrf"
        if (name === "__csrf" && cookieValue) return { value: cookieValue };
        if (name === "__Host-csrf" && cookieValue) return { value: cookieValue };
        if (name === "staging_session" && cookieValue) return { value: cookieValue };
        if (name === "__liq_vid" && visitorIdCookie) return { value: visitorIdCookie };
        if (name === "__Host-liq_vid" && visitorIdCookie) return { value: visitorIdCookie };
        if (name === "cookieyes-consent" && consentCookieValue) {
          return { value: consentCookieValue };
        }
        if (name === "__admin_activity" && adminActivityValue) {
          return { value: adminActivityValue };
        }
        if ((name === "__liq_lv" || name === "__Host-liq_lv") && landingCookie) {
          return { value: landingCookie };
        }
        return undefined;
      },
    },
    nextUrl: {
      pathname: new URL(url).pathname,
      search: new URL(url).search,
      searchParams: new URL(url).searchParams,
    },
  } as never;
}

describe("proxy middleware", () => {
  beforeEach(() => {
    mockResponseHeaders.clear();
    mockNextOpts.value = null;
    mockCookiesSet.mockClear();
    mockCookiesDelete.mockClear();
    mockRedirect.mockClear();
    mockJson.mockClear();
    mockGetUser.mockReset();
    mockGetUser.mockResolvedValue({ data: { user: null } });
    (logger.info as ReturnType<typeof vi.fn>).mockClear();
    delete process.env.STAGING_PASSWORD;
  });

  it("sets Content-Security-Policy header", async () => {
    await proxy(makeNextRequest());
    const csp = mockResponseHeaders.get("Content-Security-Policy");
    expect(csp).toBeDefined();
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("script-src");
    expect(csp).toContain("googletagmanager.com");
  });

  /**
   * Regression: connect-src never listed supabase.co, so the admin panel's
   * PagePresence Realtime socket was refused. Chromium fails it silently, but
   * Safari throws a SecurityError out of the WebSocket constructor, which escaped
   * the effect and replaced every admin page with the app error boundary.
   */
  it("allows the Supabase Realtime socket in connect-src, over https and wss", async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://abcdefgh.supabase.co";
    await proxy(makeNextRequest());
    const csp = mockResponseHeaders.get("Content-Security-Policy") ?? "";
    const connectSrc = csp.split(";").find((part) => part.trim().startsWith("connect-src")) ?? "";
    expect(connectSrc).toContain("https://abcdefgh.supabase.co");
    // the WebSocket needs the wss scheme explicitly — an https entry does not cover it
    expect(connectSrc).toContain("wss://abcdefgh.supabase.co");
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  });

  it("omits the Supabase entry rather than throwing when the URL is unusable", async () => {
    // middleware runs on every request: a malformed value must not 500 the site
    process.env.NEXT_PUBLIC_SUPABASE_URL = "not a url";
    await proxy(makeNextRequest());
    const csp = mockResponseHeaders.get("Content-Security-Policy") ?? "";
    expect(csp).not.toContain("wss://not a url");
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  });

  it("sets X-Frame-Options to DENY", async () => {
    await proxy(makeNextRequest());
    expect(mockResponseHeaders.get("X-Frame-Options")).toBe("DENY");
  });

  it("sets X-Content-Type-Options to nosniff", async () => {
    await proxy(makeNextRequest());
    expect(mockResponseHeaders.get("X-Content-Type-Options")).toBe("nosniff");
  });

  it("sets Strict-Transport-Security with preload-eligible attrs (R-12)", async () => {
    await proxy(makeNextRequest());
    const hsts = mockResponseHeaders.get("Strict-Transport-Security");
    // 2 years + includeSubDomains + preload = the trio required to submit
    // to hstspreload.org. See proxy.ts comment for the rationale.
    expect(hsts).toContain("max-age=63072000");
    expect(hsts).toContain("includeSubDomains");
    expect(hsts).toContain("preload");
  });

  it("on the company's site asks for https there only, as that site's own pages do", async () => {
    const request: { headers: Headers } = makeNextRequest("http://localhost:3000/libido-blueprint");
    request.headers.set("host", "appliedpsychometrics.org");
    await proxy(request as never);
    // includeSubDomains would bind every address under it, for two years, from this app.
    expect(mockResponseHeaders.get("Strict-Transport-Security")).toBe("max-age=63072000");
  });

  it("sets Referrer-Policy", async () => {
    await proxy(makeNextRequest());
    expect(mockResponseHeaders.get("Referrer-Policy")).toBe("strict-origin-when-cross-origin");
  });

  it("sets Permissions-Policy", async () => {
    await proxy(makeNextRequest());
    const pp = mockResponseHeaders.get("Permissions-Policy");
    expect(pp).toContain("geolocation=()");
    expect(pp).toContain("camera=()");
  });

  it("lets only Mira's pages use the microphone, and only themselves (talking to Mira)", async () => {
    for (const [path, mic] of [
      ["/mira", "microphone=(self)"],
      ["/mira/home", "microphone=(self)"],
      ["/", "microphone=()"],
      ["/miracle", "microphone=()"],
      ["/survey", "microphone=()"],
    ]) {
      await proxy(makeNextRequest(`http://localhost:3000${path}`));
      const pp = mockResponseHeaders.get("Permissions-Policy");
      expect(pp).toContain(mic);
      expect(pp).toContain("camera=()");
    }
  });

  it("sets Cross-Origin-Opener-Policy", async () => {
    await proxy(makeNextRequest());
    expect(mockResponseHeaders.get("Cross-Origin-Opener-Policy")).toBe("same-origin-allow-popups");
  });

  it("keeps pages and API responses Cross-Origin-Resource-Policy: same-origin", async () => {
    // Signed in, so the admin paths reach the header instead of returning a 401 first.
    mockGetUser.mockResolvedValue({ data: { user: { email: "ap-team@loveiq.org" } } });
    // The last two end in .png but sit under /api and /admin: the submission API
    // parseInt()s `2373.png` to 2373 and answers with that submission.
    for (const path of [
      "/",
      "/survey",
      "/api/report/status",
      "/api/admin/submissions/2373.png",
      "/admin/submissions/2373.png",
    ]) {
      // Cleared per path: a path that never sets the header must not pass on the last one's.
      mockResponseHeaders.clear();
      await proxy(
        makeNextRequest(
          `http://localhost:3000${path}`,
          undefined,
          undefined,
          undefined,
          String(Date.now())
        )
      );
      expect(mockResponseHeaders.get("Cross-Origin-Resource-Policy"), path).toBe("same-origin");
    }
  });

  /**
   * Session replay (PostHog, Clarity) loads every recorded <img> from its own origin.
   * Under `same-origin` each wizard and report icon drew as a broken image in every
   * replay, though visitors saw them fine (Mark, 2026-10-07).
   */
  it("lets other origins load static media: CORP cross-origin on icons, fonts, video", async () => {
    for (const path of [
      "/survey/wizard/note.svg",
      "/report/v3/nav/badge-unlocked.svg",
      "/report/v3/premium/footer-shield.svg",
      "/report/paygate/shield.svg",
      "/fonts/plus-jakarta-sans.woff2",
      "/videos/landing.mp4",
    ]) {
      mockResponseHeaders.clear();
      await proxy(makeNextRequest(`http://localhost:3000${path}`));
      expect(mockResponseHeaders.get("Cross-Origin-Resource-Policy"), path).toBe("cross-origin");
    }
  });

  it("sets CSRF cookie when not present", async () => {
    await proxy(makeNextRequest());
    expect(mockCookiesSet).toHaveBeenCalledWith(
      "__csrf",
      expect.any(String),
      expect.objectContaining({
        httpOnly: false,
        sameSite: "strict",
        path: "/",
        maxAge: 86400,
      })
    );
  });

  it("does not set CSRF cookie when already present", async () => {
    await proxy(
      makeNextRequest(
        "http://localhost:3000/",
        "existing-token",
        "550e8400-e29b-41d4-a716-446655440000"
      )
    );
    const csrfCall = mockCookiesSet.mock.calls.find(
      (call) => call[0] === "__csrf" || call[0] === "__Host-csrf"
    );
    expect(csrfCall).toBeUndefined();
  });

  it("T-02: does NOT mint __liq_vid before analytics consent", async () => {
    await proxy(makeNextRequest());
    const visitorCall = mockCookiesSet.mock.calls.find(
      (call) => call[0] === "__liq_vid" || call[0] === "__Host-liq_vid"
    );
    expect(visitorCall).toBeUndefined();
  });

  it("mints __liq_vid after CookieYes analytics consent is granted (T-02)", async () => {
    await proxy(makeNextRequest("http://localhost:3000/", undefined, undefined, "analytics:yes"));
    expect(mockCookiesSet).toHaveBeenCalledWith(
      "__liq_vid",
      "test-uuid-1234-5678-9abc-def012345678",
      expect.objectContaining({
        httpOnly: false,
        sameSite: "lax",
        path: "/",
        maxAge: 60 * 60 * 24 * 365,
      })
    );
  });

  it("does NOT mint __liq_vid when consent says analytics:no (T-02)", async () => {
    await proxy(makeNextRequest("http://localhost:3000/", undefined, undefined, "analytics:no"));
    const visitorCall = mockCookiesSet.mock.calls.find(
      (call) => call[0] === "__liq_vid" || call[0] === "__Host-liq_vid"
    );
    expect(visitorCall).toBeUndefined();
  });

  it("does not re-mint __liq_vid when a valid UUID cookie is already present", async () => {
    await proxy(
      makeNextRequest("http://localhost:3000/", undefined, "550e8400-e29b-41d4-a716-446655440000")
    );
    const visitorCall = mockCookiesSet.mock.calls.find(
      (call) => call[0] === "__liq_vid" || call[0] === "__Host-liq_vid"
    );
    expect(visitorCall).toBeUndefined();
  });

  it("re-mints __liq_vid when the existing value is malformed AND consent is granted (T-02)", async () => {
    await proxy(
      makeNextRequest("http://localhost:3000/", undefined, "not-a-uuid", "analytics:yes")
    );
    const visitorCall = mockCookiesSet.mock.calls.find(
      (call) => call[0] === "__liq_vid" || call[0] === "__Host-liq_vid"
    );
    expect(visitorCall).toBeDefined();
  });

  describe("the company's site", () => {
    const cookiesSetOn = async (host: string, path: string, consent: string) => {
      const request = makeNextRequest(`https://${host}${path}`, undefined, undefined, consent);
      (request as { headers: Headers }).headers.set("host", host);
      mockCookiesSet.mockClear();
      await proxy(request);
      return mockCookiesSet.mock.calls.map((call) => call[0]).filter((n) => n !== "__liq_lv");
    };

    it("stores nothing with a cookie answer: its static pages promise to keep the answer alone", async () => {
      const yes = "action:yes,analytics:yes,answers:yes";
      expect(await cookiesSetOn("appliedpsychometrics.org", "/api/consent", yes)).toEqual([]);
      // The test's own pages there, and loveiq.org, as before.
      const both = ["__csrf", "__liq_vid"];
      expect(await cookiesSetOn("appliedpsychometrics.org", "/libido-blueprint", yes)).toEqual(
        both
      );
      expect(await cookiesSetOn("www.loveiq.org", "/api/consent", yes)).toEqual(both);
    });

    it.each([
      ["nobody gave, which CookieYes could store before the answer", "action:no,analytics:yes"],
      ["to CookieYes, which never named the test's answers", "action:yes,analytics:yes"],
      ["taken back since", "action:yes,analytics:no,answers:yes"],
    ])("mints no __liq_vid on a yes %s", async (_, consent) => {
      expect(await cookiesSetOn("appliedpsychometrics.org", "/libido-blueprint", consent)).toEqual([
        "__csrf",
      ]);
      const loveiq = await cookiesSetOn("www.loveiq.org", "/glossary", consent);
      expect(loveiq.includes("__liq_vid")).toBe(consent.includes("analytics:yes"));
    });
  });

  it("logs API requests via logger", async () => {
    await proxy(makeNextRequest("http://localhost:3000/api/contact"));
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "api_request",
        path: "/api/contact",
      })
    );
  });

  it("does not log non-API requests", async () => {
    await proxy(makeNextRequest("http://localhost:3000/about"));
    expect(logger.info).not.toHaveBeenCalled();
  });

  it("CSP includes recaptcha domains", async () => {
    await proxy(makeNextRequest());
    const csp = mockResponseHeaders.get("Content-Security-Policy");
    expect(csp).toContain("www.google.com/recaptcha/");
    expect(csp).toContain("www.gstatic.com/recaptcha/");
  });

  it("CSP includes Stripe domains for embedded checkout", async () => {
    await proxy(makeNextRequest());
    const csp = mockResponseHeaders.get("Content-Security-Policy");
    expect(csp).toContain("https://js.stripe.com");
    expect(csp).toContain("https://api.stripe.com");
    expect(csp).toContain("https://hooks.stripe.com");
    expect(csp).toContain("https://checkout.stripe.com");
  });

  it("CSP includes Google Fonts for Stripe iframe typography", async () => {
    await proxy(makeNextRequest());
    const csp = mockResponseHeaders.get("Content-Security-Policy");
    expect(csp).toContain("https://fonts.googleapis.com");
    expect(csp).toContain("https://fonts.gstatic.com");
  });

  // Regression guard: these hosts were missing for a long time, so GA4 and Ads
  // /collect calls were refused by CSP and the numbers were silently lossy.
  // A dropped entry here loses analytics data without failing any build.
  it("CSP includes every GA4 + Google Ads measurement endpoint", async () => {
    await proxy(makeNextRequest());
    const csp = mockResponseHeaders.get("Content-Security-Policy");
    for (const host of [
      "https://www.google-analytics.com",
      "https://*.google-analytics.com",
      "https://analytics.google.com",
      "https://*.analytics.google.com",
      "https://googleads.g.doubleclick.net",
      "https://stats.g.doubleclick.net",
      "https://ad.doubleclick.net",
      "https://pagead2.googlesyndication.com",
    ]) {
      expect(csp).toContain(host);
    }
  });

  // Per directive, not anywhere in the policy: the hosts above sat in connect-src only,
  // and Safari sends the Ads conversion pings as images, so img-src refused them.
  it("CSP lets the Google Ads conversion hosts load as images and as requests", async () => {
    await proxy(makeNextRequest());
    const csp = mockResponseHeaders.get("Content-Security-Policy") ?? "";
    const sources = (name: string) =>
      csp
        .split(";")
        .map((d) => d.trim().split(/\s+/))
        .find(([directive]) => directive === name)
        ?.slice(1) ?? [];
    for (const host of [
      "https://googleads.g.doubleclick.net",
      "https://stats.g.doubleclick.net",
      "https://ad.doubleclick.net",
      "https://pagead2.googlesyndication.com",
    ]) {
      expect(sources("img-src")).toContain(host);
      expect(sources("connect-src")).toContain(host);
    }
  });

  it("CSP includes the configured PostHog host and a blob: worker source", async () => {
    process.env.NEXT_PUBLIC_POSTHOG_HOST = "https://eu.i.posthog.com";
    await proxy(makeNextRequest());
    const csp = mockResponseHeaders.get("Content-Security-Policy");
    // The SDK pulls the recorder/assets from sibling subdomains, and session
    // replay needs a blob: worker (which default-src 'self' would block).
    expect(csp).toContain("https://eu.i.posthog.com");
    expect(csp).toContain("https://*.posthog.com");
    expect(csp).toContain("worker-src 'self' blob:");
    delete process.env.NEXT_PUBLIC_POSTHOG_HOST;
  });

  it("survives an unparseable NEXT_PUBLIC_POSTHOG_HOST instead of 500ing", async () => {
    // This runs in middleware on every request, so a bad env value must
    // degrade to "no PostHog CSP entry", never throw.
    process.env.NEXT_PUBLIC_POSTHOG_HOST = "eu.i.posthog.com";
    await proxy(makeNextRequest());
    const csp = mockResponseHeaders.get("Content-Security-Policy");
    expect(csp).toContain("default-src 'self'");
    expect(csp).not.toContain("posthog.com");
    delete process.env.NEXT_PUBLIC_POSTHOG_HOST;
  });

  it("CSP allows Google Ads remarketing pixels on local country domains", async () => {
    await proxy(makeNextRequest());
    const csp = mockResponseHeaders.get("Content-Security-Policy");
    // CSP cannot wildcard a TLD, so these are enumerated. A few representative
    // markets, including .ba (our own region) which we caught being blocked.
    for (const host of [
      "https://www.google.de",
      "https://www.google.fr",
      "https://www.google.co.uk",
      "https://www.google.ba",
    ]) {
      expect(csp).toContain(host);
    }
  });

  it("keeps the CSP header within a sane size budget", async () => {
    await proxy(makeNextRequest());
    const csp = mockResponseHeaders.get("Content-Security-Policy") ?? "";
    // This header goes out on every page and API response. Enumerating all ~190
    // Google country domains measured at 6.7KB; the curated list is ~3.4KB.
    // If this trips, something re-inflated the allowlist — trim it rather than
    // raising the ceiling.
    expect(csp.length).toBeLessThan(4500);
  });

  it("CSP includes frame-ancestors 'none'", async () => {
    await proxy(makeNextRequest());
    const csp = mockResponseHeaders.get("Content-Security-Policy");
    expect(csp).toContain("frame-ancestors 'none'");
  });

  /**
   * The matcher used to leave Next's prefetches out (`missing`), and with them the staging gate:
   * any request carrying a `next-router-prefetch` header read a gated page in full (found 23 Nov
   * 2026, confirmed on staging). The proxy now runs on them, gates them, and stops there, so a
   * prefetch still gets no CSP, no cookie and no visit counted, as before.
   */
  describe("Next prefetches", () => {
    const VALID_STAGING_SESSION = Array.from({ length: 32 }, (_, i) =>
      i.toString(16).padStart(2, "0")
    ).join("");
    const prefetch = (url: string, header: [string, string], cookie?: string) => {
      const request = makeNextRequest(url, cookie) as unknown as { headers: Headers };
      request.headers.set(header[0], header[1]);
      return request as never;
    };

    it("are not left out by the matcher, so the staging gate meets them", async () => {
      expect(config.matcher[0]).not.toHaveProperty("missing");
      process.env.STAGING_PASSWORD = "test-staging-pw";

      await proxy(prefetch("http://localhost:3000/mira", ["next-router-prefetch", "1"]));
      expect(mockRedirect).toHaveBeenCalledWith(
        expect.objectContaining({ href: "http://localhost:3000/login?next=%2Fmira" })
      );
      mockRedirect.mockClear();
      await proxy(prefetch("http://localhost:3000/mira", ["purpose", "prefetch"]));
      expect(mockRedirect).toHaveBeenCalledTimes(1);
    });

    it("get nothing else from the proxy once through the gate: no CSP, no cookie, no visit", async () => {
      process.env.STAGING_PASSWORD = "test-staging-pw";
      await proxy(
        prefetch(
          "http://localhost:3000/survey",
          ["next-router-prefetch", "1"],
          VALID_STAGING_SESSION
        )
      );
      delete process.env.STAGING_PASSWORD;
      await proxy(prefetch("http://localhost:3000/", ["next-router-prefetch", "1"]));

      expect(mockRedirect).not.toHaveBeenCalled();
      expect(mockResponseHeaders.size).toBe(0);
      expect(mockCookiesSet).not.toHaveBeenCalled();
      expect(logger.info).not.toHaveBeenCalled();
    });

    // Review of #803 (automated security review, 28 Nov): the early return also skipped the
    // admin gate and the stripping of our internal headers. An admin path runs the whole proxy,
    // and a prefetch never passes a client's own copy of a header only this proxy may set.
    it("meet the admin gate on an admin path", async () => {
      await proxy(prefetch("http://localhost:3000/admin/ap", ["next-router-prefetch", "1"]));
      expect(mockRedirect).toHaveBeenCalledWith(
        expect.objectContaining({ href: expect.stringContaining("/admin/login") })
      );
    });

    it("never pass on a client's own copy of a header only the proxy sets", async () => {
      const request = prefetch("http://localhost:3000/", [
        "next-router-prefetch",
        "1",
      ]) as unknown as {
        headers: Headers;
      };
      for (const name of [
        "x-liq-new-visit",
        "x-liq-new-visit-utm",
        "x-liq-new-visit-offer",
        "x-liq-new-survey",
        "x-admin-email",
      ]) {
        request.headers.set(name, "spoofed");
      }
      await proxy(request as never);
      const passed = mockNextOpts.value?.request?.headers;
      expect(passed).toBeInstanceOf(Headers);
      for (const name of [
        "x-liq-new-visit",
        "x-liq-new-visit-utm",
        "x-liq-new-visit-offer",
        "x-liq-new-survey",
        "x-admin-email",
      ]) {
        expect(passed!.get(name)).toBeNull();
      }
    });
  });

  it("allows /api/health through the staging gate", async () => {
    process.env.STAGING_PASSWORD = "test-staging-pw";

    await proxy(makeNextRequest("http://localhost:3000/api/health"));

    expect(mockResponseHeaders.get("X-Frame-Options")).toBe("DENY");
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "api_request",
        path: "/api/health",
      })
    );
  });

  it("allows /api/build-info through the staging gate, so a deploy can check its commit", async () => {
    process.env.STAGING_PASSWORD = "test-staging-pw";

    await proxy(makeNextRequest("http://localhost:3000/api/build-info"));

    expect(mockRedirect).not.toHaveBeenCalled();
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "api_request",
        path: "/api/build-info",
      })
    );
  });

  it("allows /api/stripe/webhook through the staging gate", async () => {
    process.env.STAGING_PASSWORD = "test-staging-pw";

    await proxy(makeNextRequest("http://localhost:3000/api/stripe/webhook"));

    expect(mockResponseHeaders.get("X-Frame-Options")).toBe("DENY");
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "api_request",
        path: "/api/stripe/webhook",
      })
    );
  });

  it("allows /api/ses/webhook through the staging gate: SNS signs it, it carries no cookie", async () => {
    process.env.STAGING_PASSWORD = "test-staging-pw";

    await proxy(makeNextRequest("http://localhost:3000/api/ses/webhook"));

    expect(mockRedirect).not.toHaveBeenCalled();
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ type: "api_request", path: "/api/ses/webhook" })
    );
  });

  it("redirects staging-gated requests to login with the original path preserved", async () => {
    process.env.STAGING_PASSWORD = "test-staging-pw";

    await proxy(
      makeNextRequest(
        "http://localhost:3000/checkout/return?plan=full_report&session_id=cs_test_123"
      )
    );

    expect(mockRedirect).toHaveBeenCalledWith(
      expect.objectContaining({
        href: "http://localhost:3000/login?next=%2Fcheckout%2Freturn%3Fplan%3Dfull_report%26session_id%3Dcs_test_123",
      })
    );
  });

  /**
   * The staging gate must not block static media under `public/`.
   *
   * Next's image optimizer fetches the SOURCE file over HTTP before resizing.
   * That internal request carries no staging cookie, so a gated path answered it
   * with a 307 to /login and the optimizer returned `received null` — every
   * `/_next/image` URL for it 400'd. `/images/` was exempt; nothing else under
   * `public/` was, so the testimonial avatars on the report's paywall and the
   * blurred locked-chapter previews in `/report-previews/` were broken on any
   * gated build.
   */
  describe("staging gate — static media under public/", () => {
    const mediaPaths = [
      "/testimonials/dorian.jpg",
      "/report-previews/attach-card-desktop.jpg",
      "/academic/logo.png",
      "/privacy/badge.svg",
      "/couple-hero.mp4",
      "/people-in-relationships.webp",
    ];

    for (const path of mediaPaths) {
      it(`lets ${path} through without a session`, async () => {
        process.env.STAGING_PASSWORD = "test-staging-pw";
        await proxy(makeNextRequest(`http://localhost:3000${path}`));
        expect(mockRedirect).not.toHaveBeenCalled();
      });
    }

    // The gate still has to do its job: only MEDIA is exempt, not anything
    // that happens to sit in public/.
    for (const path of ["/clarity-init.js", "/AGENT_README.md", "/some-page.html", "/survey"]) {
      it(`still gates ${path}`, async () => {
        process.env.STAGING_PASSWORD = "test-staging-pw";
        await proxy(makeNextRequest(`http://localhost:3000${path}`));
        expect(mockRedirect).toHaveBeenCalledWith(
          expect.objectContaining({ href: expect.stringContaining("/login?next=") })
        );
      });
    }
  });

  // R-13: admin idle-timeout gate. The admin gate previously had no middleware
  // test coverage at all. These pin the security-critical invariant that the
  // `__admin_activity` cookie must outlive the Supabase session (maxAge 7d) so
  // the 30-min idle check can never be silently skipped by a missing cookie.
  describe("admin idle timeout (R-13)", () => {
    const adminUrl = "http://localhost:3000/admin/dashboard";

    it("re-stamps __admin_activity with a 7-day maxAge on active admin requests", async () => {
      mockGetUser.mockResolvedValue({ data: { user: { email: "ap-team@loveiq.org" } } });
      const fiveMinAgo = String(Date.now() - 5 * 60 * 1000);

      await proxy(makeNextRequest(adminUrl, undefined, undefined, undefined, fiveMinAgo));

      const activityCall = mockCookiesSet.mock.calls.find((call) => call[0] === "__admin_activity");
      expect(activityCall).toBeDefined();
      // The fix: maxAge must be 7d, NOT 1h. A 1h cookie would expire before the
      // Supabase session, letting a >1h-idle request slip past the idle check.
      expect(activityCall![2]).toEqual(
        expect.objectContaining({ httpOnly: true, maxAge: 7 * 24 * 60 * 60 })
      );
      expect(mockRedirect).not.toHaveBeenCalled();
    });

    it("forces re-auth (redirect) when the last activity is older than 30 minutes", async () => {
      mockGetUser.mockResolvedValue({ data: { user: { email: "ap-team@loveiq.org" } } });
      const fortyMinAgo = String(Date.now() - 40 * 60 * 1000);

      const res = await proxy(
        makeNextRequest(adminUrl, undefined, undefined, undefined, fortyMinAgo)
      );

      expect(mockRedirect).toHaveBeenCalledWith(
        expect.objectContaining({ href: expect.stringContaining("error=idle_timeout") })
      );
      // The stale stamp stays, so a reload is idle again rather than stampless and let in.
      expect(
        (res as unknown as { cookies: { delete: Mock } }).cookies.delete
      ).not.toHaveBeenCalled();
      expect(mockCookiesSet.mock.calls.some((call) => call[0] === "__admin_activity")).toBe(false);
    });

    it("treats a session with no activity stamp as idle (a sign-in always writes one)", async () => {
      mockGetUser.mockResolvedValue({ data: { user: { email: "ap-team@loveiq.org" } } });
      await proxy(makeNextRequest(adminUrl));
      expect(mockRedirect).toHaveBeenCalledWith(
        expect.objectContaining({ href: expect.stringContaining("error=idle_timeout") })
      );
      expect(mockCookiesSet.mock.calls.some((call) => call[0] === "__admin_activity")).toBe(false);
    });

    it("opens the admin only for the team account: another session on the site is not a sign-in", async () => {
      mockGetUser.mockResolvedValue({ data: { user: { email: "mb@loveiq.org" } } });
      const fresh = String(Date.now());
      await proxy(makeNextRequest(adminUrl, undefined, undefined, undefined, fresh));
      expect(mockRedirect).toHaveBeenCalledWith(
        expect.objectContaining({
          href: "http://localhost:3000/admin/login?next=%2Fadmin%2Fdashboard",
        })
      );
      const res = await proxy(
        makeNextRequest(
          "http://localhost:3000/api/admin/stats",
          undefined,
          undefined,
          undefined,
          fresh
        )
      );
      expect((res as unknown as { status: number }).status).toBe(401);
      expect(mockCookiesSet.mock.calls.some((call) => call[0] === "__admin_activity")).toBe(false);
    });

    it("returns 401 JSON (not a redirect) for idle /api/admin/* callers", async () => {
      mockGetUser.mockResolvedValue({ data: { user: { email: "ap-team@loveiq.org" } } });
      const fortyMinAgo = String(Date.now() - 40 * 60 * 1000);

      const res = await proxy(
        makeNextRequest(
          "http://localhost:3000/api/admin/stats",
          undefined,
          undefined,
          undefined,
          fortyMinAgo
        )
      );

      expect((res as unknown as { status: number }).status).toBe(401);
      expect(mockRedirect).not.toHaveBeenCalled();
      expect(
        (res as unknown as { cookies: { delete: Mock } }).cookies.delete
      ).not.toHaveBeenCalled();
    });
  });

  // The signed digest-image edge route lives under /api/admin/ but is fetched
  // by Slack's ANONYMOUS image proxy and self-authorizes via an HMAC signature
  // in the URL. It must bypass the admin session gate, or the funnel-digest
  // charts render as broken images (Slack gets 401). Regression guard for the
  // 2026-05-31 fix.
  /**
   * A link to an AP-Analytics view keeps its view through the sign-in: the page asked for goes
   * to /admin/login as `next`, and only ever a same-site admin path (safeAdminNext).
   */
  describe("admin sign-in keeps the page the link was for", () => {
    it("sends a signed-out visitor to the sign-in with the page as next", async () => {
      await proxy(
        makeNextRequest(
          "http://localhost:3000/admin/ap/assessment-a?period=custom&from=2026-10-01&to=2026-10-07"
        )
      );
      expect(mockRedirect).toHaveBeenCalledWith(
        expect.objectContaining({
          href: "http://localhost:3000/admin/login?next=%2Fadmin%2Fap%2Fassessment-a%3Fperiod%3Dcustom%26from%3D2026-10-01%26to%3D2026-10-07",
        })
      );
    });

    it("keeps it when the idle timeout signs the admin out", async () => {
      mockGetUser.mockResolvedValue({ data: { user: { email: "ap-team@loveiq.org" } } });
      await proxy(
        makeNextRequest(
          "http://localhost:3000/admin/ap?period=7d",
          undefined,
          undefined,
          undefined,
          String(Date.now() - 40 * 60 * 1000)
        )
      );
      expect(mockRedirect).toHaveBeenCalledWith(
        expect.objectContaining({
          href: "http://localhost:3000/admin/login?error=idle_timeout&next=%2Fadmin%2Fap%3Fperiod%3D7d",
        })
      );
    });

    it.each(["http://localhost:3000/admin//evil.com", "http://localhost:3000/admin"])(
      "sends no next for a path that is not a plain admin page: %s",
      async (url) => {
        await proxy(makeNextRequest(url));
        expect(mockRedirect).toHaveBeenCalledWith(
          expect.objectContaining({ href: "http://localhost:3000/admin/login" })
        );
      }
    );
  });

  describe("admin gate exemption: signed digest-image route", () => {
    it("lets the anonymous Slack proxy reach /api/admin/digest-image/* (not session-gated)", async () => {
      // Default mockGetUser = anonymous; the route authorizes via the URL signature.
      await proxy(
        makeNextRequest("http://localhost:3000/api/admin/digest-image/cvr-visitor-start?d=x&s=y")
      );
      expect(mockJson).not.toHaveBeenCalled(); // no 401 Unauthorized
      expect(mockRedirect).not.toHaveBeenCalled();
      expect(mockResponseHeaders.get("X-Frame-Options")).toBe("DENY"); // passed through
    });

    it("still blocks an unauthenticated non-exempt /api/admin route with 401", async () => {
      const res = await proxy(makeNextRequest("http://localhost:3000/api/admin/stats"));
      expect((res as unknown as { status: number }).status).toBe(401);
    });
  });
});

describe("proxy middleware — landing page (__liq_lv)", () => {
  beforeEach(() => {
    mockResponseHeaders.clear();
    mockNextOpts.value = null;
    mockCookiesSet.mockClear();
    delete process.env.STAGING_PASSWORD;
  });

  const landingCookieCalls = () =>
    mockCookiesSet.mock.calls.filter((c) => c[0] === "__liq_lv" || c[0] === "__Host-liq_lv");
  const variantHeader = () => mockNextOpts.value?.request?.headers?.get("x-landing-variant");
  const withCookie = (arm: string) =>
    makeNextRequest("http://localhost:3000/", undefined, undefined, undefined, undefined, arm);
  // Since round 4 ended (21 Dec 2026), the new pain-point page for every visitor.
  const PAGE = "pain_point_c";

  it("gives every visitor the new pain-point page on / and mints it as a sticky cookie", async () => {
    /**
     * Driven through crypto.getRandomValues on both sides of round 4's old coin (even bytes
     * were the video page, odd the new page), so a coin left behind fails here.
     */
    const original = globalThis.crypto.getRandomValues;
    try {
      for (const byte of [0, 1]) {
        (globalThis.crypto as { getRandomValues: (a: Uint8Array) => Uint8Array }).getRandomValues =
          (buf: Uint8Array) => {
            buf[0] = byte;
            return buf;
          };
        mockNextOpts.value = null;
        mockCookiesSet.mockClear();
        await proxy(makeNextRequest("http://localhost:3000/"));
        expect(variantHeader()).toBe(PAGE);
        const calls = landingCookieCalls();
        expect(calls).toHaveLength(1);
        expect(calls[0]![1]).toBe(PAGE);
        expect(calls[0]![2]).toEqual(
          expect.objectContaining({ path: "/", sameSite: "lax", maxAge: 60 * 60 * 24 * 365 })
        );
      }
    } finally {
      (globalThis.crypto as { getRandomValues: typeof original }).getRandomValues = original;
    }
  });

  it("honours a ?variant= override and makes it stick", async () => {
    // `video` is the test's old page, kept for checking; `pain_point` is B.
    for (const arm of ["video", "pain_point"]) {
      mockNextOpts.value = null;
      mockCookiesSet.mockClear();
      await proxy(makeNextRequest(`http://localhost:3000/?variant=${arm}`));
      expect(variantHeader()).toBe(arm);
      const calls = landingCookieCalls();
      expect(calls).toHaveLength(1);
      expect(calls[0]![1]).toBe(arm);
    }
  });

  it("still opens round 2's V1 through ?variant=white_prev, for QA", async () => {
    await proxy(makeNextRequest("http://localhost:3000/?variant=white_prev"));
    expect(variantHeader()).toBe("white_prev");
  });

  it("ignores an unknown ?variant= value", async () => {
    await proxy(makeNextRequest("http://localhost:3000/?variant=purple"));
    expect(variantHeader()).toBe(PAGE);
  });

  it("keeps a cookie that already holds the new page and does not re-set it", async () => {
    await proxy(withCookie(PAGE));
    expect(variantHeader()).toBe(PAGE);
    expect(landingCookieCalls()).toHaveLength(0);
  });

  it("re-stamps a cookie from the test or an earlier round onto the new page", async () => {
    /**
     * `video` is the one that matters now: half of round 4's visitors hold it for a year,
     * and kept sticky it would have shown them the old page after the test ended.
     * `white`, `white_prev`, `control`, `white_card`, `white_video` and B's `pain_point` are
     * earlier rounds' values.
     */
    for (const old of [
      "video",
      "white",
      "white_prev",
      "control",
      "white_card",
      "white_video",
      "pain_point",
    ]) {
      mockNextOpts.value = null;
      mockCookiesSet.mockClear();
      await proxy(withCookie(old));
      expect(variantHeader(), `a "${old}" cookie was kept`).toBe(PAGE);
      const calls = landingCookieCalls();
      expect(calls).toHaveLength(1);
      expect(calls[0]![1]).toBe(PAGE);
    }
  });

  it("serves crawlers the page every visitor gets, whatever the URL asks, and never sets a cookie", async () => {
    // One canonical rendering in the index: the page people land on, and its FAQ is the one
    // the FAQPage markup repeats (data/faqs, PFaq).
    const googlebot = "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)";
    for (const url of ["http://localhost:3000/", "http://localhost:3000/?variant=video"]) {
      mockNextOpts.value = null;
      mockCookiesSet.mockClear();
      await proxy(
        makeNextRequest(url, undefined, undefined, undefined, undefined, undefined, googlebot)
      );
      expect(variantHeader()).toBe(PAGE);
      expect(landingCookieCalls()).toHaveLength(0);
    }
  });

  it("does not touch the landing cookie or header on non-landing routes", async () => {
    await proxy(makeNextRequest("http://localhost:3000/about"));
    expect(variantHeader()).toBeFalsy();
    expect(landingCookieCalls()).toHaveLength(0);
  });
});

/**
 * "Skip the landing page" (Mark's card, from 6 Jan 2027): while its switch, `landing_skip_test`, is
 * on, a third of the people arriving on "/" get the page, a third go straight to the survey's wizard
 * and a third straight to its first question.
 */
describe("proxy: the skip-the-landing-page test", () => {
  const SITE = "https://www.loveiq.org";
  const CHROME =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/154.0.0.0 Safari/537.36";
  const TODAY = reportingDay();
  const originalCoin = globalThis.crypto.getRandomValues;

  type Load = {
    cookies?: Record<string, string>;
    /** Laid over a Chrome page load that another site led to; null takes a header away. */
    headers?: Record<string, string | null>;
    method?: string;
  };

  /** A person's page load, arriving from another site unless `headers` says otherwise. */
  function load(path = "/", { cookies = {}, headers = {}, method = "GET" }: Load = {}) {
    const url = new URL(path, SITE);
    const all = {
      "user-agent": CHROME,
      "sec-fetch-dest": "document",
      "sec-fetch-site": "cross-site",
      cookie: Object.entries(cookies)
        .map(([name, value]) => `${name}=${value}`)
        .join("; "),
      ...headers,
    };
    return {
      method,
      headers: new Headers(
        Object.entries(all).filter((entry): entry is [string, string] => !!entry[1])
      ),
      url: url.toString(),
      cookies: {
        get: (name: string) => (name in cookies ? { value: cookies[name] } : undefined),
      },
      nextUrl: { pathname: url.pathname, search: url.search, searchParams: url.searchParams },
    } as never;
  }

  /** Opens it from a clean slate and says what came back: a page, or where it was sent. */
  async function open(path?: string, how?: Load) {
    mockNextOpts.value = null;
    mockCookiesSet.mockClear();
    mockRedirect.mockClear();
    mockAfter.mockClear();
    mockRecordUniqueVisit.mockClear();
    await proxy(load(path, how));
    const [target, init] = (mockRedirect.mock.calls[0] ?? []) as unknown as [
      URL?,
      { status: number; headers: Record<string, string> }?,
    ];
    const redirect = mockRedirect.mock.results[0]?.value as { cookies: { set: Mock } } | undefined;
    const cookiesSet = (redirect?.cookies.set ?? mockCookiesSet).mock.calls as [string, string][];
    for (const [task] of mockAfter.mock.calls) await (task as () => Promise<void>)();
    const page = mockNextOpts.value as { request?: { headers?: Headers } } | null;
    return {
      sentTo: target?.toString() ?? null,
      init,
      /** The page's half, as app/page.tsx reads it. */
      page: page?.request?.headers?.get("x-landing-variant") ?? null,
      /** The new cookies' values. */
      cookies: Object.fromEntries(cookiesSet.map(([name, value]) => [name, value])),
      /** The visit the page's layout writes, and the one written here. */
      layoutVisit: page?.request?.headers?.get("x-liq-new-visit") ?? null,
      visits: mockRecordUniqueVisit.mock.calls as unknown[][],
      surveyView: page?.request?.headers?.get("x-liq-new-survey") ?? null,
    };
  }

  /** The next draws land here: 0 shows the page, 1 skips it, 2 skips the wizard too, 3 is 0 again. */
  function coinLands(draw: number) {
    (globalThis.crypto as { getRandomValues: (a: Uint32Array) => Uint32Array }).getRandomValues = (
      buf
    ) => buf.fill(draw);
  }

  beforeEach(() => {
    delete process.env.STAGING_PASSWORD;
    __resetSystemFlagsCacheForTests({ landing_skip_test: true });
    coinLands(1);
  });

  afterEach(() => {
    (globalThis.crypto as { getRandomValues: typeof originalCoin }).getRandomValues = originalCoin;
    __resetSystemFlagsCacheForTests();
  });

  it("deals each arrival one of the three versions by a crypto draw, a third each", async () => {
    // Every third number is the same version, over the whole range the draw comes from.
    for (const draw of [0, 3, 4_294_967_295]) {
      coinLands(draw);
      const shown = await open("/");
      expect(shown.sentTo, String(draw)).toBeNull();
      expect(shown.page, String(draw)).toBe("lp_shown");
      expect(shown.cookies["__liq_lv"], String(draw)).toBe("lp_shown");
    }
    for (const draw of [1, 4, 4_294_967_293]) {
      coinLands(draw);
      const skipped = await open("/");
      expect(skipped.sentTo, String(draw)).toBe(`${SITE}/survey?lp=skipped`);
      expect(skipped.cookies["__liq_lv"], String(draw)).toBe("lp_skipped");
    }
    for (const draw of [2, 5, 4_294_967_294]) {
      coinLands(draw);
      const wizardToo = await open("/");
      expect(wizardToo.sentTo, String(draw)).toBe(`${SITE}/survey?lp=skipped`);
      expect(wizardToo.cookies["__liq_lv"], String(draw)).toBe("lp_wizard_skipped");
    }
  });

  it("sends the version that skips the wizard too by every rule of the one that keeps it", async () => {
    const held = { __liq_lv: "lp_wizard_skipped" };
    // Kept by the browser that holds it, sent on with its tags, its visit counted once, as its own.
    coinLands(0);
    const kept = await open("/?gclid=Cj0abc", { cookies: held });
    expect(kept.sentTo).toBe(`${SITE}/survey?gclid=Cj0abc&lp=skipped`);
    expect(kept.init?.status).toBe(307);
    expect(kept.cookies["__liq_lv"]).toBeUndefined();
    expect(kept.visits.map(([version]) => version)).toEqual(["lp_wizard_skipped"]);
    // A click inside our site still reaches the page, and our own checks.
    for (const how of [
      { headers: { "sec-fetch-site": "same-origin" } },
      { cookies: { loveiq_probe: "1" } },
    ] satisfies Load[]) {
      const inside = await open("/", { ...how, cookies: { ...how.cookies, ...held } });
      expect(inside.sentTo).toBeNull();
      expect(inside.page).toBe("lp_wizard_skipped");
    }
    // The survey it lands on is its own, and no second visit.
    const survey = await open("/survey?lp=skipped", { cookies: { ...held, liq_dv: TODAY } });
    expect(survey.layoutVisit).toBeNull();
    expect(survey.surveyView).toBe("lp_wizard_skipped");
    // The test over, it goes back to the page everyone gets.
    __resetSystemFlagsCacheForTests({ landing_skip_test: false });
    const over = await open("/", { cookies: held });
    expect(over.sentTo).toBeNull();
    expect(over.page).toBe("pain_point_c");
    expect(over.cookies["__liq_lv"]).toBe("pain_point_c");
    // And its link opens it with the switch off too, from anywhere.
    const link = await open("/?variant=lp_wizard_skipped", {
      headers: { "sec-fetch-site": "same-origin" },
    });
    expect(link.sentTo).toBe(`${SITE}/survey?variant=lp_wizard_skipped&lp=skipped`);
    expect(link.cookies["__liq_lv"]).toBe("lp_wizard_skipped");
  });

  it("keeps the half a browser holds, whatever the coin says", async () => {
    coinLands(1);
    const shown = await open("/", { cookies: { __liq_lv: "lp_shown" } });
    expect(shown.page).toBe("lp_shown");
    expect(shown.cookies["__liq_lv"]).toBeUndefined();
    coinLands(0);
    const skipped = await open("/", { cookies: { __liq_lv: "lp_skipped" } });
    expect(skipped.sentTo).toBe(`${SITE}/survey?lp=skipped`);
    expect(skipped.cookies["__liq_lv"]).toBeUndefined();
  });

  it("deals again to a browser holding an earlier test's page", async () => {
    // Everyone since 21 Dec 2026 holds `pain_point_c` for a year: kept, no returning visitor
    // would ever be in this test.
    for (const old of ["pain_point_c", "video", "white"]) {
      const { sentTo, cookies } = await open("/", { cookies: { __liq_lv: old } });
      expect(sentTo, old).toBe(`${SITE}/survey?lp=skipped`);
      expect(cookies["__liq_lv"], old).toBe("lp_skipped");
    }
  });

  it("sends the skipped half on for now only, with the ad's tags and click ids", async () => {
    const { sentTo, init } = await open(
      "/?utm_source=google&utm_campaign=skip_test&gclid=Cj0K-abc_1&gbraid=0AAA"
    );
    expect(sentTo).toBe(
      `${SITE}/survey?utm_source=google&utm_campaign=skip_test&gclid=Cj0K-abc_1&gbraid=0AAA&lp=skipped`
    );
    // Temporary and never stored: the test ends, and the page is everyone's again.
    expect(init?.status).toBe(307);
    expect(init?.headers["Cache-Control"]).toBe("private, no-store");
  });

  it("changes nothing while the switch is off", async () => {
    __resetSystemFlagsCacheForTests({ landing_skip_test: false });
    for (const held of [undefined, "lp_shown", "lp_skipped", "pain_point_c"]) {
      const { sentTo, page, cookies } = await open("/", {
        cookies: held ? { __liq_lv: held } : {},
      });
      expect(sentTo, held).toBeNull();
      expect(page, held).toBe("pain_point_c");
      // The test over, a half's cookie goes back to the page everyone gets.
      expect(cookies["__liq_lv"], held).toBe(held === "pain_point_c" ? undefined : "pain_point_c");
    }
  });

  it("counts a switch it can't read as off", async () => {
    process.env.SUPABASE_URL = "https://flags.test";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "service-key";
    __resetSystemFlagsCacheForTests();
    let reads = 0;
    server.use(
      http.get("https://flags.test/rest/v1/system_flags", () => {
        reads++;
        return HttpResponse.error();
      })
    );
    try {
      const { sentTo, page } = await open("/", { cookies: { __liq_lv: "lp_skipped" } });
      expect(reads).toBe(1);
      expect(sentTo).toBeNull();
      expect(page).toBe("pain_point_c");
    } finally {
      delete process.env.SUPABASE_URL;
      delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    }
  });

  // Our logo, "Return to site", a preview and our own checks must reach the page, or nobody in the
  // skipped half could ever see it.
  const NOT_ARRIVING: [string, Load][] = [
    ["a click inside our site", { headers: { "sec-fetch-site": "same-origin" } }],
    ["a click from our other addresses", { headers: { "sec-fetch-site": "same-site" } }],
    // iPhone Safari marks every reload `none`, as it does a typed address.
    [
      "an iPhone's reload of the page one of ours led to",
      { headers: { "sec-fetch-site": "none", referer: `${SITE}/about` } },
    ],
    ["a page Next loads by itself", { headers: { "sec-fetch-dest": "empty" } }],
    ["a browser's preview", { headers: { "sec-purpose": "prefetch;prerender" } }],
    ["our own checks", { cookies: { loveiq_probe: "1" } }],
    ["a HEAD request", { method: "HEAD" }],
    [
      "a click inside our site on an iPhone before iOS 16.4",
      {
        headers: {
          "user-agent":
            "Mozilla/5.0 (iPhone; CPU iPhone OS 16_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.3 Mobile/15E148 Safari/604.1",
          accept: "text/html,application/xhtml+xml",
          "sec-fetch-dest": null,
          "sec-fetch-site": null,
          referer: `${SITE}/survey?lp=skipped`,
        },
      },
    ],
  ];

  it.each(NOT_ARRIVING)("shows the page to %s, and leaves the half as it is", async (_, how) => {
    const held = await open("/", { ...how, cookies: { ...how.cookies, __liq_lv: "lp_skipped" } });
    expect(held.sentTo).toBeNull();
    expect(held.page).toBe("lp_skipped");
    expect(held.cookies["__liq_lv"]).toBeUndefined();
    // Nobody who isn't arriving is dealt a half.
    const none = await open("/", how);
    expect(none.sentTo).toBeNull();
    expect(none.page).toBe("pain_point_c");
  });

  it("still takes a typed address, Google and an ad for arrivals", async () => {
    const google = { referer: "https://www.google.com/" };
    for (const [path, headers] of [
      ["/", { "sec-fetch-site": "none" }],
      ["/", google],
      ["/?gclid=Cj0K-abc_1", google],
      ["/?gclid=Cj0K-abc_1", {}],
    ] as const) {
      const { sentTo } = await open(path, { headers });
      expect(sentTo, `${path} ${JSON.stringify(headers)}`).toContain(`${SITE}/survey?`);
    }
  });

  it("keeps the page a browser came back to, however it loads it again", async () => {
    // The survey's logo and "Return to site" lead here. Firefox's reload repeats the site that first
    // led to us, and Safari's Back (after another page) names none: each looks like an arrival.
    for (const site of ["cross-site", "none"]) {
      const how = { headers: { "sec-fetch-site": site } };
      for (const version of ["lp_skipped", "lp_wizard_skipped"]) {
        const back = await open(SKIPPED_WAY_BACK, { ...how, cookies: { __liq_lv: version } });
        expect(back.sentTo, site).toBeNull();
        expect(back.page, site).toBe(version);
        expect(back.cookies["__liq_lv"], site).toBeUndefined();
      }
      // Someone they send that address to sees the page too, in neither half.
      const friend = await open(SKIPPED_WAY_BACK, how);
      expect(friend.sentTo, site).toBeNull();
      expect(friend.page, site).toBe("pain_point_c");
    }
  });

  it("sends an iPhone before iOS 16.4 on too when another site led to us", async () => {
    // It sends no fetch metadata, so its referrer says where it comes from.
    const [, how] = NOT_ARRIVING.at(-1)!;
    for (const referer of ["https://www.google.com/", null]) {
      const { sentTo } = await open("/", { headers: { ...how.headers, referer } });
      expect(sentTo, String(referer)).toBe(`${SITE}/survey?lp=skipped`);
    }
  });

  it("always shows robots the page, whatever they hold or ask for", async () => {
    // The survey is hidden from search: sent there, Google could drop our home page.
    const googlebot = "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)";
    for (const path of ["/", "/?variant=lp_skipped"]) {
      const { sentTo, page, cookies } = await open(path, {
        headers: { "user-agent": googlebot },
        cookies: { __liq_lv: "lp_skipped" },
      });
      expect(sentTo, path).toBeNull();
      expect(page, path).toBe("pain_point_c");
      expect(cookies["__liq_lv"], path).toBeUndefined();
    }
  });

  it("opens either half through ?variant=, with the switch off too", async () => {
    __resetSystemFlagsCacheForTests({ landing_skip_test: false });
    const skipped = await open("/?variant=lp_skipped", {
      headers: { "sec-fetch-site": "same-origin" },
    });
    expect(skipped.sentTo).toBe(`${SITE}/survey?variant=lp_skipped&lp=skipped`);
    expect(skipped.cookies["__liq_lv"]).toBe("lp_skipped");
    const shown = await open("/?variant=lp_shown", { cookies: { __liq_lv: "lp_skipped" } });
    expect(shown.sentTo).toBeNull();
    expect(shown.page).toBe("lp_shown");
    expect(shown.cookies["__liq_lv"]).toBe("lp_shown");
  });

  it("counts one visit for each half, by the same rules", async () => {
    const from = {
      headers: { referer: "https://www.google.com/", "cloudfront-viewer-country": "DE" },
    };
    const path = "/?gclid=Cj0abc&utm_campaign=skip_test";
    // The skipped half opens no page here, so no layout writes its visit: the proxy does.
    const skipped = await open(path, from);
    expect(skipped.layoutVisit).toBeNull();
    expect(skipped.visits).toEqual([
      [
        "lp_skipped",
        "google",
        undefined,
        expect.objectContaining({
          ref: "www.google.com",
          campaign: "skip_test",
          country: "DE",
        }),
      ],
    ]);
    expect(skipped.cookies["liq_dv"]).toBe(TODAY);
    coinLands(0);
    const shown = await open(path, from);
    expect(shown.layoutVisit).toBe("lp_shown");
    expect(shown.visits).toEqual([]);
    expect(shown.cookies["liq_dv"]).toBe(TODAY);
  });

  it("counts a second arrival the same day in neither half", async () => {
    const { sentTo, visits, cookies } = await open("/", {
      cookies: { __liq_lv: "lp_skipped", liq_dv: TODAY },
    });
    expect(sentTo).toBe(`${SITE}/survey?lp=skipped`);
    expect(visits).toEqual([]);
    expect(cookies["liq_dv"]).toBeUndefined();
  });

  it("counts the survey they land on under their half, and no second visit", async () => {
    const { layoutVisit, surveyView, cookies } = await open("/survey?lp=skipped", {
      cookies: { __liq_lv: "lp_skipped", liq_dv: TODAY },
    });
    expect(layoutVisit).toBeNull();
    expect(surveyView).toBe("lp_skipped");
    expect(cookies["liq_ds"]).toBe(TODAY);
  });

  it("counts a browser that keeps no cookies once, on the way in", async () => {
    // Over half of what we count on "/" is machines, which keep none. Counted again on the survey,
    // each would add a visit no half owns, and a survey view.
    expect((await open("/")).visits).toHaveLength(1);
    const survey = await open("/survey?lp=skipped");
    expect(survey.layoutVisit).toBeNull();
    expect(survey.surveyView).toBeNull();
    expect(survey.cookies["liq_dv"]).toBeUndefined();
    expect(survey.cookies["liq_ds"]).toBeUndefined();
    // The survey opened any other way still counts, as before.
    const direct = await open("/survey");
    expect(direct.layoutVisit).toBe("unknown");
    expect(direct.surveyView).toBe("unknown");
  });
});

describe("proxy — consent-independent daily unique-visit count", () => {
  beforeEach(() => {
    mockResponseHeaders.clear();
    mockNextOpts.value = null;
    mockCookiesSet.mockClear();
    delete process.env.STAGING_PASSWORD;
  });

  function makeVisitRequest(
    opts: {
      path?: string;
      method?: string;
      dest?: string | null;
      accept?: string;
      ua?: string;
      secPurpose?: string;
      liqDv?: string;
      liqDs?: string;
      cookie?: string;
      referer?: string;
    } = {}
  ) {
    const url = `http://localhost:3000${opts.path ?? "/"}`;
    const headers = new Headers();
    headers.set("user-agent", opts.ua ?? "TestAgent/1.0");
    if (opts.dest !== null) headers.set("sec-fetch-dest", opts.dest ?? "document");
    if (opts.accept) headers.set("accept", opts.accept);
    if (opts.secPurpose) headers.set("sec-purpose", opts.secPurpose);
    if (opts.cookie) headers.set("cookie", opts.cookie);
    if (opts.referer) headers.set("referer", opts.referer);
    return {
      method: opts.method ?? "GET",
      headers,
      url,
      cookies: {
        get: (n: string) => {
          if (n === "liq_dv" && opts.liqDv) return { value: opts.liqDv };
          if (n === "liq_ds" && opts.liqDs) return { value: opts.liqDs };
          return undefined;
        },
      },
      nextUrl: {
        pathname: new URL(url).pathname,
        search: "",
        searchParams: new URL(url).searchParams,
      },
    } as never;
  }

  it("counts a fresh document GET on a public page", () => {
    expect(shouldCountVisit(makeVisitRequest({ dest: "document" }))).toBe(true);
  });

  // Real page loads only (13 Dec 2026): about half of the visits counted in the 30 days to
  // 11 Dec were scanners, file fetches and scripts, not people.
  const HTML = "text/html,application/xhtml+xml";
  const SAFARI_16_3 =
    "Mozilla/5.0 (iPhone; CPU iPhone OS 16_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.3 Mobile/15E148 Safari/604.1";
  const CHROME =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/154.0.0.0 Safari/537.36";

  it("reads Accept: text/html only for Safari before 16.4, which sends no sec-fetch-dest", () => {
    const oldMac =
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/15.6 Safari/605.1.15";
    for (const ua of [SAFARI_16_3, oldMac])
      expect(shouldCountVisit(makeVisitRequest({ dest: null, accept: HTML, ua })), ua).toBe(true);
    expect(shouldCountVisit(makeVisitRequest({ dest: null, accept: "*/*", ua: SAFARI_16_3 }))).toBe(
      false
    );
  });

  it("reads Accept: text/html for any browser on an iPhone or iPad before iOS 16.4: all are WebKit", () => {
    // Apps' own views name no Safari (Instagram, Facebook, TikTok); Chrome and Edge on an iPhone
    // are WebKit too. None sends fetch metadata before iOS 16.4 (round 4, 13 Dec 2026).
    for (const ua of [
      "Mozilla/5.0 (iPhone; CPU iPhone OS 15_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 243.1.0.14.111 (iPhone13,3; iOS 15_5; en_US; en-US; scale=3.00; 1170x2532; 382468104)",
      "Mozilla/5.0 (iPhone; CPU iPhone OS 16_1_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/20B110 [FBAN/FBIOS;FBDV/iPhone12,1;FBMD/iPhone;FBSN/iOS;FBSV/16.1.2;FBSS/2;FBID/phone;FBLC/de_DE;FBOP/5]",
      "Mozilla/5.0 (iPhone; CPU iPhone OS 15_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 musical_ly_25.1.1 JsSdk/2.0 NetType/WIFI Channel/App Store ByteLocale/en Region/US",
      "Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) EdgiOS/120.0.2210.150 Version/16.0 Mobile/15E148 Safari/604.1",
      "Mozilla/5.0 (iPhone; CPU iPhone OS 16_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/112.0.5615.46 Mobile/15E148 Safari/604.1",
      "Mozilla/5.0 (iPad; CPU OS 15_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148",
    ])
      expect(shouldCountVisit(makeVisitRequest({ dest: null, accept: HTML, ua })), ua).toBe(true);
    // From 16.4 they name their page load, so a bare Accept is a script's.
    expect(
      shouldCountVisit(
        makeVisitRequest({
          dest: null,
          accept: HTML,
          ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 16_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/112.0.5615.46 Mobile/15E148 Safari/604.1",
        })
      )
    ).toBe(false);
  });

  it("does not count a script that only asks for HTML, whatever browser it names", () => {
    for (const ua of [
      "TestAgent/1.0",
      "python-requests/2.32.3",
      "Go-http-client/1.1",
      CHROME,
      "Mozilla/5.0 (iPhone; CPU iPhone OS 16_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.4 Mobile/15E148 Safari/604.1",
      // Android's web view writes Version/4.0, but it is Chrome.
      "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/120.0.0.0 Mobile Safari/537.36",
      // An app's own view on iOS 16.4 or later sends fetch metadata, as Safari does.
      "Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/21C62 Instagram 312.0.0.32.112 (iPhone14,5; iOS 17_2; en_US; en; scale=3.00; 1170x2532; 556079525)",
    ])
      expect(shouldCountVisit(makeVisitRequest({ dest: null, accept: HTML, ua })), ua).toBe(false);
    // The same browser counts when it names its page load.
    expect(shouldCountVisit(makeVisitRequest({ ua: CHROME }))).toBe(true);
    expect(
      shouldCountSurveyView(makeVisitRequest({ path: "/survey", dest: null, accept: HTML }))
    ).toBe(false);
  });

  it("does not count the Libido Blueprint: another site's visitor, counted by its own steps", () => {
    for (const path of ["/libido-blueprint", "/libido-blueprint/report/abc123"])
      expect(shouldCountVisit(makeVisitRequest({ path })), path).toBe(false);
  });

  it("does not count a file: no page's path holds a dot", () => {
    for (const path of [
      "/.env",
      "/wp-login.php",
      "/favicon.ico",
      "/sitemap.xml",
      "/llms.txt",
      "/.git/config",
      "/.well-known/security.txt",
      "/wp-content/plugins/x.y/readme",
    ])
      expect(shouldCountVisit(makeVisitRequest({ path })), path).toBe(false);
    for (const path of [
      "/",
      "/glossary/aftercare",
      "/report/rpt_abcdefghij0123456789",
      "/mira/guide",
    ])
      expect(shouldCountVisit(makeVisitRequest({ path })), path).toBe(true);
  });

  it("does not count a fetch that names one of our redirect domains as its referrer", () => {
    // No browser does: those domains only answer with a redirect to www (infra/lib/config.ts).
    const domains = stageConfig("prod", "000000000000").redirectDomains;
    expect(domains).toContain("loveiq.de");
    // The proxy's copy is infra's list, all of it (the app's build can't import infra).
    expect([...REDIRECT_DOMAINS].sort()).toEqual([...domains].sort());
    for (const d of domains)
      for (const referer of [`https://${d}/`, `http://${d.toUpperCase()}`])
        expect(shouldCountVisit(makeVisitRequest({ referer })), referer).toBe(false);
    // The fetch seen on 12 Dec 2026: an old iPhone's name, no fetch metadata, a domain of ours.
    expect(
      shouldCountVisit(
        makeVisitRequest({
          dest: null,
          accept: HTML,
          referer: "http://tryloveiq.com",
          ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 13_2_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/13.0.3 Mobile/15E148 Safari/604.1",
        })
      )
    ).toBe(false);
    for (const referer of [
      "https://www.google.com/",
      "https://www.loveiq.org/glossary",
      "https://chatgpt.com/",
      "not an address",
    ])
      expect(shouldCountVisit(makeVisitRequest({ referer })), referer).toBe(true);
  });

  it("ignores non-GET / api / admin / jarvis / login / _next / bots / prefetch / non-document", () => {
    expect(shouldCountVisit(makeVisitRequest({ method: "POST" }))).toBe(false);
    expect(shouldCountVisit(makeVisitRequest({ path: "/api/contact" }))).toBe(false);
    // Pay to start's email link renders no page, so it writes no visit row: counting it
    // would spend the day's visit on nothing and leave the survey it leads to uncounted.
    expect(shouldCountVisit(makeVisitRequest({ path: "/sexual-archetype/continue" }))).toBe(false);
    expect(shouldCountVisit(makeVisitRequest({ path: "/sexual-archetype" }))).toBe(true);
    expect(shouldCountVisit(makeVisitRequest({ path: "/admin/x" }))).toBe(false);
    // The team's Jarvis sign-in page is not a visitor.
    expect(shouldCountVisit(makeVisitRequest({ path: "/jarvis/connect" }))).toBe(false);
    expect(shouldCountVisit(makeVisitRequest({ path: "/login" }))).toBe(false);
    expect(shouldCountVisit(makeVisitRequest({ path: "/_next/data/x.json" }))).toBe(false);
    expect(shouldCountVisit(makeVisitRequest({ ua: "Googlebot/2.1" }))).toBe(false);
    expect(shouldCountVisit(makeVisitRequest({ secPurpose: "prefetch" }))).toBe(false);
    expect(shouldCountVisit(makeVisitRequest({ dest: "image" }))).toBe(false);
    expect(shouldCountVisit(makeVisitRequest({ dest: null, accept: "application/json" }))).toBe(
      false
    );
  });

  it("a probe's open is neither a visit nor a survey-page view", () => {
    // Our own site checks set loveiq_probe=1 (scripts/probes/staging-cookie.mjs).
    const probe = "cookieyes-consent=x; loveiq_probe=1";
    expect(shouldCountVisit(makeVisitRequest({ cookie: probe }))).toBe(false);
    expect(shouldCountSurveyView(makeVisitRequest({ path: "/survey", cookie: probe }))).toBe(false);
    // Only that exact cookie: a look-alike is a visitor.
    expect(shouldCountVisit(makeVisitRequest({ cookie: "not_loveiq_probe=1" }))).toBe(true);
    expect(shouldCountVisit(makeVisitRequest({ cookie: "loveiq_probe=10" }))).toBe(true);
  });

  it("counts a survey-page view by the same rules as a visit", () => {
    expect(shouldCountSurveyView(makeVisitRequest({ path: "/survey" }))).toBe(true);
    // Every exclusion that applies to a visit applies here too — it delegates.
    expect(shouldCountSurveyView(makeVisitRequest({ path: "/survey", method: "POST" }))).toBe(
      false
    );
    expect(shouldCountSurveyView(makeVisitRequest({ path: "/survey", ua: "Googlebot/2.1" }))).toBe(
      false
    );
    expect(
      shouldCountSurveyView(makeVisitRequest({ path: "/survey", secPurpose: "prefetch" }))
    ).toBe(false);
    // And it is the survey page only.
    expect(shouldCountSurveyView(makeVisitRequest({ path: "/" }))).toBe(false);
    expect(shouldCountSurveyView(makeVisitRequest({ path: "/glossary" }))).toBe(false);
  });

  it("flags x-liq-new-survey and sets liq_ds on a fresh daily survey view", async () => {
    /**
     * The consent-independent sibling of x-liq-new-visit. The browser-posted
     * `survey_engine_mount` needs the __liq_vid cookie, which is only minted
     * after someone accepts — so /admin was reading a consent gap as people
     * bouncing. This path does not depend on consent at all.
     */
    await proxy(makeVisitRequest({ path: "/survey", dest: "document" }));
    /**
     * "unknown", not "white". The arm is only resolved on "/", and /survey is
     * exactly the entry path that used to inflate white's denominator by
     * defaulting — a first-time visitor arriving straight on the survey has no
     * arm, and saying so is the point. Same rule as x-liq-new-visit.
     */
    expect(mockNextOpts.value?.request?.headers?.get("x-liq-new-survey")).toBe("unknown");
    const set = mockCookiesSet.mock.calls.find((c) => c[0] === "liq_ds");
    expect(set, "liq_ds must be set so the next view today is not counted again").toBeDefined();
    expect(set![2]).toEqual(
      expect.objectContaining({ httpOnly: true, sameSite: "lax", path: "/" })
    );
  });

  it("carries a sticky landing arm onto the survey view when there is one", async () => {
    const req = makeVisitRequest({ path: "/survey", dest: "document" });
    (req as unknown as { cookies: { get: (n: string) => { value: string } | undefined } }).cookies =
      {
        get: (n: string) => (n === "__liq_lv" ? { value: "white_prev" } : undefined),
      };
    mockNextOpts.value = null;
    await proxy(req);
    expect(mockNextOpts.value?.request?.headers?.get("x-liq-new-survey")).toBe("white_prev");
  });

  it("does not flag a second survey view on the same day", async () => {
    const today = new Date().toLocaleDateString("en-CA", { timeZone: "Europe/Berlin" });
    mockNextOpts.value = null;
    mockCookiesSet.mockClear();
    await proxy(makeVisitRequest({ path: "/survey", dest: "document", liqDs: today }));
    expect(mockNextOpts.value?.request?.headers?.get("x-liq-new-survey")).toBeNull();
    expect(mockCookiesSet.mock.calls.find((c) => c[0] === "liq_ds")).toBeUndefined();
  });

  it("never lets a client claim the survey flag", async () => {
    // The header is copied from inbound request headers, so an echoed one would
    // otherwise let any caller manufacture survey starts. Same guard as its
    // two siblings.
    const req = makeVisitRequest({ path: "/glossary", dest: "document" });
    (req as unknown as { headers: Headers }).headers.set("x-liq-new-survey", "white");
    mockNextOpts.value = null;
    await proxy(req);
    expect(mockNextOpts.value?.request?.headers?.get("x-liq-new-survey")).toBeNull();
  });

  it("flags x-liq-new-visit (with the arm) + sets the liq_dv cookie on a fresh daily document visit", async () => {
    await proxy(makeVisitRequest({ dest: "document" }));
    // The visit is tagged with the arm this same request was assigned on "/".
    const visitArm = mockNextOpts.value?.request?.headers?.get("x-liq-new-visit");
    expect(["video", "pain_point_c"]).toContain(visitArm);
    expect(visitArm).toBe(mockNextOpts.value?.request?.headers?.get("x-landing-variant"));
    const dvCall = mockCookiesSet.mock.calls.find((c) => c[0] === "liq_dv");
    expect(dvCall).toBeDefined();
    expect(dvCall![2]).toEqual(
      expect.objectContaining({ httpOnly: true, sameSite: "lax", path: "/" })
    );
  });

  it("carries the white arm in x-liq-new-visit when ?variant=white", async () => {
    await proxy(makeVisitRequest({ path: "/?variant=white", dest: "document" }));
    expect(mockNextOpts.value?.request?.headers?.get("x-liq-new-visit")).toBe("white");
  });

  it("carries the video arm in x-liq-new-visit when ?variant=white_video", async () => {
    await proxy(makeVisitRequest({ path: "/?variant=white_video", dest: "document" }));
    expect(mockNextOpts.value?.request?.headers?.get("x-liq-new-visit")).toBe("white_video");
  });

  it("labels a visit to the pay-to-start pages pay_to_start, never an arm", async () => {
    for (const path of ["/sexual-archetype", "/sexual-archetype/checkout"]) {
      const req = makeVisitRequest({ path, dest: "document" });
      // A browser that saw the landing before: its arm must not be credited.
      (
        req as unknown as { cookies: { get: (n: string) => { value: string } | undefined } }
      ).cookies = { get: (n: string) => (n === "__liq_lv" ? { value: "white_video" } : undefined) };
      mockNextOpts.value = null;
      await proxy(req);
      expect(mockNextOpts.value?.request?.headers?.get("x-liq-new-visit")).toBe("pay_to_start");
    }
    expect(isPayToStartPage("/sexual-archetype")).toBe(true);
    expect(isPayToStartPage("/sexual-archetype/continue")).toBe(true);
    expect(isPayToStartPage("/sexual-archetypes")).toBe(false);
    expect(isPayToStartPage("/survey")).toBe(false);
  });

  it("tells the two pay-to-start pages apart in the visit's offer, and no other visit has one", async () => {
    const cases: Array<[string, string | null]> = [
      ["/sexual-archetype", "full"],
      ["/sexual-archetype/initial", "pre"],
      ["/sexual-archetype/initial?gclid=abc", "pre"],
      // The status page Stripe returns buyers to names the EUR 1.99 offer in its address.
      ["/sexual-archetype/checkout?session_id=cs_1&offer=pre", "pre"],
      ["/sexual-archetype/checkout?session_id=cs_1", "full"],
      ["/", null],
      ["/survey", null],
    ];
    for (const [path, offer] of cases) {
      mockNextOpts.value = null;
      await proxy(makeVisitRequest({ path, dest: "document" }));
      expect(mockNextOpts.value?.request?.headers?.get("x-liq-new-visit-offer"), path).toBe(offer);
    }
    expect(payToStartOfferOf("/sexual-archetype/initial/", null)).toBe("pre");
    // Only the status page reads `offer`: on the full offer's page it changes nothing.
    expect(payToStartOfferOf("/sexual-archetype", "pre")).toBe("full");
  });

  it("never lets a client claim a visit's offer", async () => {
    // Copied from the inbound headers like its siblings: an echoed one must not reach the row.
    for (const path of ["/", "/sexual-archetype"]) {
      const req = makeVisitRequest({ path, dest: "document" });
      (req as unknown as { headers: Headers }).headers.set("x-liq-new-visit-offer", "pre");
      mockNextOpts.value = null;
      await proxy(req);
      expect(mockNextOpts.value?.request?.headers?.get("x-liq-new-visit-offer"), path).toBe(
        path === "/" ? null : "full"
      );
    }
  });

  it("labels the survey a pay-to-start buyer opens pay_to_start", async () => {
    const req = makeVisitRequest({ path: "/survey", dest: "document" });
    (req as unknown as { headers: Headers }).headers.set(
      "cookie",
      `__liq_lv=white_card; __liq_pp=rpp_${"a".repeat(32)}`
    );
    (req as unknown as { cookies: { get: (n: string) => { value: string } | undefined } }).cookies =
      {
        get: (n: string) => (n === "__liq_lv" ? { value: "white_card" } : undefined),
      };
    mockNextOpts.value = null;
    await proxy(req);
    expect(mockNextOpts.value?.request?.headers?.get("x-liq-new-survey")).toBe("pay_to_start");
  });

  it("tags a new visit with the referring site and the campaign's medium and name", async () => {
    const req = makeVisitRequest({
      path: "/?utm_source=Google&utm_medium=CPC&utm_campaign=Brand%20Search",
      dest: "document",
    });
    (req as unknown as { headers: Headers }).headers.set("referer", "https://www.google.com/");
    mockNextOpts.value = null;
    await proxy(req);
    const headers = mockNextOpts.value?.request?.headers;
    expect(headers?.get("x-liq-new-visit-ref")).toBe("www.google.com");
    expect(headers?.get("x-liq-new-visit-medium")).toBe("cpc");
    expect(headers?.get("x-liq-new-visit-campaign")).toBe("brand search");
  });

  it("tags an untagged visit from ChatGPT with its site, and nothing else", async () => {
    // ChatGPT's links carried no tag from 7 to 14 Oct: the referrer is what's left to tell.
    const req = makeVisitRequest({ path: "/glossary/desire", dest: "document" });
    (req as unknown as { headers: Headers }).headers.set("referer", "https://chatgpt.com/");
    mockNextOpts.value = null;
    await proxy(req);
    const headers = mockNextOpts.value?.request?.headers;
    expect(headers?.get("x-liq-new-visit-ref")).toBe("chatgpt.com");
    expect(headers?.get("x-liq-new-visit-utm")).toBeNull();
    expect(headers?.get("x-liq-new-visit-medium")).toBeNull();
    expect(headers?.get("x-liq-new-visit-campaign")).toBeNull();
  });

  it("gives a click from our own pages no referrer", async () => {
    const req = makeVisitRequest({ path: "/survey", dest: "document" });
    (req as unknown as { headers: Headers }).headers.set(
      "referer",
      "https://www.loveiq.org/glossary"
    );
    mockNextOpts.value = null;
    await proxy(req);
    expect(mockNextOpts.value?.request?.headers?.get("x-liq-new-visit-ref")).toBeNull();
  });

  it("never lets a client claim a visit's tags", async () => {
    // Copied from the inbound headers like the visit's other headers: an echoed one, on a
    // request that is no new visit, must not reach the root layout's writer.
    const req = makeVisitRequest({ dest: "document", liqDv: reportingDay() });
    for (const name of [
      "x-liq-new-visit-ref",
      "x-liq-new-visit-medium",
      "x-liq-new-visit-campaign",
    ]) {
      (req as unknown as { headers: Headers }).headers.set(name, "spoofed.example");
    }
    mockNextOpts.value = null;
    await proxy(req);
    const headers = mockNextOpts.value?.request?.headers;
    expect(headers?.get("x-liq-new-visit-ref")).toBeNull();
    expect(headers?.get("x-liq-new-visit-medium")).toBeNull();
    expect(headers?.get("x-liq-new-visit-campaign")).toBeNull();
  });

  it("does NOT flag/set when liq_dv already equals today (deduped)", async () => {
    // MUST be the Europe/Berlin reporting day, not UTC. proxy.ts dedupes against
    // `reportingDay()` so the cookie matches the funnel_event row; a UTC date here
    // agrees for 22 hours and disagrees during the offset window, so this test
    // failed only between 00:00 and 02:00 Berlin — a nightly CI flake.
    const today = reportingDay();
    await proxy(makeVisitRequest({ dest: "document", liqDv: today }));
    expect(mockNextOpts.value?.request?.headers?.get("x-liq-new-visit")).toBeFalsy();
    expect(mockCookiesSet.mock.calls.find((c) => c[0] === "liq_dv")).toBeUndefined();
  });
});

/**
 * The consent banner asks `directory.cookieyes.com/api/v1/ip` which region the visitor is
 * in, and CSP host matching is EXACT — listing `cookieyes.com` does not cover a subdomain.
 * That call was refused on every page load, verified on a production report page:
 * "Refused to connect", then `TypeError: Failed to fetch` inside banner.js. Without a
 * region the banner cannot distinguish a GDPR visitor from a CCPA one, and this site's
 * traffic is overwhelmingly US.
 */
describe("CSP — the cookie banner is our own", () => {
  it("lets no consent-banner vendor load, connect or frame anything", async () => {
    // CookieYes was replaced by shared/ui/consent/ConsentBanner.tsx on 4 Dec 2026; a host
    // left in the CSP would be a door nothing uses.
    await proxy(makeNextRequest());
    const csp = mockResponseHeaders.get("Content-Security-Policy") ?? "";
    expect(csp).toContain("connect-src");
    expect(csp).not.toMatch(/cookieyes/i);
  });
});

/**
 * Pages this middleware touches say Cross-Origin-Resource-Policy: same-origin, and
 * browsers enforce that on <img>: served from the site root, the email logo drew as a
 * broken image inside Outlook on the web (2026-10-04). Static media has said
 * `cross-origin` since 2026-10-07, but the logo stays on a path the middleware skips
 * so no future header change can break every email at once.
 */
describe("the email logo stays outside the middleware", () => {
  const runsOn = (path: string) => new RegExp(`^${config.matcher[0]!.source}$`).test(path);

  it("serves the logo every email draws from a path the middleware skips", () => {
    const src = /<img src="([^"]+)"/.exec(renderBrandHeader("https://www.loveiq.org"))?.[1];
    expect(src).toBeDefined();
    expect(runsOn(new URL(src!).pathname)).toBe(false);
  });

  it("would catch the old logo, which sat at the site root", () => {
    expect(runsOn("/apple-touch-icon.png")).toBe(true);
  });
});

/**
 * A browser plays a video in many byte-range requests. Run through the middleware, each
 * one would pay for CSP headers, the CSRF cookie and the staging gate on a static file.
 */
describe("the landing hero video stays outside the middleware", () => {
  const runsOn = (path: string) => new RegExp(`^${config.matcher[0]!.source}$`).test(path);

  it("serves everything under /videos/ without running the middleware", () => {
    expect(runsOn("/videos/white/emma-intro.96705e65.mp4")).toBe(false);
  });

  it("still runs on a video at the site root, so the exclusion is the folder, not the type", () => {
    expect(runsOn("/couple-hero.mp4")).toBe(true);
  });
});

/**
 * A short link's code is answered before anything else the middleware does, so its own
 * request is never a counted visit: the tagged landing page it redirects to is.
 */
describe("short links", () => {
  const MILA_DM = { influencer: "mila", platform: "tiktok", placement: "dm" };

  function shortLinkRequest(
    path: string,
    opts: { ua?: string; method?: string; cookie?: string; purpose?: string } = {}
  ) {
    const request = makeNextRequest(
      `https://www.loveiq.org${path}`,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      opts.ua
    ) as unknown as {
      method: string;
      headers: Headers;
    };
    if (opts.method) request.method = opts.method;
    if (opts.cookie) request.headers.set("cookie", opts.cookie);
    if (opts.purpose) request.headers.set("sec-purpose", opts.purpose);
    return request as never;
  }

  beforeEach(() => {
    mockRedirect.mockClear();
    mockFollowShortLink.mockReset();
    mockFollowShortLink.mockResolvedValue(MILA_DM);
  });

  it("redirects a person's click to the tagged landing page and counts it", async () => {
    await proxy(shortLinkRequest("/K3X9P2A"));
    expect(mockFollowShortLink).toHaveBeenCalledWith("k3x9p2a", true, false);
    expect(mockRedirect).toHaveBeenCalledTimes(1);
    const [target, init] = mockRedirect.mock.calls[0] as unknown as [
      URL,
      { status: number; headers: Record<string, string> },
    ];
    expect(target.toString()).toBe(
      "https://www.loveiq.org/?utm_source=tiktok&utm_medium=social&utm_campaign=ai_mila&utm_content=dm&utm_term=k3x9p2a"
    );
    expect(init.status).toBe(307);
    expect(init.headers["Cache-Control"]).toBe("private, no-store");
  });

  it("follows a link preview, a HEAD, a prefetch and our own probe without counting them", async () => {
    await proxy(
      shortLinkRequest("/k3x9p2a", { ua: "facebookexternalhit/1.1 Facebot Twitterbot/1.0" })
    );
    await proxy(shortLinkRequest("/k3x9p2a", { ua: "Mozilla/5.0 (compatible; Bytespider)" }));
    await proxy(shortLinkRequest("/k3x9p2a", { method: "HEAD" }));
    await proxy(shortLinkRequest("/k3x9p2a", { cookie: "loveiq_probe=1" }));
    await proxy(shortLinkRequest("/k3x9p2a", { purpose: "prefetch;prerender" }));
    expect(mockFollowShortLink.mock.calls).toEqual([
      ["k3x9p2a", false, false],
      ["k3x9p2a", false, false],
      ["k3x9p2a", false, false],
      ["k3x9p2a", false, false],
      ["k3x9p2a", false, false],
    ]);
    expect(mockRedirect).toHaveBeenCalledTimes(5);
  });

  it("counts a teammate's click, marked as the team's, so AP can leave it out", async () => {
    await proxy(shortLinkRequest("/k3x9p2a", { cookie: "a=1; loveiq_team=1" }));
    expect(mockFollowShortLink).toHaveBeenCalledWith("k3x9p2a", true, true);
    expect(mockRedirect).toHaveBeenCalledTimes(1);
  });

  it("counts a click from TikTok's in-app browser", async () => {
    await proxy(
      shortLinkRequest("/k3x9p2a", {
        ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 musical_ly_37.4.0 JsSdk/2.0 NetType/WIFI Channel/App Store ByteLocale/en Region/US",
      })
    );
    expect(mockFollowShortLink).toHaveBeenCalledWith("k3x9p2a", true, false);
  });

  it("lets a code nobody created fall through to the page, like any unknown path", async () => {
    mockFollowShortLink.mockResolvedValue(null);
    await proxy(shortLinkRequest("/k3x9p2a"));
    expect(mockRedirect).not.toHaveBeenCalled();
    // The page's own handling ran: NextResponse.next() with the security headers set.
    expect(mockNextOpts.value).not.toBeNull();
    expect(mockResponseHeaders.get("Content-Security-Policy")).toBeTruthy();
  });

  it("still sends people to the landing page, untagged, when the database fails", async () => {
    mockFollowShortLink.mockRejectedValue(new Error("short_link lookup failed (503)"));
    await proxy(shortLinkRequest("/k3x9p2a?fbclid=IwAR0"));
    const [target, init] = mockRedirect.mock.calls[0] as unknown as [URL, { status: number }];
    expect(target.toString()).toBe("https://www.loveiq.org/?fbclid=IwAR0");
    expect(init.status).toBe(307);
    expect(logger.warn).toHaveBeenCalled();
  });

  it("keeps a click id the platform added, and the link's own tags over any it came with", async () => {
    await proxy(shortLinkRequest("/k3x9p2a?fbclid=IwAR0&utm_source=other&ttclid=E.C.P"));
    const [target] = mockRedirect.mock.calls[0] as unknown as [URL];
    expect(target.searchParams.get("fbclid")).toBe("IwAR0");
    expect(target.searchParams.get("ttclid")).toBe("E.C.P");
    expect(target.searchParams.getAll("utm_source")).toEqual(["tiktok"]);
    expect(target.searchParams.get("utm_term")).toBe("k3x9p2a");
  });

  it("never looks up a page, nor a write to a code's path", async () => {
    await proxy(shortLinkRequest("/imprint"));
    await proxy(shortLinkRequest("/cookies"));
    await proxy(shortLinkRequest("/"));
    await proxy(shortLinkRequest("/k3x9p2a", { method: "POST" }));
    expect(mockFollowShortLink).not.toHaveBeenCalled();
  });
});

/** The cookies set with the redirect. */
const cookieSet = () =>
  (mockRedirect.mock.results[0]!.value as { cookies: { set: ReturnType<typeof vi.fn> } }).cookies
    .set;

/**
 * Decision 10 (22 Nov 2026): Mira's email links carry a signed token that stands for the person.
 * It must never stay in a page's address, where PostHog, GA4 and Clarity read it.
 */
describe("Mira's email links", () => {
  beforeEach(() => {
    mockRedirect.mockClear();
    mockNextOpts.value = null;
  });

  it("moves the token into an httpOnly cookie for its own page, and opens the page without it", async () => {
    for (const path of ["/mira/session/stop", "/mira/nudges", "/mira/journal/reminder"]) {
      mockRedirect.mockClear();
      mockNextOpts.value = null;
      const res = await proxy(makeNextRequest(`https://www.loveiq.org${path}?t=abc-123.sig_456`));
      expect(mockRedirect, path).toHaveBeenCalledTimes(1);
      // The redirect is the answer: the page itself never renders with the token in its address.
      expect(res, path).toBe(mockRedirect.mock.results[0]!.value);
      expect(mockNextOpts.value, path).toBeNull();
      const [target, init] = mockRedirect.mock.calls[0] as unknown as [
        URL,
        { status: number; headers: Record<string, string> },
      ];
      expect(target.toString()).toBe(`https://www.loveiq.org${path}`);
      expect(init.status).toBe(307);
      expect(init.headers["Cache-Control"]).toBe("private, no-store");
      expect(cookieSet()).toHaveBeenCalledWith("mira_link", "abc-123.sig_456", {
        httpOnly: true,
        secure: false, // NODE_ENV=test; production sets it
        sameSite: "lax", // the link is opened from a mail app: a Strict cookie wouldn't come along
        path,
        maxAge: 3600,
      });
    }
  });

  it("keeps the link's other parameters, and every page without a token is left alone", async () => {
    await proxy(makeNextRequest("https://www.loveiq.org/mira/nudges?utm_source=email&t=x.y"));
    const [target] = mockRedirect.mock.calls[0] as unknown as [URL];
    expect(target.toString()).toBe("https://www.loveiq.org/mira/nudges?utm_source=email");

    mockRedirect.mockClear();
    for (const url of [
      "https://www.loveiq.org/mira/nudges",
      "https://www.loveiq.org/mira?t=x.y",
      "https://www.loveiq.org/mira/journal?t=x.y",
      "https://www.loveiq.org/api/mira/nudges/unsubscribe?t=x.y",
    ]) {
      await proxy(makeNextRequest(url));
    }
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("caps what it keeps, so a pasted wall of text can't fill the cookie", async () => {
    await proxy(makeNextRequest(`https://www.loveiq.org/mira/nudges?t=${"a".repeat(5000)}`));
    expect(cookieSet().mock.calls[0]![1]).toHaveLength(200);
  });
});

/**
 * "What held you back?", the Libido Blueprint's last email: each of its answers is a link, `?r=`. What
 * kept a person from paying is for us and PostHog alone, and Google Analytics and Clarity read the
 * address as they start.
 */
describe("the answers in the Libido Blueprint's last email", () => {
  const WHY = `/libido-blueprint/report/${"B".repeat(32)}/why`;
  const TAGS = "utm_source=email&utm_medium=nurture&utm_campaign=libido_what_held_you_back";
  /** As it reaches Next on AWS, which builds the address from where it listens. */
  const visit = (address: string) => {
    const request = makeNextRequest(`https://0.0.0.0:3000${address}`);
    (request as { headers: Headers }).headers.set("host", "appliedpsychometrics.org");
    return proxy(request);
  };

  beforeEach(() => {
    mockRedirect.mockClear();
    mockCookiesSet.mockClear();
    mockAfter.mockClear();
    mockResponseHeaders.clear();
    mockNextOpts.value = null;
  });

  it("leave the address before the page opens, for a cookie that page alone gets", async () => {
    const stores = vi.spyOn(globalThis, "fetch");
    expect(await visit(`${WHY}?r=too_expensive&${TAGS}`)).toBe(mockRedirect.mock.results[0]!.value);
    expect(mockNextOpts.value).toBeNull();
    const [target, init] = mockRedirect.mock.calls[0] as unknown as [URL, object];
    expect(target.href).toBe(`https://appliedpsychometrics.org${WHY}?${TAGS}`);
    expect(init).toEqual({ status: 307, headers: { "Cache-Control": "private, no-store" } });
    expect(cookieSet().mock.calls).toEqual([
      [
        "lb_answer",
        "too_expensive",
        { httpOnly: true, secure: false, sameSite: "lax", path: WHY, maxAge: 3600 },
      ],
    ]);
    // Mail scanners open every link.
    expect(stores).not.toHaveBeenCalled();
    expect(mockAfter).not.toHaveBeenCalled();
    stores.mockRestore();
  });

  it("are kept only when they are one of the eight", async () => {
    for (const r of [
      "",
      "Too_expensive",
      "constructor",
      "other%3B%20Path%3D%2F",
      "x".repeat(5000),
    ]) {
      mockRedirect.mockClear();
      await visit(`${WHY}?r=${r}&${TAGS}`);
      expect((mockRedirect.mock.calls[0]![0] as URL).search, r).toBe(`?${TAGS}`);
      expect(cookieSet(), r).not.toHaveBeenCalled();
    }
  });

  it("then find a page with all its headers and cookies, and move on no other page", async () => {
    await visit(`${WHY}?${TAGS}`);
    expect(mockResponseHeaders.get("Content-Security-Policy")).toContain("default-src 'self'");
    expect(mockCookiesSet.mock.calls.map(([name]) => name)).toContain("__csrf");
    for (const other of [WHY.replace("/why", "?r=other"), `${WHY}/x?r=other`, "/why?r=other"])
      await visit(other);
    expect(mockRedirect).not.toHaveBeenCalled();
  });
});

/**
 * Pay to start is retired (27 Nov 2026). While its switch is off, a visitor to either offer's
 * page goes to the free survey, answered before the visit is counted; a buyer's ways back stay.
 * The switch is read from a stand-in PostgREST, as production reads it.
 */
describe("pay to start, retired", () => {
  const DB = "https://flags.test";
  const OFFER_PAGES = ["/sexual-archetype", "/sexual-archetype/initial"];
  let switchReads = 0;

  /** system_flags as PostgREST answers for the switch: its row, or no answer at all. */
  function switchIs(state: "on" | "off" | "unreadable") {
    server.use(
      http.get(`${DB}/rest/v1/system_flags`, ({ request }) => {
        if (new URL(request.url).searchParams.get("key") !== "eq.pay_to_start_checkout") {
          return HttpResponse.json([]);
        }
        switchReads++;
        return state === "unreadable"
          ? HttpResponse.error()
          : HttpResponse.json([{ enabled: state === "on" }]);
      })
    );
  }

  /** A person's page load: a document GET, which the visit count would count. */
  function visit(path: string) {
    const request = makeNextRequest(`https://www.loveiq.org${path}`) as unknown as {
      headers: Headers;
    };
    request.headers.set("sec-fetch-dest", "document");
    return request as never;
  }

  beforeEach(() => {
    process.env.SUPABASE_URL = DB;
    process.env.SUPABASE_SERVICE_ROLE_KEY = "service-key";
    __resetSystemFlagsCacheForTests();
    switchReads = 0;
    mockRedirect.mockClear();
    mockCookiesSet.mockClear();
    mockNextOpts.value = null;
  });

  afterEach(() => {
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    __resetSystemFlagsCacheForTests();
  });

  it("sends a visitor to the free survey while the switch is off, with the address's parameters", async () => {
    switchIs("off");
    for (const page of OFFER_PAGES) {
      mockRedirect.mockClear();
      await proxy(visit(`${page}?utm_source=google&utm_campaign=pts&gclid=Cj0abc`));
      expect(mockRedirect, page).toHaveBeenCalledTimes(1);
      const [target, init] = mockRedirect.mock.calls[0] as unknown as [
        URL,
        { status: number; headers: Record<string, string> },
      ];
      expect(target.toString(), page).toBe(
        "https://www.loveiq.org/survey?utm_source=google&utm_campaign=pts&gclid=Cj0abc"
      );
      // Temporary and never stored: the switch can come back.
      expect(init.status).toBe(307);
      expect(init.headers["Cache-Control"]).toBe("private, no-store");
    }
    // Answered before the visit is counted: the survey it lands on is the day's visit.
    expect(mockNextOpts.value).toBeNull();
    expect(mockCookiesSet.mock.calls.find((c) => c[0] === "liq_dv")).toBeUndefined();
  });

  it("shows both pages as before while the switch is on", async () => {
    switchIs("on");
    for (const page of OFFER_PAGES) {
      mockNextOpts.value = null;
      await proxy(visit(`${page}?utm_source=google`));
      // The page's own handling ran, its visit labelled pay_to_start as before.
      expect(mockNextOpts.value?.request?.headers?.get("x-liq-new-visit"), page).toBe(
        "pay_to_start"
      );
    }
    expect(switchReads).toBe(1);
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("keeps a buyer's ways back while the switch is off", async () => {
    switchIs("off");
    for (const path of [
      // The continue link explaining why it could not open the survey, on either offer's page.
      "/sexual-archetype?continue=invalid",
      "/sexual-archetype/initial?continue=refunded&utm_campaign=pts_s2",
      "/sexual-archetype?continue=used",
      // The status page Stripe returns to, and the continue link itself.
      "/sexual-archetype/checkout?session_id=cs_test_e2eAbcdefghijKLMN&offer=pre",
      `/sexual-archetype/continue?t=rpp_${"a".repeat(32)}`,
    ]) {
      mockNextOpts.value = null;
      await proxy(visit(path));
      expect(mockNextOpts.value, path).not.toBeNull();
    }
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("shows the page as before when the switch can't be read", async () => {
    switchIs("unreadable");
    await proxy(visit("/sexual-archetype"));
    expect(switchReads).toBe(1);
    expect(mockRedirect).not.toHaveBeenCalled();
    expect(mockNextOpts.value?.request?.headers?.get("x-liq-new-visit")).toBe("pay_to_start");
  });
});

describe("proxy: an AI robot's fetch is counted per page and day", () => {
  const GPTBOT =
    "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; GPTBot/1.1; +https://openai.com/gptbot";
  const CLAUDE_USER =
    "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Claude-User/1.0; +Claude-User@anthropic.com)";
  const CHROME =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

  function robotRequest(path: string, userAgent: string, method = "GET") {
    const req = makeNextRequest(
      `http://localhost:3000${path}`,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      userAgent
    );
    return { ...(req as object), method } as never;
  }

  /** Runs what the proxy left for after the response, as Next does. */
  async function runAfter(): Promise<void> {
    for (const [task] of mockAfter.mock.calls) await (task as () => Promise<void>)();
  }

  beforeEach(() => {
    mockAfter.mockClear();
    mockRecordAiRobotFetch.mockClear();
    delete process.env.STAGING_PASSWORD;
  });

  it("counts the page a robot fetched, after the response", async () => {
    await proxy(robotRequest("/glossary/attachment-style", GPTBOT));
    expect(mockAfter).toHaveBeenCalledTimes(1);
    expect(mockRecordAiRobotFetch).not.toHaveBeenCalled();
    await runAfter();
    expect(mockRecordAiRobotFetch).toHaveBeenCalledWith("GPTBot", "/glossary/attachment-style");
  });

  it("counts the files AI tools read first: llms.txt, robots.txt and the sitemap", async () => {
    for (const path of ["/llms.txt", "/robots.txt", "/sitemap.xml"]) {
      await proxy(robotRequest(path, GPTBOT));
    }
    await runAfter();
    expect(mockRecordAiRobotFetch.mock.calls.map((c) => (c as unknown[])[1])).toEqual([
      "/llms.txt",
      "/robots.txt",
      "/sitemap.xml",
    ]);
  });

  it("counts a report link under /report/* only, never its token", async () => {
    await proxy(robotRequest("/report/3f9c2a7b1e5d4c8a", CLAUDE_USER));
    await runAfter();
    expect(mockRecordAiRobotFetch).toHaveBeenCalledWith("Claude-User", "/report/*");
  });

  it("counts nothing for a person, a search engine, the API or a HEAD", async () => {
    await proxy(robotRequest("/glossary/desire", CHROME));
    await proxy(
      robotRequest("/", "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)")
    );
    await proxy(robotRequest("/api/health", GPTBOT));
    await proxy(robotRequest("/glossary/desire", GPTBOT, "HEAD"));
    expect(mockAfter).not.toHaveBeenCalled();
  });

  it("is never a visit, whatever it fetched", async () => {
    // A page load a person's would be counted for: only the robot's user agent differs.
    const req = robotRequest("/", CLAUDE_USER);
    (req as unknown as { headers: Headers }).headers.set("sec-fetch-dest", "document");
    mockNextOpts.value = null;
    await proxy(req);
    expect(mockNextOpts.value?.request?.headers?.get("x-liq-new-visit")).toBeFalsy();
    expect(shouldCountVisit(req)).toBe(false);
  });
});
