const fs = require("fs");
const path = require("path");
const withBundleAnalyzer = require("@next/bundle-analyzer")({
  enabled: process.env.ANALYZE === "true",
});

/**
 * Tracing globs for these packages and every package they need, found as Node finds them: for
 * code a worker thread loads from node_modules at run time, which the bundler never sees.
 */
function packageFiles(names, from = __dirname, seen = new Set()) {
  for (const name of names) {
    let dir = null;
    for (let at = from; !dir; at = path.dirname(at)) {
      const candidate = path.join(at, "node_modules", name);
      if (fs.existsSync(path.join(candidate, "package.json"))) dir = candidate;
      else if (at === path.dirname(at)) break;
    }
    if (!dir || seen.has(dir)) continue;
    seen.add(dir);
    const { dependencies = {} } = JSON.parse(
      fs.readFileSync(path.join(dir, "package.json"), "utf8")
    );
    packageFiles(Object.keys(dependencies), dir, seen);
  }
  return [...seen].map((dir) => `./${path.relative(__dirname, dir)}/**`);
}

/** @type {import('next').NextConfig} */
const nextConfig = {
  transpilePackages: ["lenis"],
  poweredByHeader: false,
  /**
   * Container hosting (AWS move, Nov 2026): the Docker build sets NEXT_OUTPUT=standalone, so the
   * image runs `node server.js` with only the files the server traced. Unset on Vercel, which
   * builds its own output, so nothing changes there.
   */
  output: process.env.NEXT_OUTPUT === "standalone" ? "standalone" : undefined,
  /**
   * One build id per commit, so every container of a deploy (and both colours of a blue/green
   * swap) agrees on it. Null on Vercel, where no commit SHA is passed, keeps Next's own id.
   */
  generateBuildId: async () => process.env.NEXT_PUBLIC_COMMIT_SHA || null,
  /**
   * CI's browser-test builds skip Next's own type check (31 of their 61 s, 28 Nov 2026): the
   * same commit's Lint job runs `tsc --noEmit` and its Build job checks every type. Only the
   * E2E job sets E2E_SKIP_TYPECHECK; every other build, Vercel's included, checks types.
   */
  typescript: { ignoreBuildErrors: process.env.E2E_SKIP_TYPECHECK === "1" },
  /**
   * Publish browser source maps so production stack traces are readable.
   *
   * Without these, every frame PostHog captures resolves to a minified name —
   * `z`, `sK`, `sa` — against a hashed chunk, and each one is annotated
   * "Could not find sourcemap for source url". That message is PostHog already
   * TRYING to fetch a map from the asset URL: its docs only require an upload
   * step "if your source maps are not publicly hosted". Serving them is
   * therefore the whole fix — no posthog-cli, no CI secret, no API key.
   *
   * This costs nothing in exposure: the repository is public, so the
   * unminified source is already readable on GitHub. Maps are fetched on
   * demand by devtools and by PostHog's backend, never by a visitor's page
   * load, so there is no effect on what users download.
   */
  /**
   * `show_page` reads committed screenshots off disk rather than over HTTP.
   *
   * Next only bundles what a route IMPORTS, so `public/` is served to browsers but is not
   * on the filesystem a serverless function sees. The first version fetched them from the
   * site's own origin instead, which meant the tool depended on NEXT_PUBLIC_SITE_URL --
   * and that is `http://localhost:3000` in local env, so every local run threw against a
   * dead server, while a preview deployment would have read production's copy rather than
   * its own. Tracing the files in removes the network hop and the ambiguity together: each
   * deployment reads the screenshots it was built with.
   */
  outputFileTracingIncludes: {
    "/api/mcp": ["./public/page-shots/**"],
    // The job-description reader runs unpdf and mammoth in a worker thread (app/api/novutalent/jd).
    "/api/novutalent/jd": packageFiles(["unpdf", "mammoth"]),
  },

  productionBrowserSourceMaps: true,
  // `next dev` appends a managed block with its own H1 to CLAUDE.md whenever it
  // detects an AI coding agent. Two H1s fail markdownlint, so the pre-push hook
  // then rejects the push -- and this repo is worked in by coding agents daily.
  // The block's one useful point (Next 16 differs from training data; read
  // node_modules/next/dist/docs/) is written into CLAUDE.md by hand instead, so
  // nothing is lost and no external tool edits our curated doc.
  agentRules: false,
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "images.unsplash.com",
      },
    ],
  },
  compiler: {
    // Remove console.log in production
    removeConsole: process.env.NODE_ENV === "production" ? { exclude: ["error", "warn"] } : false,
  },
  async redirects() {
    return [
      // /waitlist was retired — keep external links working by sending them into the survey funnel.
      { source: "/waitlist", destination: "/survey", permanent: true },
      // The admin is AP-Analytics only since 16 Oct 2026: its front page and the old pages'
      // links (bookmarks, old Slack messages) land on the AP Dashboard. Not permanent, so a
      // browser does not remember it if a page comes back.
      { source: "/admin", destination: "/admin/ap", permanent: false },
      {
        source:
          "/admin/:page(analytics|answers|explorer|funnels|journey|submissions|survey-status)/:rest*",
        destination: "/admin/ap",
        permanent: false,
      },
      // The Libido Blueprint lives on the company's site, which this app also serves
      // (shared/env/company-site.ts). Not permanent, so no browser stops asking us.
      {
        source: "/libido-blueprint/:path*",
        has: [{ type: "host", value: "www.loveiq.org" }],
        destination: "https://appliedpsychometrics.org/libido-blueprint/:path*",
        permanent: false,
      },
      // Merged duplicate glossary terms → the kept term (features/glossary/glossary-redirects.constants.js).
      ...require("./features/glossary/glossary-redirects.constants.js").glossaryRedirects(),
    ];
  },
  /**
   * Serve PostHog from our own origin so ad blockers do not match it on hostname.
   *
   * The path is kept in ONE place — `shared/analytics/posthog-proxy.ts` — and asserted
   * against these rules by `features/analytics/tests/posthog-proxy.test.ts`, because the
   * browser's `api_host` and this rewrite silently disagreeing would send every event into
   * a 404 with nothing logged anywhere.
   *
   * ORDER MATTERS. PostHog serves its JS from a DIFFERENT host (`eu-assets`) than its API
   * (`eu.i`), so `/static/` has to be matched before the catch-all or the bundles are
   * fetched from the ingestion host and 404.
   */
  /**
   * Next normalises a trailing slash with a 308 BEFORE any rewrite is considered —
   * `beforeFiles` included, verified on a preview deployment. Several PostHog endpoints
   * end in a slash (`/i/v0/e/`, `/e/`, `/s/`), so with the default behaviour every capture
   * POST is answered with a redirect instead of being forwarded, and a 308 on a POST is
   * the quiet kind of broken: some clients re-POST, some drop the body, posthog-js reports
   * nothing either way.
   *
   * Turning the automatic redirect off is global, so `proxy.ts` now performs the identical
   * redirect itself for every path EXCEPT the proxy — see `stripTrailingSlash` there.
   * Net effect on pages: none. `/about/` still 308s to `/about`, which production does
   * today and which the sitemap and canonicals assume.
   */
  skipTrailingSlashRedirect: true,
  async rewrites() {
    const {
      POSTHOG_PROXY_PATH,
      POSTHOG_UPSTREAM_API,
      POSTHOG_UPSTREAM_ASSETS,
    } = require("./shared/analytics/posthog-proxy.constants.js");
    /**
     * `beforeFiles`, NOT a plain array.
     *
     * A plain array is `afterFiles`, which Next evaluates AFTER its automatic
     * trailing-slash redirect. Several PostHog endpoints end in a slash — `/i/v0/e/`,
     * `/e/`, `/s/` — so `afterFiles` had Next answer the capture POST with a 308 to the
     * slashless path. Measured on a preview deployment: `POST /relay/i/v0/e/` → 308,
     * while the same body sent straight to PostHog → 200. A 308 on a POST is the quiet
     * kind of broken: some clients re-POST, some drop the body, and posthog-js reports
     * nothing either way, so events would have gone missing with every test still green.
     *
     * PostHog's own docs solve this with `skipTrailingSlashRedirect: true`, which is a
     * GLOBAL switch — it would also stop `/about/` redirecting to `/about` on a marketing
     * site that relies on that today (verified: production 308s it). `beforeFiles` fixes
     * only the proxy path and leaves every page's URL behaviour exactly as it was.
     */
    return {
      beforeFiles: [
        {
          source: `${POSTHOG_PROXY_PATH}/static/:path*`,
          destination: `${POSTHOG_UPSTREAM_ASSETS}/static/:path*`,
        },
        {
          // The remote-config bundle. It is an ASSET despite not living under /static/,
          // and unproxied production fetches it from the asset host — verified by running
          // a browser against www.loveiq.org and reading the request log. The catch-all
          // below would send it to the ingestion host instead: still a 200, but off the
          // CDN and no longer the same request production makes.
          source: `${POSTHOG_PROXY_PATH}/array/:path*`,
          destination: `${POSTHOG_UPSTREAM_ASSETS}/array/:path*`,
        },
        {
          source: `${POSTHOG_PROXY_PATH}/:path*`,
          destination: `${POSTHOG_UPSTREAM_API}/:path*`,
        },
      ],
    };
  },
  // Cache headers for static public assets (security headers are in proxy.ts)
  async headers() {
    return [
      {
        // Videos — long cache, immutable (filenames change when content changes)
        source: "/:path*.mp4",
        headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
      },
      {
        // Images — long cache
        source: "/:path*.{jpg,jpeg,png,webp,gif,avif}",
        headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
      },
      {
        // SVGs — long cache
        source: "/:path*.svg",
        headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
      },
      {
        // Self-hosted fonts (app/fonts.css). Content-hashed names, so a new font is a new
        // file; the same caching next/font gave them under /_next/static. Readable from any
        // origin: the newsletter emails load them (features/newsletter/emails/kit.ts), and
        // Chromium- and Firefox-based mail apps refuse a cross-origin font without CORS.
        source: "/fonts/:path*.woff2",
        headers: [
          { key: "Cache-Control", value: "public, max-age=31536000, immutable" },
          { key: "Access-Control-Allow-Origin", value: "*" },
        ],
      },
    ];
  },
};

module.exports = withBundleAnalyzer(nextConfig);
