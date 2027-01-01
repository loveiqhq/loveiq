/**
 * What the production mirror captures: every screen and state a customer can see on
 * www.loveiq.org, one Claude Design canvas per journey step.
 *
 * A screen: { canvas, group (a row on the canvas), id (stable, kebab-case), title, path (on the
 * site, or a file:// page), devices (default phone + desktop), consent ("reject" | "accept" |
 * "unanswered"), probe (false drops the probe cookie, for what it hides, e.g. the report tour),
 * mode ("page" = whole page, "viewport" = one screen), cookies, local / session (storage seeded
 * before the app runs), stubs ([{path, method, status, json, delayMs}] answered inside the page),
 * serve ({path: async url => ({status, body})} answered from this machine), setup(page, h) (clicks
 * to reach the state), expect (text that proves the state was reached) }.
 *
 * Only what production serves goes in: a switch that is off or a test arm that has ended stays
 * out until it is live. Edit this list when a release adds, changes or retires a screen.
 */
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

/** Phone = an iPhone 15-class screen, desktop = a common laptop. */
export const DEVICES = {
  /** An email at the width of a desktop mail client's reading pane. */
  mail: {
    label: "Mail client",
    viewport: { width: 720, height: 900 },
    deviceScaleFactor: 1,
    isMobile: false,
    hasTouch: false,
  },
  /** An email on a phone: 390 px wide, never the 980 px layout a page without a viewport tag gets. */
  mailphone: {
    label: "Phone",
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: false,
    hasTouch: false,
  },
  phone: {
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    userAgent:
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1",
  },
  desktop: {
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
    isMobile: false,
    hasTouch: false,
    userAgent:
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36",
  },
};

const day = (iso) => (iso ? iso.slice(0, 10) : "");
const now = () => new Date().toISOString();
/** "Now" at page load, not when this file loads: a long run would make a "sent moments ago" submit stale. */
const NOW = "@@NOW@@";
const outArg = process.argv.indexOf("--out");
const OUT = resolve(outArg > 0 ? process.argv[outArg + 1] : "tmp/production-mirror");

const readme = (what, extra) => (metas, release) => {
  const at = metas
    .map((m) => m.capturedAt)
    .sort()
    .pop();
  return [
    "Production mirror · " + what,
    "What customers see on www.loveiq.org, captured " +
      day(at) +
      (release ? " from release " + release.slice(0, 9) : "") +
      ".",
    "Don't edit here. Duplicate a board into your own canvas to design on it.",
    "Engineering refreshes it after each release (skill: loveiq-design-artifacts).",
    "Sample data, never a real person's. Videos and embeds show as stills; long pages are split into parts.",
    extra,
  ]
    .filter(Boolean)
    .join("\n");
};

/** The sample account's cookies and storage, from MIRROR_STAGING_STATE (a Playwright storage state). */
function signedIn() {
  const file = process.env.MIRROR_STAGING_STATE;
  if (!file) return {};
  const state = JSON.parse(readFileSync(file, "utf8"));
  const site = state.origins.find((o) => o.origin === "https://staging.loveiq.org");
  return {
    cookies: state.cookies,
    local: Object.fromEntries((site?.localStorage || []).map((x) => [x.name, x.value])),
  };
}

export const CANVASES = {
  landing: {
    title: "Landing page / Production mirror / Live",
    url: "https://claude.ai/artifact/1YC5MmYAiLvD6B2zNbEzSR",
    slug: "045ae1d5-b1b1-4ec0-9555-405857b96bce",
    readme: readme("landing page"),
  },
  survey: {
    title: "Survey / Production mirror / Live",
    url: "https://claude.ai/artifact/SstJ5eenBjZqDVvsgwZa6J",
    slug: "d18f442f-7c4b-46aa-bfb4-136102641d97",
    readme: readme("survey"),
  },
  paywall: {
    title: "Paywall & funnels / Production mirror / Live",
    url: "https://claude.ai/artifact/MVFNQ5EF7n33wPzwjDoHd3",
    slug: "a5e87434-80aa-4400-853e-aa71f0f5789a",
    readme: readme("price gate and checkout"),
  },
  report: {
    title: "Report / Production mirror / Live",
    url: "https://claude.ai/artifact/LSZs32MBpNF9ekLCVHcuSa",
    slug: "9d6f7b2b-560b-4295-a284-d7d05ffe0c53",
    readme: readme("report"),
  },
  guides: {
    title: "Guides / Production mirror / Live",
    url: "https://claude.ai/artifact/Xcb8WyWKDvz44sv36DKopN",
    slug: "f7ea3990-9e71-46dc-8160-19e5583443e3",
    readme: readme("guides"),
  },
  mira: {
    title: "Mira / Production mirror / Live",
    url: "https://claude.ai/artifact/3FAh3VWtmVLUxMRumAzjuY",
    slug: "122ca97a-0d24-4878-8130-2840b9ac82c7",
    readme: readme(
      "Mira",
      "Signed-in boards are copied from staging (the same Mira code, a sample account) and refreshed by hand."
    ),
  },
  emails: {
    title: "Emails / Production mirror / Live",
    url: "https://claude.ai/artifact/46EqP4ZHL2U1bd8TqUA9Jm",
    slug: "1906a911-9101-4e07-9a05-e7075309133e",
    readme: readme("emails"),
  },
  website: {
    title: "Website / Production mirror / Live",
    url: "https://claude.ai/artifact/L4P4tdRnuLXxXs3wLcTyGQ",
    slug: "9a567715-19a7-467a-b8a9-91137608effd",
    readme: readme("website pages"),
  },
};

/* ---------- survey: the two live versions (test #14), forced by the session id ---------- */
const S2 = { arm: "survey2", sid: "11111111-2222-4333-8444-000000000008", name: "Survey 2.0" };
const V = { arm: "variant", sid: "11111111-2222-4333-8444-000000000000", name: "today's survey" };
const draft = (a, index) => ({
  answers: {},
  currentIndex: index,
  startedAt: now(),
  prefilled: [],
  orderArm: a.arm,
});
const atStep = (a, step) => ({
  path: "/survey",
  session: { "loveiq-survey-session": a.sid, "loveiq-survey-step": String(step) },
  local: { "loveiq-survey-answers": draft(a, 0) },
});
const atQuestion = (a, index, local = {}) => ({
  path: "/survey",
  session: { "loveiq-survey-session": a.sid, "loveiq-survey-step": "6" },
  local: { "loveiq-survey-consent": now(), "loveiq-survey-answers": draft(a, index), ...local },
});
const pending = (a, savedAt) => ({
  "loveiq-survey-pending-completion": {
    sessionId: a.sid,
    email: "alex@example.com",
    firstName: "Alex",
    answers: {},
    startedAt: now(),
    durationMs: 540000,
    utmTracker: null,
    currentIndex: 62,
    savedAt,
  },
});
const SUBMIT_OK = {
  path: "/api/survey",
  method: "POST",
  json: { success: true, submissionId: 1, reportToken: "rpt_samplemirror0000000" },
};
const q = (a, index, id, title, extra = {}) => ({
  canvas: "survey",
  group: "Questions · " + a.name,
  id,
  title: "Survey · " + title,
  ...atQuestion(a, index),
  ...extra,
});
const sheetAfter = (a, index, id, title, expect) => ({
  canvas: "survey",
  group: "Sheets between questions",
  id,
  title: "Survey · " + title,
  mode: "viewport",
  ...atQuestion(a, index),
  expect,
  setup: async (page, h) => {
    await h.answer();
    await h.next();
    await h.wait(1500);
  },
});

/* ---------- report and price gate: production's page, the preview answered locally ---------- */
let previewRoute;
/** The report preview, from this commit's own route (it reads no database; production turns it off). Needs tsx. */
const preview = {
  "/api/report/preview": async (url) => {
    previewRoute ||= await import(
      new URL("../../app/api/report/preview/route.ts", import.meta.url).href
    );
    const res = await previewRoute.GET(new Request(url));
    return { status: res.status, body: await res.text() };
  },
};
const pv = (qs) => "/report?preview=1&v4=1&" + qs;
const r = (canvas, group, id, title, qs, extra = {}) => ({
  canvas,
  group,
  id,
  title,
  path: pv(qs),
  serve: preview,
  ...extra,
});

/* ---------- Mira: a sample conversation, never a real one ---------- */
const MIRA_CONSENT = { "mira.consent.v1": { version: "mira-2026-12-01" } };
const sampleChat = (more = {}) => ({
  ...MIRA_CONSENT,
  "mira.chat.v1": {
    turns: [
      { role: "user", content: "I get self-conscious about my body during sex. Where do I start?" },
      {
        role: "assistant",
        content:
          "That's a common place to start from, and it can change. Can I ask what goes through your mind in those moments: is it how you look, or how you think your partner sees you?",
      },
    ],
    freeLeft: 2,
    ...more,
  },
});

/* ---------- emails: rendered by emails.ts at this commit ---------- */
const emailIndex = join(OUT, "_emails", "index.json");
const EMAILS = existsSync(emailIndex) ? JSON.parse(readFileSync(emailIndex, "utf8")) : [];

const LEGAL = [
  ["privacy-policy", "Privacy policy"],
  ["terms-and-conditions", "Terms and conditions"],
  ["terms-of-use", "Terms of use"],
  ["digital-content-terms", "Digital content terms"],
  ["cookies", "Cookie policy"],
  ["imprint", "Imprint"],
  ["medical-disclaimer", "Medical disclaimer"],
];

export const SCREENS = [
  /* ===== Landing (test #12: video vs pain-point C, 50/50) ===== */
  {
    canvas: "landing",
    group: "Video page (control arm)",
    id: "landing-video",
    title: "Landing · Video page",
    path: "/?variant=video",
  },
  {
    canvas: "landing",
    group: "Pain-point page C (test arm)",
    id: "landing-pain-point-c",
    title: "Landing · Pain-point page C",
    path: "/?variant=pain_point_c",
  },
  {
    canvas: "landing",
    group: "States",
    id: "landing-sticky-bar",
    title: "Landing · Sticky bar after scrolling (video page)",
    path: "/?variant=video",
    mode: "viewport",
    scrollY: 1600,
  },
  {
    canvas: "landing",
    group: "States",
    id: "landing-menu",
    title: "Landing · Menu open",
    path: "/?variant=video",
    devices: ["phone"],
    mode: "viewport",
    setup: async (page, h) => {
      await h.clickButton(/menu/i);
      await h.wait(800);
    },
  },
  {
    canvas: "landing",
    group: "Cookie banner",
    id: "consent-bar",
    title: "Cookie banner",
    path: "/?variant=video",
    consent: "unanswered",
    mode: "viewport",
    expect: /Accept all/i,
  },
  {
    canvas: "landing",
    group: "Cookie banner",
    id: "consent-settings",
    title: "Cookie banner · Settings",
    path: "/?variant=video",
    consent: "unanswered",
    mode: "viewport",
    setup: async (page, h) => {
      await h.clickButton(/^settings$/i);
      await h.wait(800);
    },
    expect: /Save choices/i,
  },

  /* ===== Survey ===== */
  ...[
    [S2, "s2"],
    [V, "today"],
  ].flatMap(([a, k]) => [
    {
      canvas: "survey",
      group: "Short guide · " + a.name,
      id: "guide-1-" + k,
      title: "Survey · Guide card 1 (" + a.name + ")",
      ...atStep(a, 0),
    },
    {
      canvas: "survey",
      group: "Short guide · " + a.name,
      id: "guide-2-" + k,
      title: "Survey · Guide card 2 (" + a.name + ")",
      ...atStep(a, 1),
    },
    {
      canvas: "survey",
      group: "Short guide · " + a.name,
      id: "guide-3-" + k,
      title: "Survey · Guide card 3 (" + a.name + ")",
      ...atStep(a, 2),
    },
    {
      canvas: "survey",
      group: "Short guide · " + a.name,
      id: "consent-" + k,
      title: "Survey · Consent (" + a.name + ")",
      ...atStep(a, 5),
    },
  ]),
  {
    canvas: "survey",
    group: "Short guide · Survey 2.0",
    id: "consent-ticked-s2",
    title: "Survey · Consent, both ticked (Survey 2.0)",
    ...atStep(S2, 5),
    setup: async (page, h) => {
      const boxes = page.locator("main [role=checkbox], main input[type=checkbox]");
      for (let i = 0; i < (await boxes.count()); i++)
        await boxes
          .nth(i)
          .click({ timeout: 5000 })
          .catch(() => {});
      await h.wait(500);
    },
  },
  q(S2, 0, "q-scale-s2", "7-point scale (Survey 2.0, question 1)"),
  q(S2, 0, "q-scale-answered-s2", "7-point scale, answered", {
    setup: async (page, h) => {
      await h.answer();
      await h.wait(400);
    },
  }),
  q(S2, 3, "q-validation-s2", "Next without an answer", {
    mode: "viewport",
    setup: async (page, h) => {
      await page.getByRole("button", { name: /^Next/ }).first().click({ force: true });
      await h.wait(700);
    },
    expect: /Answer this question to continue/i,
  }),
  q(S2, 0, "q-autoadvance-s2", "Auto-advance on", {
    local: { ...atQuestion(S2, 0).local, "loveiq-survey-autoadvance": "true" },
  }),
  q(S2, 3, "q-single-5-s2", "Single choice, 5 options"),
  q(S2, 15, "q-single-7-s2", "Single choice, 7 options"),
  q(S2, 8, "q-multi-8-s2", "Multiple choice"),
  q(S2, 29, "q-multi-11-s2", "Multiple choice, 11 options"),
  q(S2, 47, "q-areas-s2", "Areas, pick up to 2 (16016a)"),
  q(S2, 48, "q-grouped-s2", "Grouped topics (16016)"),
  q(S2, 50, "q-yes-no-s2", "Yes or no (16018)"),
  q(S2, 55, "q-open-text-s2", "Open text (16019)"),
  q(S2, 57, "q-closing-1-s2", "Closing question, enjoyment (17001)"),
  q(S2, 59, "q-fair-price-s2", "Closing question, fair price (17003)"),
  q(S2, 60, "q-details-s2", "Details page (Survey 2.0)"),
  q(
    S2,
    60,
    "q-details-optin-sheet-s2",
    "Details page, Sure you want to miss out? (newsletter switch off)",
    {
      mode: "viewport",
      expect: /miss out/i,
      setup: async (page, h) => {
        // The fields open one after another: name, then email, then country, then postal code.
        // Each field opens after Enter on the one before; a finished field folds into a summary row.
        await page.locator("input[autocomplete=nickname]").first().fill("Alex");
        await page.keyboard.press("Enter");
        await h.wait(1200);
        await page.locator("input[type=email]").first().fill("alex@example.com");
        await page.keyboard.press("Enter");
        await h.wait(1200);
        await h.wait(800);
      },
    }
  ),
  q(S2, 5, "q-pause-s2", "Pause", {
    mode: "viewport",
    setup: async (page, h) => {
      await h.clickButton(/pause/i);
      await h.wait(800);
    },
    expect: /Continue where I left off/i,
  }),
  q(V, 0, "q-name-today", "First name (today's survey, question 1)"),
  q(V, 1, "q-scale-today", "7-point scale (today's survey)"),
  q(V, 9, "q-multi-today", "Multiple choice (today's survey)"),
  q(V, 11, "q-single-7-today", "Single choice, 7 options (today's survey)"),
  q(V, 35, "q-country-today", "Country search"),
  q(V, 35, "q-country-typed-today", "Country search, typing", {
    mode: "viewport",
    setup: async (page, h) => {
      const c = page.getByRole("combobox").first();
      await c.click();
      await c.fill("Ger");
      await h.wait(800);
    },
  }),
  q(V, 36, "q-postal-today", "Postal code"),
  q(V, 57, "q-grouped-today", "Grouped topics (today's survey)"),
  q(V, 60, "q-email-today", "Email"),
  q(V, 60, "q-email-invalid-today", "Email, not valid", {
    mode: "viewport",
    setup: async (page, h) => {
      await page.locator("input[type=email]").first().fill("alex@");
      await page.getByRole("button", { name: /^Next/ }).first().click({ force: true });
      await h.wait(900);
    },
    expect: /valid email/i,
  }),
  q(V, 61, "q-optin-today", "Newsletter opt-in (16015)"),
  sheetAfter(S2, 12, "sheet-science", "Sheet · Science (after 02004)"),
  sheetAfter(S2, 4, "sheet-trustpilot", "Sheet · Reviews (after 03013)"),
  sheetAfter(S2, 21, "sheet-expert", "Sheet · Expert (after 03012)"),
  sheetAfter(S2, 44, "sheet-state-of-desire", "Sheet · State of Desire (after 16005)"),
  {
    canvas: "survey",
    group: "Sheets between questions",
    id: "sheet-optin",
    title: "Survey · Sheet · Sure you want to miss out?",
    mode: "viewport",
    ...atQuestion(V, 61),
    setup: async (page, h) => {
      await page.getByRole("radio", { name: /^no/i }).first().click();
      await h.next();
      await h.wait(1200);
    },
    expect: /miss out/i,
  },
  {
    canvas: "survey",
    group: "Submitting",
    id: "submit-processing",
    title: "Survey · Processing your answers",
    mode: "viewport",
    ...atQuestion(V, 62, pending(V, NOW)),
    stubs: [{ ...SUBMIT_OK, delayMs: 60000 }],
    setup: async (page, h) => {
      await h.wait(4500);
    },
  },
  {
    canvas: "survey",
    group: "Submitting",
    id: "submit-error-connection",
    title: "Survey · Submission interrupted",
    mode: "viewport",
    ...atQuestion(V, 62, pending(V, "2026-12-01T10:00:00.000Z")),
    expect: /interrupted/i,
  },
  // The answer the server gives decides the screen (useSubmitSurvey errorKindOf): stubbed here, so nothing is sent.
  ...[
    ["busy", 429, {}, "Almost there (busy)", /almost there/i],
    ["paused", 409, {}, "Submissions are paused", /submissions are paused/i],
    ["email", 400, { field: "email" }, "Check your email address", /check your email/i],
    ["answers", 400, {}, "Some answers couldn't be saved", /couldn.t be saved/i],
  ].map(([kind, status, json, name, expect]) => ({
    canvas: "survey",
    group: "Submitting",
    id: "submit-error-" + kind,
    title: "Survey · " + name,
    mode: "viewport",
    ...atQuestion(V, 62, pending(V, NOW)),
    stubs: [
      { path: "/api/survey", method: "POST", status, json: { error: "Invalid input", ...json } },
    ],
    setup: async (page, h) => {
      // The resumed submit goes out after 2 s and the processing screen plays out first.
      await page.getByText(expect).first().waitFor({ timeout: 60000 });
      await h.wait(2500);
    },
    expect,
  })),
  {
    canvas: "survey",
    group: "Submitting",
    id: "already-finished",
    title: "Survey · Already finished",
    path: "/survey",
    mode: "viewport",
    session: { "loveiq-completed-report": "rpt_samplemirror0000000" },
  },
  ...[1, 2, 3, 4, 5, 6].map((n) => ({
    canvas: "survey",
    group: "After the survey · wizard",
    id: "wizard-" + n,
    title: "Survey · Wizard slide " + n,
    mode: "viewport",
    ...atQuestion(V, 62, pending(V, NOW)),
    stubs: [SUBMIT_OK],
    expect: n === 1 ? /note before you explore/i : undefined,
    setup: async (page, h) => {
      await page
        .getByRole("button", { name: /^continue/i })
        .first()
        .waitFor({ timeout: 60000 });
      await h.wait(1200);
      for (let k = 1; k < n; k++) {
        await page
          .getByRole("button", { name: /^continue/i })
          .first()
          .click({ force: true, timeout: 8000 });
        await h.wait(1500);
      }
    },
  })),

  /* ===== Paywall: price gate (test #1015) and checkout ===== */
  r(
    "paywall",
    "Price gate · today's picker (choose_199, control)",
    "gate-choose-199",
    "Price gate · today's picker",
    "gate=1&price=1"
  ),
  r(
    "paywall",
    "Price gate · Marcus's picker (choose_399, test)",
    "gate-choose-399",
    "Price gate · Marcus's picker",
    "gate=1&price=2"
  ),
  r(
    "paywall",
    "Price gate · states",
    "gate-own-amount",
    "Price gate · Set your own amount",
    "gate=1&price=1",
    {
      mode: "viewport",
      setup: async (page, h) => {
        await h.clickText(/set your own/i);
        await h.wait(800);
      },
    }
  ),
  r(
    "paywall",
    "Price gate · states",
    "gate-free-confirm",
    "Price gate · Are you sure? (€0)",
    "gate=1&price=1",
    {
      mode: "viewport",
      setup: async (page, h) => {
        await h.clickText(/set your own/i);
        await h.wait(500);
        await page
          .locator("input[inputmode=decimal], input[type=number], input[type=text]")
          .last()
          .fill("0");
        await h.wait(600);
        await h.clickButton(/free/i);
        await h.wait(900);
      },
    }
  ),
  r(
    "paywall",
    "Price gate · states",
    "gate-tour-first",
    "Price gate · First open, tour over the report",
    "gate=tour",
    { probe: false, mode: "viewport" }
  ),
  r(
    "paywall",
    "Price gate · states",
    "gate-exit-pre",
    "Price gate · Not ready yet",
    "gate=1&price=1&leave=pre"
  ),
  {
    canvas: "paywall",
    group: "Checkout return",
    id: "checkout-paid",
    title: "Checkout · Payment complete",
    path: "/checkout/return?session_id=cs_sample",
    mode: "viewport",
    stubs: [
      {
        path: "/api/stripe/checkout-session-status",
        method: "GET",
        json: {
          enabled: true,
          sessionStatus: "complete",
          paymentStatus: "paid",
          accessPlan: "full_report",
        },
        delayMs: 300,
      },
    ],
  },
  {
    canvas: "paywall",
    group: "Checkout return",
    id: "checkout-unpaid",
    title: "Checkout · Not paid",
    path: "/checkout/return?session_id=cs_sample",
    mode: "viewport",
    stubs: [
      {
        path: "/api/stripe/checkout-session-status",
        method: "GET",
        json: { enabled: true, sessionStatus: "open", paymentStatus: "unpaid", accessPlan: null },
      },
    ],
  },
  {
    canvas: "paywall",
    group: "Checkout return",
    id: "checkout-error",
    title: "Checkout · Error",
    path: "/checkout/return?session_id=cs_sample",
    mode: "viewport",
    stubs: [
      {
        path: "/api/stripe/checkout-session-status",
        method: "GET",
        json: { enabled: false, message: "Checkout is temporarily unavailable." },
      },
    ],
  },

  // Stripe's own checkout page, from staging's Stripe test mode, so no live session is made for a
  // picture: tmp/stg-style capture writes _stripe/report-<device>.png (see the skill). The buyer is
  // placed in Germany (Stripe's +location_DE test address). Live shows the live account's name and
  // no Sandbox badge; everything else is the same page.
  {
    canvas: "paywall",
    group: "Stripe checkout · copied from staging (Stripe test mode, buyer in Germany)",
    id: "stripe-checkout-report",
    title: "Paywall · Stripe checkout · Core Archetype €1.99",
    path: ({ device }) => "file://" + join(OUT, "_stripe", "report-" + device + ".html"),
    staging: true,
  },

  /* ===== Report (sample profile from the preview) ===== */
  r(
    "report",
    "Report · tiers",
    "report-initial",
    "Report · Core Archetype unlocked (initial)",
    "plan=initial"
  ),
  r("report", "Report · tiers", "report-full", "Report · Full report", "plan=full_report"),
  r("report", "Report · tiers", "report-all", "Report · All 14 reports", "plan=all_reports"),
  r(
    "report",
    "Report · tiers",
    "report-other-archetype",
    "Report · Another archetype",
    "plan=all_reports&archetype=Tender%20Devotee"
  ),
  r("report", "Report · tiers", "report-gift", "Report · Gifted unlock", "plan=initial&gift=1"),
  r("report", "Report · dialogs", "report-pricing", "Report · Pricing", "plan=initial", {
    mode: "viewport",
    setup: async (page, h) => {
      const unlock = () =>
        [...document.querySelectorAll("button")].find((b) => /Unlock Report/.test(b.textContent));
      await page.waitForFunction(unlock, null, { timeout: 30000 });
      await page.evaluate(() =>
        [...document.querySelectorAll("button")]
          .find((b) => /Unlock Report/.test(b.textContent))
          .click()
      );
      await h.wait(1500);
    },
    expect: /Most popular/i,
  }),
  r(
    "report",
    "Report · dialogs",
    "report-leave-full",
    "Report · Not ready to unlock yet",
    "plan=initial&leave=full",
    { mode: "viewport" }
  ),
  r("report", "Report · dialogs", "report-share", "Report · Share", "plan=full_report&share=1", {
    mode: "viewport",
  }),
  r("report", "Report · dialogs", "report-invite", "Report · Invite", "plan=full_report&invite=1", {
    mode: "viewport",
  }),
  r("report", "Report · dialogs", "report-tour", "Report · Guided tour", "plan=full_report", {
    probe: false,
    mode: "viewport",
  }),
  {
    canvas: "report",
    group: "Report · dialogs",
    id: "report-missing",
    title: "Report · Can't find your report",
    path: "/report",
    mode: "viewport",
    expect: /find your report/i,
  },

  /* ===== Guides ===== */
  {
    canvas: "guides",
    group: "Body confidence guide",
    id: "guide-landing",
    title: "Guide · Body confidence (sales page)",
    path: "/guides/body-confidence",
  },
  {
    canvas: "guides",
    group: "Unlock",
    id: "guide-unlock",
    title: "Guide · Unlock",
    path: "/mira/guide/unlock",
  },
  ...["invalid", "refunded", "unpaid", "error"].map((n) => ({
    canvas: "guides",
    group: "Unlock · notices",
    id: "guide-unlock-" + n,
    title: "Guide · Unlock, link " + n,
    path: "/mira/guide/unlock?open=" + n,
    mode: "viewport",
  })),
  {
    canvas: "guides",
    group: "Unlock · notices",
    id: "guide-unlock-cancelled",
    title: "Guide · Unlock, checkout cancelled",
    path: "/mira/guide/unlock?checkout=cancelled",
    mode: "viewport",
  },
  {
    canvas: "guides",
    group: "Unlock · notices",
    id: "guide-checkout-missing",
    title: "Guide · Checkout not found",
    path: "/mira/guide/checkout",
    mode: "viewport",
  },
  {
    canvas: "guides",
    group: "Novelty and Play guide",
    id: "guide-novelty-landing",
    title: "Guide · Novelty and Play (sales page)",
    path: "/guides/novelty-and-play",
  },
  {
    canvas: "guides",
    group: "Novelty and Play guide",
    id: "guide-novelty-unlock",
    title: "Guide · Novelty and Play, unlock",
    path: "/guides/novelty-and-play/unlock",
  },

  /* ===== Mira (signed out; signed-in screens can't be opened on production without writing) ===== */
  { canvas: "mira", group: "Chat", id: "mira-welcome", title: "Mira · Welcome", path: "/mira" },
  {
    canvas: "mira",
    group: "Chat",
    id: "mira-chat",
    title: "Mira · A conversation (sample)",
    path: "/mira",
    local: sampleChat(),
    mode: "viewport",
  },
  {
    canvas: "mira",
    group: "Chat",
    id: "mira-gate",
    title: "Mira · Free conversations used",
    path: "/mira",
    local: sampleChat({ gate: true, freeLeft: 0 }),
    mode: "viewport",
  },
  {
    canvas: "mira",
    group: "Chat",
    id: "mira-support",
    title: "Mira · Need support right now",
    path: "/mira",
    mode: "viewport",
    setup: async (page, h) => {
      await page.evaluate(() =>
        [...document.querySelectorAll("button")]
          .find((b) => /need support right now/i.test(b.textContent))
          .click()
      );
      await h.wait(1000);
    },
  },
  {
    canvas: "mira",
    group: "Chat",
    id: "mira-style",
    title: "Mira · Coaching style",
    path: "/mira",
    mode: "viewport",
    setup: async (page, h) => {
      await h.clickButton(/coaching style/i);
      await h.wait(900);
    },
  },
  {
    canvas: "mira",
    group: "Chat",
    id: "mira-minor",
    title: "Mira · Adults only",
    path: "/mira",
    cookies: [{ name: "mira_minor", value: "1" }],
    mode: "viewport",
  },
  {
    canvas: "mira",
    group: "Sign up",
    id: "mira-start",
    title: "Mira · Sign up",
    path: "/mira/start",
  },
  {
    canvas: "mira",
    group: "Sign up",
    id: "mira-start-google-failed",
    title: "Mira · Sign up, Google failed",
    path: "/mira/start?google=failed",
    mode: "viewport",
  },
  {
    canvas: "mira",
    group: "Sign up",
    id: "mira-start-verify",
    title: "Mira · Enter the code",
    path: "/mira/start",
    mode: "viewport",
    session: {
      "mira.signin.code.v1": { email: "alex@example.com", useAssessment: false, at: Date.now() },
    },
  },
  {
    canvas: "mira",
    group: "Other pages",
    id: "mira-privacy",
    title: "Mira · Privacy",
    path: "/mira/privacy",
  },
  {
    canvas: "mira",
    group: "Other pages",
    id: "mira-link-invalid",
    title: "Mira · Link doesn't work",
    path: "/mira/nudges",
    mode: "viewport",
  },
  {
    canvas: "mira",
    group: "Other pages",
    id: "mira-404",
    title: "Mira · Page not found",
    path: "/mira/this-page-does-not-exist",
    mode: "viewport",
  },
  // Signed in: copied from staging (the same Mira code as live) with a sample account, only when a
  // staging sign-in is given (MIRROR_STAGING_STATE, a Playwright storage state; see the skill).
  // Their meta is kept in kept/, so a refresh without the sign-in still lays them out.
  ...[
    ["mira-in-new", "Signed in · New chat", "/mira", "viewport"],
    [
      "mira-in-chat",
      "Signed in · A chat",
      "/mira?chat=" + (process.env.MIRROR_STAGING_CHAT || ""),
      "viewport",
    ],
    ["mira-in-settings", "Signed in · Settings", "/mira/settings", "page"],
  ].map(([id, name, path, mode]) => ({
    canvas: "mira",
    group: "Signed in · copied from staging (same code as live)",
    id,
    title: "Mira · " + name,
    path,
    mode,
    staging: true,
    // A device's place comes from the capturing network: the sample account lives in Berlin.
    scrub: [/>[^<>]{1,60} · Active now</g],
    scrubWith: ">Berlin · Active now<",
    ...signedIn(),
  })),

  /* ===== Emails (rendered from this commit's templates, sample data) ===== */
  ...EMAILS.map((e) => ({
    canvas: "emails",
    group: e.code.replace(/ [A-C]$/, "").replace(/\d+$/, "") + " emails",
    id: "email-" + e.key,
    title: e.code + " · " + e.name + " · “" + e.subject + "”",
    path: "file://" + join(OUT, "_emails", e.key + ".html"),
    devices: ["mailphone", "mail"],
  })),

  /* ===== Website ===== */
  { canvas: "website", group: "Pages", id: "about", title: "About", path: "/about" },
  // The contact form's answers, stubbed: the reCAPTCHA tick is faked in the page and nothing is sent.
  ...[
    ["robot", null, "Not a robot check", /not a robot/i],
    ["sent", { status: 200, json: { success: true } }, "Message sent", /message sent/i],
    ["error", { status: 500, json: {} }, "Could not send", /unable to send right now/i],
  ].map(([kind, reply, name, expect]) => ({
    canvas: "website",
    group: "About · contact form",
    id: "about-contact-" + kind,
    title: "About · Contact form · " + name,
    path: "/about",
    mode: "viewport",
    stubs: reply ? [{ path: "/api/contact", method: "POST", ...reply }] : [],
    scrollTo: "#contact [role=status], #contact [role=alert]",
    setup: async (page, h) => {
      const fields = {
        firstName: "Alex",
        lastName: "Sample",
        phone: "+49 30 1234567",
        email: "alex@example.com",
      };
      for (const [id, v] of Object.entries(fields)) await page.locator("#" + id).fill(v);
      await page
        .locator("#message")
        .fill("Hello! I'd like to know more about LoveIQ for our team.");
      if (reply) {
        // The tick is faked: on the real widget when it loads, else (a network without Google) a stand-in.
        await page
          .waitForFunction(() => window.grecaptcha && window.grecaptcha.render, null, {
            timeout: 10000,
          })
          .catch(() => {});
        await page.evaluate(() => {
          const g = window.grecaptcha;
          if (g && g.render) g.getResponse = () => "mirror-sample";
          else
            window.grecaptcha = {
              render: () => 0,
              reset: () => {},
              getResponse: () => "mirror-sample",
            };
        });
      }
      await page.locator("#contact button[type=submit]").click({ force: true });
      await h.wait(1500);
    },
    expect,
  })),
  {
    canvas: "website",
    group: "Pages",
    id: "trust-zone",
    title: "Trust Center",
    path: "/trust-zone",
  },
  { canvas: "website", group: "Pages", id: "glossary", title: "Glossary", path: "/glossary" },
  {
    canvas: "website",
    group: "Pages",
    id: "glossary-no-results",
    title: "Glossary · No results",
    path: "/glossary?q=zzzz",
    mode: "viewport",
  },
  {
    canvas: "website",
    group: "Pages",
    id: "glossary-term",
    title: "Glossary · A term",
    path: "/glossary/adrenaline",
  },
  ...LEGAL.map(([slug, name]) => ({
    canvas: "website",
    group: "Legal",
    id: "legal-" + slug,
    title: "Legal · " + name,
    path: "/" + slug,
  })),
  {
    canvas: "website",
    group: "Other",
    id: "email-preferences",
    title: "Email preferences · Link expired",
    path: "/email-preferences",
    mode: "viewport",
  },
  {
    canvas: "website",
    group: "Other",
    id: "not-found",
    title: "Page not found",
    path: "/this-page-does-not-exist",
    mode: "viewport",
  },
];
