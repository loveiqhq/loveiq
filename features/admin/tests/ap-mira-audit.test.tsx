// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * AP › Mira after the 12 Dec 2026 audit: the body confidence guide's card, what the MVP hides,
 * the nudges' switch, the Sign-in card's account moments, no trend before Mira existed, and the
 * page's words (dates, the free conversations, the team, stored replies).
 */

vi.mock("@shared/observability/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
const db = vi.hoisted(() => ({ fetch: vi.fn(), all: vi.fn() }));
vi.mock("@features/admin/server/supabase", () => ({
  supabaseFetch: db.fetch,
  fetchAllRows: db.all,
  countRows: vi.fn(),
  POSTGREST_MAX_ROWS: 1000,
}));
const view = vi.hoisted(() => ({ payload: null as unknown }));
vi.mock("@features/admin/ui/hooks/useAdminFetch", () => ({
  useAdminFetch: () => ({ data: view.payload, loading: false, error: null, refetch: () => {} }),
}));
vi.mock("@features/admin/ui/ap/useApFilters", () => ({ useApFilters: () => ({ params: {} }) }));
vi.mock("@features/admin/ui/ap/ApFilterBar", () => ({ default: () => null }));

import { parseFilters } from "@features/admin/server/ap/filters";
import {
  buildMiraPage,
  fetchMira,
  type GuidePurchaseRow,
  type MiraData,
  type MiraEventRow,
  type MiraGuideRow,
  type MiraUserRow,
} from "@features/admin/server/ap/mira";
import ApMira from "@features/admin/ui/ap/ApMira";
import { __resetStaffEmailRegexForTests } from "@shared/env/staff-email";

const TODAY = "2026-12-12";
type Who = { anon?: string; user?: string };

const ev = (name: string, who: Who, at: string, detail: string | null = null): MiraEventRow => ({
  name,
  anon_id: who.anon ?? null,
  user_id: who.user ?? null,
  at: Date.parse(at),
  detail,
});
const guideEv = (
  name: string,
  who: Who,
  at: string,
  detail: string | null = null,
  team?: true
): MiraGuideRow => ({
  guide: "body_confidence",
  name: `guide_${name}`,
  anon_id: who.anon ?? null,
  user_id: who.user ?? null,
  at: Date.parse(at),
  detail,
  ...(team ? { team } : {}),
});
const buy = (
  status: GuidePurchaseRow["status"],
  created_at: string,
  over: Partial<GuidePurchaseRow> = {}
): GuidePurchaseRow => ({
  guide: "body_confidence",
  status,
  amount_cents: status === "paid" || status === "refunded" ? 399 : null,
  is_test: false,
  customer_email: status === "paid" || status === "refunded" ? "reader@example.com" : null,
  created_at,
  ...over,
});
const account = (id: string, email: string, over: Partial<MiraUserRow> = {}): MiraUserRow => ({
  id,
  email,
  created_at: "2026-11-25T10:00:00Z",
  style: {},
  use_assessment: false,
  ...over,
});
const data = (over: Partial<MiraData> = {}): MiraData => ({
  users: [],
  events: [ev("chat_opened", { anon: "first" }, "2026-11-20T23:07:16Z")],
  nudges: [],
  bodyChecks: [],
  withResult: new Set(),
  ...over,
});
const page = (d: MiraData, from = "2026-12-05", to = "2026-12-11") =>
  buildMiraPage({
    data: d,
    filters: parseFilters({ period: "custom", from, to }, TODAY),
    today: TODAY,
    now: new Date(`${TODAY}T12:00:00Z`),
  });
const show = (d: MiraData, from?: string, to?: string) => {
  view.payload = page(d, from, to);
  render(<ApMira />);
};
const region = (name: string) => within(screen.getByRole("region", { name }));

beforeEach(() => {
  vi.clearAllMocks();
  delete process.env.ADMIN_TEST_EMAIL_REGEX;
  delete process.env.MIRA_NUDGES_ENABLED;
  __resetStaffEmailRegexForTests();
});
afterEach(cleanup);

// Lea and Max are visitors; Sam is the team (an address), and a team browser is marked.
const GUIDE: MiraGuideRow[] = [
  guideEv("landing_view", { anon: "lea" }, "2026-12-11T21:25:17Z"),
  guideEv("landing_view", { anon: "max" }, "2026-12-11T21:27:08Z"),
  guideEv("landing_view", { anon: "team-b" }, "2026-12-11T21:28:14Z", null, true),
  guideEv("landing_view", { user: "sam" }, "2026-12-11T21:28:30Z"),
  guideEv("landing_view", { anon: "early" }, "2026-12-01T10:00:00Z"),
  guideEv("buy_click", { anon: "lea" }, "2026-12-11T21:25:21Z", "landing-card"),
  guideEv("buy_click", { anon: "lea" }, "2026-12-11T21:26:00Z", "landing-link"),
  guideEv("buy_click", { anon: "max" }, "2026-12-11T21:27:12Z", "unlock-sticky"),
  guideEv("buy_click", { anon: "team-b" }, "2026-12-11T21:28:18Z", "landing-card", true),
  guideEv("checkout_failed", { anon: "max" }, "2026-12-11T21:27:30Z", "timeout"),
  guideEv("unlock_view", { anon: "max" }, "2026-12-11T21:28:00Z", "cancelled"),
  guideEv("unlock_view", { anon: "zoe" }, "2026-12-11T21:33:52Z", "invalid"),
  guideEv("opened", { anon: "lea" }, "2026-12-11T21:29:38Z"),
  guideEv("opened", { anon: "lea" }, "2026-12-11T21:31:50Z"),
  guideEv("opened", { user: "u1" }, "2026-12-11T22:00:00Z"),
  guideEv("mira_message", { anon: "lea" }, "2026-12-11T21:40:00Z"),
  guideEv("mira_chip", { anon: "lea" }, "2026-12-11T21:41:00Z"),
  guideEv("mira_chip", { anon: "kim" }, "2026-12-11T21:42:00Z"),
];
const PURCHASES: GuidePurchaseRow[] = [
  buy("paid", "2026-12-11T21:29:09Z"),
  buy("paid", "2026-12-11T21:30:00Z", { amount_cents: 0 }),
  buy("refunded", "2026-12-11T21:31:00Z"),
  buy("expired", "2026-12-11T21:25:21Z"),
  buy("pending", "2026-12-11T21:35:00Z"),
  // The team's: marked as a test (an expired one has no address to tell), or bought from a team
  // address; and one before the range.
  buy("expired", "2026-12-11T21:36:00Z", { is_test: true }),
  buy("paid", "2026-12-11T21:37:00Z", { customer_email: "mark@loveiq.org" }),
  buy("paid", "2026-12-01T10:00:00Z"),
];
const GUIDE_DATA = data({
  users: [account("u1", "u1@example.com"), account("sam", "sam@loveiq.org")],
  guide: GUIDE,
  guidePurchases: PURCHASES,
});

/** The guide's own card on the page. */
const card = (d: MiraData, id = "body_confidence") => page(d).guides!.find((g) => g.id === id)!;

describe("AP › Mira › the guides", () => {
  it("counts the way from the landing page to the guide, as people, the team left out", () => {
    expect(page(GUIDE_DATA).guides).toHaveLength(1);
    expect(card(GUIDE_DATA)).toEqual({
      id: "body_confidence",
      landing: 2,
      pressedBuy: 2,
      opened: 2,
      wroteToMira: 2,
      clicks: { "landing-card": 1, "landing-link": 1, "unlock-sticky": 1 },
      notices: { cancelled: 1, invalid: 1 },
      failures: { timeout: 1 },
      checkouts: { opened: 5, paid: 1, free: 1, refunded: 1, expired: 1, open: 1 },
    });
  });

  it("counts the Novelty and Play guide on a card of its own, from its first visitor on", () => {
    const own = (row: MiraGuideRow): MiraGuideRow => ({ ...row, guide: "novelty_play" });
    const both = {
      ...GUIDE_DATA,
      guide: [
        ...GUIDE,
        // Lea looks at the second guide too; a team browser is known by its checkout of either.
        own(guideEv("landing_view", { anon: "lea" }, "2026-12-11T21:50:00Z")),
        own(guideEv("landing_view", { anon: "tester" }, "2026-12-11T21:50:01Z")),
        own(guideEv("buy_click", { anon: "tester" }, "2026-12-11T21:51:00Z", "landing-card")),
      ],
      guidePurchases: [
        ...PURCHASES,
        buy("paid", "2026-12-11T21:51:00.1Z", { guide: "novelty_play", is_test: true }),
        buy("paid", "2026-12-11T21:52:00Z", { guide: "novelty_play" }),
      ],
    };
    expect(card(both)).toEqual(card(GUIDE_DATA));
    expect(card(both, "novelty_play")).toMatchObject({
      landing: 1,
      pressedBuy: 0,
      checkouts: { opened: 1, paid: 1 },
    });
    show(both);
    const drawn = region("Novelty and Play guide");
    expect(drawn.getByText(/^Sold for €3\.99: how many people/)).toBeTruthy();
    expect(drawn.getByText("Saw the landing page")).toBeTruthy();
    // Mira isn't in it.
    expect(drawn.queryByText(/Mira/)).toBeNull();
    // Still there for a range in which nobody came.
    expect(page(both, "2026-12-01", "2026-12-02").guides).toHaveLength(2);
  });

  // 11 Dec 2026, 22:25–22:33 Berlin: the team's launch check bought the guide with a test
  // payment, and that browser's landing view, buy press and opens counted as a reader's.
  it("leaves out the browser whose checkout is the team's, matched by the moment it opened", () => {
    const tester = [
      guideEv("landing_view", { anon: "tester" }, "2026-12-11T21:35:55Z"),
      // Its checkout (the test payment) opened 3 ms after this press.
      guideEv("buy_click", { anon: "tester" }, "2026-12-11T21:35:59.997Z", "landing-link"),
      guideEv("opened", { anon: "tester" }, "2026-12-11T21:36:30Z"),
      // Another browser opened the guide from the team's email: it can't be told apart.
      guideEv("opened", { anon: "unknown" }, "2026-12-11T21:38:00Z"),
    ];
    const counted = card({ ...GUIDE_DATA, guide: [...GUIDE, ...tester] });
    expect(counted).toMatchObject({
      landing: 2,
      pressedBuy: 2,
      opened: 3,
      clicks: { "landing-card": 1, "landing-link": 1, "unlock-sticky": 1 },
    });
    // A visitor's press a second away from a team checkout is a visitor's.
    const near = card({
      ...GUIDE_DATA,
      guide: [...GUIDE, guideEv("buy_click", { anon: "near" }, "2026-12-11T21:36:01.5Z")],
    });
    expect(near.pressedBuy).toBe(3);
  });

  it("says when the guide's events or its checkouts can't be read, never zero", () => {
    expect(page({ ...GUIDE_DATA, guide: null }).guides).toBeNull();
    expect(card({ ...GUIDE_DATA, guidePurchases: null })).toMatchObject({
      landing: 2,
      checkouts: null,
    });
  });

  it("reads the guide's events with their one prop, and its checkouts, apart from the rest", async () => {
    db.fetch.mockImplementation(async () => new Response("[]", { status: 200 }));
    db.all.mockImplementation(async (path: string) => {
      if (path.startsWith("/rest/v1/mira_event?name=in.(guide_")) {
        return [
          {
            name: "guide_buy_click",
            anon_id: "b1",
            user_id: null,
            created_at: "2026-12-11T21:25:21Z",
            props: { place: "landing-card", source: "direct" },
          },
          {
            name: "guide_unlock_view",
            anon_id: "b2",
            user_id: null,
            created_at: "2026-12-11T21:33:52Z",
            props: { notice: "invalid", team: true },
          },
          {
            name: "guide_opened",
            anon_id: null,
            user_id: "u1",
            created_at: "2026-12-11T21:40:00Z",
            props: { guide: "novelty_play" },
          },
        ];
      }
      if (path.startsWith("/rest/v1/guide_purchase"))
        return [buy("expired", "2026-12-11T21:25:21Z")];
      return [];
    });
    process.env.MIRA_NUDGES_ENABLED = "true";
    const out = await fetchMira();
    const paths = db.all.mock.calls.map(([p]) => String(p));
    expect(paths).toContain(
      "/rest/v1/mira_event?name=in.(guide_landing_view,guide_buy_click,guide_unlock_view,guide_checkout_failed,guide_opened,guide_mira_chip,guide_mira_message)&select=name,anon_id,user_id,created_at,props&order=id.asc"
    );
    expect(paths).toContain(
      "/rest/v1/guide_purchase?select=guide,status,amount_cents,is_test,customer_email,created_at&order=id.asc"
    );
    expect(paths.find((p) => p.startsWith("/rest/v1/mira_user"))).toContain(
      "nudges_on,nudges_stopped_at,nudges_paused_until,remember_chats,minor_at"
    );
    expect(out.guide).toEqual([
      {
        guide: "body_confidence",
        name: "guide_buy_click",
        anon_id: "b1",
        user_id: null,
        at: Date.parse("2026-12-11T21:25:21Z"),
        detail: "landing-card",
      },
      {
        guide: "body_confidence",
        name: "guide_unlock_view",
        anon_id: "b2",
        user_id: null,
        at: Date.parse("2026-12-11T21:33:52Z"),
        detail: "invalid",
        team: true,
      },
      {
        guide: "novelty_play",
        name: "guide_opened",
        anon_id: null,
        user_id: "u1",
        at: Date.parse("2026-12-11T21:40:00Z"),
        detail: null,
      },
    ]);
    expect(out.guidePurchases).toHaveLength(1);
    expect(out.nudgesOn).toBe(true);
    // A failed read is a failed read: the card says so, and the page stays.
    db.all.mockImplementation(async (path: string) =>
      path.startsWith("/rest/v1/mira_event?name=in.(guide_") || path.startsWith("/rest/v1/guide_")
        ? Promise.reject(new Error("timeout"))
        : []
    );
    delete process.env.MIRA_NUDGES_ENABLED;
    const failed = await fetchMira();
    expect(failed.guide).toBeNull();
    expect(failed.guidePurchases).toBeNull();
    expect(failed.nudgesOn).toBe(false);
  });

  it("draws the card in Overview with its funnel, its checkouts and what went wrong", () => {
    show(GUIDE_DATA);
    const card = region("Body confidence guide");
    expect(screen.queryByRole("region", { name: "Novelty and Play guide" })).toBeNull();
    expect(card.getByText(/Sold for €3\.99 since 11 Dec 2026/)).toBeTruthy();
    for (const label of [
      "Saw the landing page",
      "Pressed Buy",
      "Paid",
      "Opened the guide",
      "Wrote to Mira in the guide",
    ]) {
      expect(card.getByText(label)).toBeTruthy();
    }
    expect(
      card.getByText(
        "Times, by button: landing page’s offer card 1 · landing page’s other buttons 1 · paywall’s bottom bar 1"
      )
    ).toBeTruthy();
    expect(
      card.getByText(
        /Checkouts opened in the range: 5 \(paid 1, paid €0 with a code 1, refunded 1, expired unpaid 1, still open 1\)/
      )
    ).toBeTruthy();
    expect(
      card.getByText(
        /Checkouts that didn’t open: no answer in 15 s 1\. Back on the paywall: a cancelled checkout 1 · a link that didn’t open 1\./
      )
    ).toBeTruthy();
    // A range reaching 11 Dec 2026 names the team's launch check, marked as the team's on 13 Dec.
    expect(
      card.getByText(
        /11 Dec 2026, 22:25 to 22:33 \(Berlin\) was the team's launch check: its checkouts and page views are marked as the team's and left out\./
      )
    ).toBeTruthy();
    cleanup();
    show(GUIDE_DATA, "2026-12-01", "2026-12-10");
    expect(region("Body confidence guide").queryByText(/launch check/)).toBeNull();
  });

  it("says so when the guide's events can't be read", () => {
    show({ ...GUIDE_DATA, guide: null });
    expect(region("Body confidence guide").getByRole("alert").textContent).toMatch(
      /could not be read/
    );
  });
});

describe("AP › Mira in the MVP (features/mira/server/config.ts MVP_ONLY)", () => {
  it("draws a part the MVP hides as one line when the range has nothing to count there", () => {
    show(data());
    for (const name of [
      "Coaches & picks",
      "Challenges & goals",
      "Journal",
      "Weekly sessions",
      "Therapeutic success",
      "Self-checks",
    ]) {
      expect(
        region(name).getByText(/^Hidden in the MVP since 2 Dec 2026: Mira shows only the chat/)
      ).toBeTruthy();
    }
    // Since 11 Dec 2026 the paid guide is among the MVP's few places.
    expect(region("Journal").getByText(/the paid body confidence guide/)).toBeTruthy();
    // The sidebar opens only Settings in the MVP; key points and the body check say why.
    const menu = region("Sidebar & menu");
    // Home is hidden in the MVP: the card asks only what the menu still holds.
    expect(menu.queryByText(/find Home/)).toBeNull();
    expect(menu.getByText(/reach Settings: the MVP’s only places since 2 Dec 2026/)).toBeTruthy();
    expect(menu.getByText("Opened Settings")).toBeTruthy();
    expect(menu.queryByText("Opened Home")).toBeNull();
    expect(
      region("Voice").getByText(/Hidden in the MVP since 2 Dec 2026: a voice session’s page/)
    ).toBeTruthy();
    const knows = region("How well Mira knows each user");
    expect(
      knows.getByText("Hidden in the MVP since 2 Dec 2026: the chat offers no body check")
    ).toBeTruthy();
    expect(knows.getByText(/reaches 80% at most/)).toBeTruthy();
    expect(
      region("Guiding goals scorecard").getByText(/the chat offers no body check\./)
    ).toBeTruthy();
  });

  it("still shows what the range counted there, so no figure is dropped", () => {
    show(
      data({
        events: [
          ev("chat_opened", { anon: "first" }, "2026-11-20T23:07:16Z"),
          ev("session_scheduled", { user: "u1" }, "2026-12-06T10:00:00Z"),
          ev("nav_place_journal", { user: "u1" }, "2026-12-06T10:01:00Z"),
        ],
        users: [account("u1", "u1@example.com")],
      })
    );
    expect(region("Weekly sessions").getByText("Booked")).toBeTruthy();
    expect(region("Sidebar & menu").getByText("Opened Daily journal")).toBeTruthy();
  });
});

describe("AP › Mira's words", () => {
  it("names the free conversations, the funnel's numbers first, and no retired card", () => {
    show(data());
    const funnel = region("From first message to subscriber");
    expect(
      funnel.getByText(
        /with their 6 free conversations used up \(until 2 Dec 2026: 10 free messages\)/
      )
    ).toBeTruthy();
    expect(funnel.getAllByRole("columnheader").map((h) => h.textContent)).toEqual([
      "Step",
      "People",
      "Of step before",
      "Share of who opened Mira",
    ]);
    expect(
      funnel.getByText(/Chats with Mira from inside the body confidence guide record no opening/)
    ).toBeTruthy();
    expect(screen.queryByRole("region", { name: /Keep this chat/ })).toBeNull();
  });

  it("dates each card by its release in production, and says what the team note means", () => {
    show(data());
    expect(
      region("Reply tools").getByText(/Recorded from 2 Dec 2026, the tools’ release\./)
    ).toBeTruthy();
    expect(region("“Make Mira yours” tip").getByText(/Recorded from 2 Dec 2026\./)).toBeTruthy();
    expect(
      region("Sidebar & menu").getByText(/Recorded from 2 Dec 2026, the sidebar’s release\./)
    ).toBeTruthy();
    expect(
      region("Settings").getByText(/Recorded from 2 Dec 2026, Settings’ release\./)
    ).toBeTruthy();
    expect(region("Voice").getByText(/Recorded from 2 Dec 2026, voice’s release\./)).toBeTruthy();
    expect(
      region("Ratings").getByText(/Recorded from 2 Dec 2026, the ratings’ release\./)
    ).toBeTruthy();
    expect(
      region("Safety and quality").getByText(/\(both recorded from 20 Nov 2026\)/)
    ).toBeTruthy();
    expect(
      screen.getByText(
        /from 20 Nov 2026, team browsers .*A team member’s browser that was never marked can’t be told from a visitor’s, so it is counted\. A deleted account’s events lose both links: they still count in the totals \(thumbs, crises, NPS answers\) but no longer as a person/
      )
    ).toBeTruthy();
    const versions = region("Replies by settings version");
    expect(versions.getByText(/deleting a chat or an account deletes its replies/)).toBeTruthy();
  });

  it("calls the replies by settings version what they are: the ones still stored", () => {
    show(
      data({
        replies: [
          {
            at: Date.parse("2026-12-06T10:00:00Z"),
            user_id: null,
            anon_id: "a",
            version: null,
            rating: 1,
          },
        ],
      })
    );
    expect(
      region("Replies by settings version").getByRole("columnheader", { name: "Stored replies" })
    ).toBeTruthy();
  });
});

describe("AP › Mira › Daily nudge emails, the switch", () => {
  const users = [
    account("on", "on@example.com", { nudges_on: true, remember_chats: true }),
    account("off", "off@example.com", { nudges_on: false, remember_chats: true }),
    account("forgets", "f@example.com", { nudges_on: true, remember_chats: false }),
    account("stopped", "s@example.com", {
      nudges_on: true,
      remember_chats: true,
      nudges_stopped_at: "2026-12-01T10:00:00Z",
    }),
    account("paused", "p@example.com", {
      nudges_on: true,
      remember_chats: true,
      nudges_paused_until: "2026-12-20T00:00:00Z",
    }),
    account("was-paused", "w@example.com", {
      nudges_on: true,
      remember_chats: true,
      nudges_paused_until: "2026-12-10T00:00:00Z",
    }),
    account("minor", "m@example.com", {
      nudges_on: true,
      remember_chats: true,
      minor_at: "2026-12-01T10:00:00Z",
    }),
    account("team", "eman@loveiq.org", { nudges_on: true, remember_chats: true }),
  ];

  it("counts the accounts the cron may write to, and whether the server sends at all", () => {
    expect(page(data({ users, nudgesOn: true })).nudgeStatus).toEqual({ on: true, accounts: 2 });
    expect(page(data({ users })).nudgeStatus).toEqual({ on: false, accounts: 2 });
  });

  it("says it on the board", () => {
    show(data({ users, nudgesOn: true }));
    expect(
      region("Daily nudge emails").getByText(
        /^Switched on \(MIRA_NUDGES_ENABLED\): 2 accounts can get one today\./
      )
    ).toBeTruthy();
    cleanup();
    show(data({ users }));
    expect(
      region("Daily nudge emails").getByText(
        /^Switched off on this server \(MIRA_NUDGES_ENABLED\): no nudge goes out\./
      )
    ).toBeTruthy();
  });
});

describe("AP › Mira › Sign-in, the account moments", () => {
  it("counts codes emailed, chats deleted and accounts deleted in the range, the team left out", () => {
    const d = data({
      users: [account("sam", "sam@loveiq.org")],
      events: [
        ev("chat_opened", { anon: "first" }, "2026-11-20T23:07:16Z"),
        ev("signup_code_sent", { anon: "a" }, "2026-12-05T15:01:39Z"),
        ev("signup_code_sent", { anon: "b" }, "2026-12-06T15:01:39Z"),
        ev("chat_deleted", { anon: "a" }, "2026-12-06T16:00:00Z"),
        ev("chat_deleted", { user: "sam" }, "2026-12-06T16:00:00Z"),
        ev("chat_deleted", { anon: "c" }, "2026-12-04T03:31:02Z"),
        ev("account_deleted", {}, "2026-12-07T10:00:00Z"),
      ],
    });
    expect(page(d).signIn).toMatchObject({ codesSent: 2, chatsDeleted: 1, accountsDeleted: 1 });
    show(d);
    const card = region("Sign-in");
    const box = (label: string) => card.getByText(label).closest("div")!;
    expect(box("Sign-in codes emailed")).toHaveTextContent("2");
    expect(box("Chats deleted")).toHaveTextContent("1");
    expect(box("Accounts deleted")).toHaveTextContent("1");
  });
});

describe("AP › Mira before Mira existed (her first record: 20 Nov 2026)", () => {
  it("draws no trend point and no settings week from before her, instead of zeros", () => {
    const p = page(data(), "2026-09-13", "2026-12-11");
    const spark = p.tiles.conversations!.spark;
    expect(p.tiles.conversations!.trend).toBe("Weekly · 14 Sep – 6 Dec · partial weeks left out");
    // The weeks of 14 Sep to 9 Nov end before 20 Nov; 16 Nov's holds her first record.
    expect(spark.slice(0, 9)).toEqual(Array(9).fill(null));
    expect(spark.slice(9)).toEqual([0, 0, 0]);
    // Settings reached production with the MVP on 2 Dec 2026: its weeks start at 30 Nov's, never
    // two weeks of 0 changes for a page nobody could open.
    expect(p.settings.weeks.map((w) => w.week)).toEqual(["2026-11-30", "2026-12-07"]);
  });
});

// Round 4, 13 Dec 2026: "Signed out: tried a part that needs an account 2 (200.0%)": the signed-out
// browsers were read as a share of the signed-in people.
describe("the Sidebar & menu card's signed-out rows", () => {
  const signedOut = () =>
    data({
      users: [account("u1", "u1@example.com")],
      events: [
        ev("chat_opened", { user: "u1" }, "2026-12-08T10:00:00Z"),
        ev("nav_locked_opened", { anon: "a" }, "2026-12-08T10:00:00Z"),
        ev("nav_locked_opened", { anon: "b" }, "2026-12-08T11:00:00Z"),
        ev("chat_opened", { anon: "c" }, "2026-12-08T12:00:00Z"),
      ],
    });

  it("read as a share of the signed-out browsers that used Mira", () => {
    show(signedOut());
    const card = region("Sidebar & menu");
    const row = card.getByText("Signed out: tried a part that needs an account").closest(".grid")!;
    expect(row.textContent).toContain("2 (66.7%)");
    expect(card.getByText(/The two signed-out rows count browsers/).textContent).toContain(
      "of the 3 that opened the chat or used the sidebar or menu in the range"
    );
  });

  // Round 4 (axe at 390px): ten tables scrolled sideways with nothing in them to take focus.
  it("lets a keyboard scroll every table that scrolls sideways", () => {
    show(signedOut());
    const boxes = [...document.querySelectorAll<HTMLElement>(".overflow-x-auto")];
    expect(boxes.length).toBeGreaterThanOrEqual(5);
    for (const box of boxes) {
      if (box.querySelector("button, a[href], input, select, textarea, [tabindex]")) continue;
      expect(box.tabIndex, box.textContent!.slice(0, 40)).toBe(0);
      expect(box.getAttribute("role")).toBe("region");
      expect(box.getAttribute("aria-label")).toMatch(/, scrolls sideways$/);
    }
  });
});
