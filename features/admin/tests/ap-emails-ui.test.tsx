// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  buildEmailsPage,
  type EmailsData,
  type Msg,
  type NewsletterData,
  type TemplateGroup,
} from "@features/admin/server/ap/emails";
import type { HoldoutReader } from "@features/admin/server/ap/email-holdout";
import { parseFilters } from "@features/admin/server/ap/filters";

const view = vi.hoisted(() => ({
  payload: null as unknown,
  url: "",
  query: null as unknown,
  bar: null as unknown,
}));
vi.mock("@features/admin/ui/hooks/useAdminFetch", () => ({
  useAdminFetch: (url: string, query: unknown) => {
    view.url = url;
    view.query = query;
    return { data: view.payload, loading: false, error: null, refetch: () => {} };
  },
}));
vi.mock("@features/admin/ui/ap/useApFilters", () => ({
  useApFilters: () => ({ params: { period: "30d" } }),
}));
vi.mock("@features/admin/ui/ap/ApFilterBar", () => ({
  default: (props: unknown) => {
    view.bar = props;
    return null;
  },
}));
vi.mock("@features/admin/ui/ap/csv", () => ({ exportTables: vi.fn() }));

import ApEmails from "@features/admin/ui/ap/ApEmails";
import { exportTables } from "@features/admin/ui/ap/csv";
import { activeKey, NAV } from "@features/admin/ui/ap/nav";

afterEach(cleanup);

const msg = (stage: string, day: string, over: Partial<Msg> = {}): Msg => ({
  stage,
  variant: null,
  sentAt: `${day}T09:00:00Z`,
  deliveredAt: `${day}T09:00:05Z`,
  openedAt: null,
  clickedAt: null,
  clickedMainAt: null,
  clickedOtherAt: null,
  bouncedAt: null,
  complainedAt: null,
  src: "google",
  med: "cpc",
  goalAt: null,
  goalReason: null,
  ...over,
});

function payload(
  scope: "overall" | "assessment",
  templates: TemplateGroup[] | null = null,
  holdout: HoldoutReader[] | null = null
) {
  const data: EmailsData = {
    msgs: [
      ...Array.from({ length: 24 }, (_, i) =>
        msg("unlock_feedback", "2026-11-12", { variant: i % 2 ? "A" : "B" })
      ),
      ...Array.from({ length: 22 }, () =>
        msg("72h_no_unlock", "2026-11-13", { clickedAt: "2026-11-14T10:00:00Z" })
      ),
      msg("invite_reminder_1", "2026-11-13"),
    ],
    tallies: [{ experiment: "survey-paused", arm: "a", day: "2026-11-12", event: "sent", n: 3 }],
    unsubs: [],
    finished: [{ day: "2026-11-12", src: "google", med: "cpc", n: 40 }],
  };
  return buildEmailsPage({
    data,
    previous: null,
    filters: parseFilters({ period: "custom", from: "2026-11-11", to: "2026-11-17" }, "2026-11-20"),
    templates,
    holdout,
    scope,
    today: "2026-11-20",
    now: new Date("2026-11-20T09:00:00Z"),
  });
}

/** December, with the newsletter: Email 2 sent to 11 (10 delivered), Email 1 on two days. */
function nlPayload(newsletter: NewsletterData | null = null, sent = true) {
  const day = "2026-12-08";
  const click = `${day}T10:00:00Z`;
  const two = (over: Partial<Msg> = {}) => msg("nl_loveiq_2", day, over);
  const data: EmailsData = {
    msgs: [
      ...(sent
        ? [
            ...Array.from({ length: 4 }, () => two({ clickedAt: click, clickedMainAt: click })),
            two({ clickedAt: click, clickedOtherAt: click }),
            ...Array.from({ length: 5 }, () => two()),
            two({ deliveredAt: null, bouncedAt: `${day}T09:00:05Z` }),
            msg("nl_loveiq_1", "2026-12-04"),
            msg("nl_loveiq_1", "2026-12-18"),
          ]
        : []),
      msg("72h_no_unlock", "2026-12-09"),
    ],
    tallies: [],
    unsubs: sent ? [{ campaign: "nl_loveiq_2", day, n: 1 }] : [],
    finished: [],
  };
  return buildEmailsPage({
    data,
    previous: null,
    newsletter,
    filters: parseFilters({ period: "custom", from: "2026-12-04", to: "2026-12-18" }, "2026-12-20"),
    scope: "overall",
    today: "2026-12-20",
    now: new Date("2026-12-20T09:00:00Z"),
  });
}

const tableRows = () =>
  within(screen.getByRole("table", { name: "Every email" }))
    .getAllByRole("row")
    .slice(1, -1) // the header row and the total row
    .map((r) => within(r).getAllByRole("cell")[0]!.textContent);

describe("the Emails page", () => {
  it("writes the clicks axis in whole tenths of a point, each line exactly", () => {
    // 5 of 100 is the highest weekly rate: the axis tops at 6.0%, a line every 1.5%.
    const base = payload("overall") as ReturnType<typeof buildEmailsPage>;
    view.payload = {
      ...base,
      weeks: [
        { label: "Wk 1", from: "2026-10-05", to: "2026-10-11", sent: 100, clicked: 5 },
        { label: "Wk 2", from: "2026-10-12", to: "2026-10-18", sent: 80, clicked: 2 },
      ],
    };
    render(<ApEmails scope="overall" />);
    const card = screen.getByRole("heading", { name: "Week by week" }).closest("section")!;
    for (const t of ["0.0%", "1.5%", "3.0%", "4.5%", "6.0%"])
      expect(within(card).getAllByText(t).length).toBeGreaterThan(0);
  });

  it("reads its scope's page and shows the design's sections", () => {
    view.payload = payload("overall");
    render(<ApEmails scope="overall" />);
    expect(view.url).toBe("/api/admin/ap/emails");
    expect(view.query).toEqual({ period: "30d", scope: "overall" });
    expect(screen.getByRole("heading", { level: 1, name: "Emails" })).toBeTruthy();
    for (const h of [
      "All emails",
      "By assessment",
      "By newsletter",
      "Every email",
      "Sent vs. kept back",
      "All emails by template",
      "Week by week",
    ]) {
      expect(screen.getByRole("heading", { name: h })).toBeTruthy();
    }
    // The bar shows the narrowing filters fixed: every email over all traffic.
    expect(view.bar).toMatchObject({
      scope: "overall",
      fixed: ["funnel", "source", "device", "tier", "visitor"],
    });
  });

  it("compares an email's readers with those kept back on both pages, or says it couldn't be read", () => {
    const readers: HoldoutReader[] = [
      ...Array.from({ length: 40 }, (_, i) => ({
        email: "price_reminder",
        held: false,
        over: true,
        bought: i < 4,
      })),
      ...Array.from({ length: 9 }, () => ({
        email: "price_reminder",
        held: true,
        over: true,
        bought: false,
      })),
    ];
    for (const scope of ["overall", "assessment"] as const) {
      view.payload = payload(scope, null, readers);
      render(<ApEmails scope={scope} />);
      const card = screen.getByRole("heading", { name: "Sent vs. kept back" }).closest("section")!;
      const row = within(card)
        .getByRole("rowheader", { name: "Price reminder" })
        .closest('[role="row"]') as HTMLElement;
      expect(
        within(row)
          .getAllByRole("cell")
          .map((c) => c.textContent)
      ).toEqual([
        "Buy the Core Archetype",
        "40",
        "4",
        "10.0%",
        "9",
        "0",
        "0.0%",
        "Too early: 9 of 30 kept-back readers so far",
      ]);
      // Assessment A's four on both pages, the Libido Blueprint's five on the overall one.
      expect(within(card).getAllByRole("rowheader")).toHaveLength(scope === "overall" ? 9 : 4);
      expect(card.textContent!.includes("the Libido Blueprint")).toBe(scope === "overall");
      // In the page's section links and in the CSV too.
      expect(screen.getByRole("link", { name: "Sent vs. kept back" }).getAttribute("href")).toBe(
        "#sent-vs-kept-back"
      );
      fireEvent.click(screen.getByRole("button", { name: "Export CSV" }));
      const [, tables] = vi.mocked(exportTables).mock.calls.at(-1)!;
      expect(tables.map((t) => t.name)).toContain("Sent vs. kept back");
      cleanup();
      view.payload = payload(scope);
      render(<ApEmails scope={scope} />);
      expect(screen.getByText(/readers kept back couldn’t be loaded just now/)).toBeTruthy();
      cleanup();
    }
  });

  // 1280 wide with a classic scrollbar: 1280 - 17 - 248 (the sidebar) - 2 x 38.4 (the page's 3vw)
  // - 2 x 24 (the card) - 2 (the table's border) = 888px for the table.
  it("fits Sent vs. kept back on a 1280 laptop without scrolling sideways", () => {
    view.payload = payload("overall", null, []);
    render(<ApEmails scope="overall" />);
    const card = screen.getByRole("heading", { name: "Sent vs. kept back" }).closest("section")!;
    expect(parseFloat(within(card).getByRole("table").style.minWidth)).toBeLessThanOrEqual(888);
  });

  it("lists every email by its template on the overall page, or says it couldn't be read", () => {
    const signIn: TemplateGroup = {
      template: "mira_sign_in",
      delivered: true,
      opened: false,
      clicked: true,
      bounced: false,
      complained: false,
      n: 4,
    };
    view.payload = payload("overall", [signIn]);
    render(<ApEmails scope="overall" />);
    const card = screen
      .getByRole("heading", { name: "All emails by template" })
      .closest("section")!;
    const row = within(card)
      .getByRole("rowheader", { name: "mira_sign_in" })
      .closest('[role="row"]') as HTMLElement;
    expect(
      within(row)
        .getAllByRole("cell")
        .map((c) => c.textContent)
    ).toEqual(["4", "4", "100.0%", "4", "100.0%", "4", "100.0%", "0", "0"]);
    cleanup();
    view.payload = payload("overall");
    render(<ApEmails scope="overall" />);
    expect(screen.getByText(/counts by template couldn’t be loaded just now/)).toBeTruthy();
    cleanup();
    view.payload = payload("assessment", [signIn]);
    render(<ApEmails scope="assessment" />);
    expect(screen.queryByRole("heading", { name: "All emails by template" })).toBeNull();
  });

  it("lists each email with its versions under it, and a goal it can't read as not tracked", () => {
    view.payload = payload("overall");
    render(<ApEmails scope="overall" />);
    const names = tableRows();
    const i = names.findIndex((n) => n?.startsWith("Why didn’t you unlock?"));
    expect(names.slice(i + 1, i + 3)).toEqual(["Version A", "Version B"]);
    const paused = within(screen.getByRole("table", { name: "Every email" }))
      .getAllByRole("row")
      .find((r) => r.textContent?.startsWith("Survey paused"))!;
    expect(paused.textContent).toMatch(/not tracked/);
  });

  it("filters by tab and by search, and sorts with the versions kept under their email", () => {
    view.payload = payload("assessment");
    render(<ApEmails scope="assessment" />);
    expect(screen.queryByRole("heading", { name: "By assessment" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Sharing" }));
    expect(tableRows().some((n) => n?.startsWith("Invite reminder · day 3"))).toBe(true);
    expect(tableRows().some((n) => n?.startsWith("Still locked"))).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "All funnels" }));
    fireEvent.change(screen.getByRole("searchbox", { name: "Search emails" }), {
      target: { value: "72 HOURS" },
    });
    expect(tableRows()).toHaveLength(1);
    expect(tableRows()[0]).toMatch(/^Still locked after 72 hours/);
    fireEvent.change(screen.getByRole("searchbox", { name: "Search emails" }), {
      target: { value: "" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sort by Sent" }));
    const sorted = tableRows();
    expect(sorted[0]).toMatch(/^Why didn’t you unlock\?/);
    expect(sorted.slice(1, 3)).toEqual(["Version A", "Version B"]);
    expect(sorted[3]).toMatch(/^Still locked after 72 hours/);
  });

  it("marks the best and worst rate in words for a screen reader, not by colour alone", () => {
    view.payload = payload("overall");
    render(<ApEmails scope="overall" />);
    expect(screen.getAllByText(/\(best\)/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/\(worst\)/).length).toBeGreaterThan(0);
  });
});

describe("By newsletter", () => {
  const section = () => screen.getByRole("heading", { name: "By newsletter" }).closest("section")!;
  const rowCells = (table: HTMLElement, name: string) =>
    within(
      within(table)
        .getAllByRole("row")
        .find((r) => r.textContent?.startsWith(name))!
    )
      .getAllByRole("cell")
      .map((c) => c.textContent);

  it("shows a card per newsletter, LoveIQ picked, and its issues' click-through on the main call to action and other links", () => {
    view.payload = nlPayload();
    render(<ApEmails scope="overall" />);
    const card = section();
    const loveiq = within(card).getByRole("button", { name: /^LoveIQ/ });
    const other = within(card).getByRole("button", { name: /^Other topics that will follow/ });
    expect(loveiq.getAttribute("aria-pressed")).toBe("true");
    expect(other.getAttribute("aria-pressed")).toBe("false");
    expect(loveiq.textContent).toContain(
      "The weekly LoveIQ newsletter: reading, statistics, practical tips and a deep dive."
    );
    // Two issues, 13 sent; 5 of the 12 delivered opened and clicked (a click is an open).
    expect(loveiq.textContent).toMatch(/Issues2Sent13Opened41\.7%Clicked41\.7%/);
    expect(other.textContent).toContain(
      "Newsletters on other topics show here from their first issue."
    );
    expect(other.textContent).toMatch(/Issues—Sent—Opened—Clicked—/);

    const table = within(card).getByRole("table", { name: "LoveIQ · issues" });
    expect(rowCells(table, "Email 2 · What 2,000+ people told us")).toEqual([
      "Email 2 · What 2,000+ people told usWhat over 2,000 people told us about what turns them on",
      "8 Dec",
      "11",
      "90.9%10",
      "50.0%5",
      "40.0%4 clicks",
      "10.0%1 click",
      "10.0%1",
    ]);
    // A drip email: the first and the last day it went out in the range.
    expect(rowCells(table, "Email 1 · Welcome")[1]).toBe("4 Dec – 18 Dec");
    const head = (label: string) =>
      within(table)
        .getAllByRole("columnheader")
        .find((h) => h.textContent?.startsWith(label))!;
    expect(head("Sent on").getAttribute("title")).toBe("The day the issue went out.");
    expect(head("CTR · main CTA").getAttribute("title")).toBe(
      "Click-through rate on the issue’s main call to action: clicks on it ÷ delivered, with the number of clicks."
    );
    expect(head("CTR · other links").getAttribute("title")).toBe(
      "Click-through rate on every other link in the issue: clicks on them ÷ delivered, with the number of clicks."
    );
    expect(within(card).getByRole("button", { name: "About CTR · main CTA" })).toBeTruthy();

    fireEvent.click(other);
    expect(other.getAttribute("aria-pressed")).toBe("true");
    expect(loveiq.getAttribute("aria-pressed")).toBe("false");
    expect(
      within(card).getByRole("table", { name: "Other topics that will follow · issues" })
        .textContent
    ).toContain("No newsletter on another topic has gone out yet.");
  });

  it("says when no LoveIQ issue has gone out yet, every card figure a dash", () => {
    view.payload = nlPayload(null, false);
    render(<ApEmails scope="overall" />);
    const card = section();
    expect(within(card).getByRole("table", { name: "LoveIQ · issues" }).textContent).toContain(
      "No LoveIQ newsletter issue has gone out yet."
    );
    const loveiq = within(card).getByRole("button", { name: /^LoveIQ/ });
    expect(within(loveiq).getAllByText("—")).toHaveLength(4);
  });

  it("shows the readers once there are any, and says when they could not be read", () => {
    view.payload = nlPayload({
      subscribers: [{ newsletter: "loveiq", active: 812, paused: 14 }],
      enrolled: [{ newsletter: "loveiq", source: "optin", n: 120 }],
      events: [
        { newsletter: "loveiq", kind: "unsubscribed", reason: "too_many", n: 4 },
        { newsletter: "loveiq", kind: "unsubscribed", reason: null, n: 3 },
        { newsletter: "loveiq", kind: "paused", reason: null, n: 2 },
      ],
    });
    render(<ApEmails scope="overall" />);
    const text = section().textContent ?? "";
    for (const part of [
      /Subscribers now\W*812\s*14 paused/,
      /Enrolled in the range\W*120/,
      /Why readers left\W*Too many emails4 · 57\.1%No reason given3 · 42\.9%/,
      /Kept with less instead\W*Paused for 30 days2Changed what they get0/,
    ]) {
      expect(text).toMatch(part);
    }
    for (const k of [
      "Subscribers now",
      "Enrolled in the range",
      "Why readers left",
      "Kept with less instead",
    ]) {
      expect(screen.getByRole("button", { name: `About ${k}` })).toBeTruthy();
    }
    cleanup();
    // Nothing yet: no figure shows.
    view.payload = nlPayload({ subscribers: [], enrolled: [], events: [] });
    render(<ApEmails scope="overall" />);
    expect(section().textContent).not.toMatch(
      /Subscribers now|Enrolled in the range|Why readers left|Kept with less|could not be loaded/
    );
    cleanup();
    view.payload = nlPayload(null);
    render(<ApEmails scope="overall" />);
    expect(section().textContent).toContain(
      "Subscriber figures could not be loaded just now. The issues above are complete."
    );
  });
});

describe("Every email's type", () => {
  it("shows the Type pill under the Assessment pill, sorts by both, and exports it", () => {
    view.payload = nlPayload();
    render(<ApEmails scope="overall" />);
    const table = screen.getByRole("table", { name: "Every email" });
    const sortBy = within(table).getByRole("button", { name: "Sort by Assessment & Type" });
    expect(sortBy.closest('[role="columnheader"]')!.getAttribute("title")).toBe(
      "Assessment, and the type of email under it: Systemic (sent by a reader’s journey) or Newsletter."
    );
    expect(sortBy.textContent).toContain("Assessment & Type");
    const group = (name: string) =>
      within(
        within(table)
          .getAllByRole("row")
          .find((r) => r.textContent?.startsWith(name))!
      ).getAllByRole("cell")[1]!.textContent;
    expect(group("Email 2 · What 2,000+ people told us")).toBe("No assessmentNewsletter");
    expect(group("Still locked after 72 hours")).toBe("Assessment ASystemic");

    fireEvent.click(screen.getByRole("button", { name: "Export CSV" }));
    const [, tables] = vi.mocked(exportTables).mock.calls.at(-1)!;
    const every = tables.find((x) => x.name === "Every email")!.table;
    const type = every.columns.findIndex((c) => c.label === "Type");
    expect(type).toBeGreaterThan(0);
    const value = (label: string) => every.rows.find((r) => r.label === label)!.values[type - 1];
    expect(value("Email 2 · What 2,000+ people told us")).toBe("Newsletter");
    expect(value("Still locked after 72 hours")).toBe("Systemic");
  });

  // Round 4, 13 Dec 2026 (axe): "Sort by Conversions" and "Sort by Assessment and type" left out
  // the words the buttons show (a soft hyphen, an ampersand): WCAG 2.5.3, label in name.
  it("names every sort button with the words it shows", () => {
    view.payload = nlPayload();
    render(<ApEmails scope="overall" />);
    const table = screen.getByRole("table", { name: "Every email" });
    const buttons = within(table).getAllByRole("button", { name: /^Sort by / });
    expect(buttons.length).toBeGreaterThan(8);
    for (const b of buttons) {
      expect(b.getAttribute("aria-label")).toContain(b.textContent);
      // A 24px target (WCAG 2.2, axe at 390px): 5px more above and below, pulled back in.
      expect(b).toHaveClass("py-[5px]", "-my-[5px]");
    }
    expect(within(table).getByRole("button", { name: "Sort by Conver\u00adsions" })).toBeTruthy();
  });

  // Round 4 (axe): the "Soon" and "No newsletter issue yet" cards were faded to 3.1:1, and an
  // email with no figures in the range faded its grey note to 3.6:1.
  it("draws what hasn't started yet dashed or with dashes, never faded", () => {
    view.payload = nlPayload();
    render(<ApEmails scope="overall" />);
    expect(document.querySelectorAll(".border-dashed").length).toBeGreaterThan(1);
    expect(document.querySelectorAll(".opacity-75, .opacity-80")).toHaveLength(0);
  });

  it("filters to a newsletter's issues, and says when none has been sent", () => {
    view.payload = nlPayload();
    render(<ApEmails scope="overall" />);
    fireEvent.click(screen.getByRole("button", { name: "Newsletter: LoveIQ" }));
    const names = tableRows();
    expect(names).toHaveLength(2);
    expect(names[0]).toMatch(/^Email 1 · Welcome/);
    expect(names[1]).toMatch(/^Email 2 · What 2,000\+ people told us/);
    cleanup();
    view.payload = nlPayload(null, false);
    render(<ApEmails scope="overall" />);
    fireEvent.click(screen.getByRole("button", { name: "Newsletter: LoveIQ" }));
    expect(screen.getByRole("table", { name: "Every email" }).textContent).toContain(
      "No LoveIQ newsletter issue is in this table yet. Each issue shows here once it is sent."
    );
  });
});

describe("the Libido Blueprint's emails", () => {
  const page = (msgs: Msg[]) =>
    buildEmailsPage({
      data: { msgs, tallies: [], unsubs: [], finished: [] },
      previous: null,
      filters: parseFilters(
        { period: "custom", from: "2026-12-31", to: "2027-01-06" },
        "2027-01-20"
      ),
      scope: "overall",
      today: "2027-01-20",
      now: new Date("2027-01-20T09:00:00Z"),
    });
  const card = () =>
    screen
      .getByText("Libido Blueprint", { selector: ".font-serif" })
      .closest("div.rounded-\\[16px\\]")!;

  it("have a pill, a tab and a card of their own, in the CSV too", () => {
    view.payload = page([
      msg("libido_price_reminder", "2027-01-02"),
      msg("72h_no_unlock", "2027-01-02"),
    ]);
    render(<ApEmails scope="overall" />);
    expect(card().textContent).toMatch(/Live.*1 email from its survey.*Sent1/);
    const name = "Libido Blueprint I4: The rest is still waiting";
    fireEvent.click(screen.getByRole("button", { name: "Libido Blueprint" }));
    expect(tableRows()).toHaveLength(1);
    const row = within(screen.getByRole("table", { name: "Every email" }))
      .getAllByRole("row")
      .find((r) => r.textContent?.startsWith(name))!;
    expect(within(row).getAllByRole("cell")[1]!.textContent).toBe("Libido BlueprintSystemic");
    fireEvent.click(screen.getByRole("button", { name: "Export CSV" }));
    const [, tables] = vi.mocked(exportTables).mock.calls.at(-1)!;
    const every = tables.find((x) => x.name === "Every email")!.table;
    const col = every.columns.findIndex((c) => c.label === "Assessment") - 1;
    expect(every.rows.find((r) => r.label === name)!.values[col]).toBe("Libido Blueprint");
    expect(every.rows.find((r) => r.label.startsWith("Still locked"))!.values[col]).toBe(
      "Assessment A"
    );
  });

  it("say so where none has gone out yet", () => {
    view.payload = page([]);
    render(<ApEmails scope="overall" />);
    expect(card().textContent).toMatch(/Soon.*show here once it launches/);
    fireEvent.click(screen.getByRole("button", { name: "Libido Blueprint" }));
    expect(screen.getByRole("table", { name: "Every email" }).textContent).toContain(
      "No Libido Blueprint email is in this table yet. Each email shows here once it is sent."
    );
  });
});

describe("what the page says about today's emails", () => {
  it("names the pre-unlock page, and pay to start's tabs only as retired, in a range they reach", () => {
    view.payload = payload("assessment");
    render(<ApEmails scope="assessment" />);
    const names = (screen.getByRole("group", { name: "Funnel" }).textContent ?? "").trim();
    expect(names).toContain("Pre-unlock page");
    expect(names).toContain("Pay to start · €29.99 (retired 27 Nov 2026)");
    expect(names).not.toMatch(/€1\.99 after the survey/);
    cleanup();
    // A December range starts after pay to start's last day: its tabs are gone.
    const dec = buildEmailsPage({
      data: { msgs: [], tallies: [], unsubs: [], finished: [] },
      previous: null,
      filters: parseFilters(
        { period: "custom", from: "2026-12-05", to: "2026-12-11" },
        "2026-12-12"
      ),
      scope: "assessment",
      today: "2026-12-12",
      now: new Date("2026-12-12T09:00:00Z"),
    });
    view.payload = dec;
    render(<ApEmails scope="assessment" />);
    expect(screen.getByRole("group", { name: "Funnel" }).textContent).not.toMatch(/Pay to start/);
  });

  it("gives the total row no share of submissions: a total isn't one email per survey", () => {
    view.payload = payload("overall");
    render(<ApEmails scope="overall" />);
    const rows = within(screen.getByRole("table", { name: "Every email" })).getAllByRole("row");
    const total = rows.at(-1)!;
    expect(total.textContent).toMatch(/^All emails/);
    expect(total.textContent).not.toMatch(/of submissions/);
    expect(rows.some((r) => /of submissions/.test(r.textContent ?? ""))).toBe(true);
  });

  it("keeps the tabs in one row that scrolls sideways on a phone", () => {
    view.payload = payload("overall");
    render(<ApEmails scope="overall" />);
    const pills = screen.getByRole("group", { name: "Assessment" });
    expect(pills.parentElement).toHaveClass("w-max");
    expect(pills.parentElement!.parentElement).toHaveClass("overflow-x-auto", "max-w-full");
  });

  it("greys a rate on fewer than 20 delivered in a grey that still reads at 4.5:1", () => {
    view.payload = payload("overall");
    render(<ApEmails scope="overall" />);
    const table = screen.getByRole("table", { name: "Every email" });
    const thin = within(table).getAllByText(/\(fewer than 20 delivered\)/);
    expect(thin.length).toBeGreaterThan(0);
    for (const word of thin) {
      const cell = word.parentElement!.parentElement!;
      expect(cell).toHaveClass("text-ap-muted");
      expect(cell).not.toHaveClass("text-ap-quiet");
    }
  });

  it("says the newsletter has no issue yet, and where the guide's email is counted", () => {
    view.payload = payload("overall");
    render(<ApEmails scope="overall" />);
    const card = screen.getByRole("heading", { name: "By assessment" }).closest("section")!;
    expect(card.textContent).toContain("No newsletter issue yet");
    expect(card.textContent).not.toContain("Nothing sent yet");
    expect(card.textContent).toContain(
      "Emails that stand on their own: the newsletter’s issues show here from their first send. The Body Confidence Guide’s buyer email is counted in All emails by template."
    );
  });

  it("writes one week label in four over a year, the rest in each bar's title", () => {
    const base = payload("overall") as ReturnType<typeof buildEmailsPage>;
    view.payload = {
      ...base,
      weeks: Array.from({ length: 40 }, (_, i) => ({
        label: `W${i}`,
        from: `2026-01-${String(i + 1).padStart(2, "0")}`,
        to: `2026-01-${String(i + 1).padStart(2, "0")}`,
        sent: 10,
        kept: 10,
        clicked: 1,
      })),
    };
    render(<ApEmails scope="overall" />);
    const card = screen.getByRole("heading", { name: "Week by week" }).closest("section")!;
    expect(within(card).getByText("W0")).toBeTruthy();
    expect(within(card).getByText("W4")).toBeTruthy();
    expect(within(card).queryByText("W1")).toBeNull();
    expect(within(card).getByTitle("W1: 10 sent, 1 clicked")).toBeTruthy();
    // A phone writes about four of them (round 4: they ran together at 320px).
    expect(within(card).getByText("W4").className).toContain("max-sm:hidden");
    expect(within(card).getByText("W12").className).not.toContain("max-sm:hidden");
  });

  // Round 4, 13 Dec 2026: 13 weeks' labels and counts ran together on a 320px phone.
  it("writes every week's label and count on a wide screen, about four of 13 on a phone", () => {
    const base = payload("overall") as ReturnType<typeof buildEmailsPage>;
    view.payload = {
      ...base,
      weeks: Array.from({ length: 13 }, (_, i) => ({
        label: `W${i}`,
        from: `2026-01-${String(i + 1).padStart(2, "0")}`,
        to: `2026-01-${String(i + 1).padStart(2, "0")}`,
        sent: 100 + i,
        kept: 10,
        clicked: 1,
      })),
    };
    render(<ApEmails scope="overall" />);
    const card = screen.getByRole("heading", { name: "Week by week" }).closest("section")!;
    const onPhone = (text: string) =>
      !within(card).getByText(text).className.includes("max-sm:hidden");
    expect(Array.from({ length: 13 }, (_, i) => onPhone(`W${i}`))).toEqual(
      Array.from({ length: 13 }, (_, i) => i % 4 === 0)
    );
    expect(Array.from({ length: 13 }, (_, i) => onPhone(String(100 + i)))).toEqual(
      Array.from({ length: 13 }, (_, i) => i % 4 === 0)
    );
    // Its clicks per email in a darker orange than the line: #c2650a read 4.1:1 (axe, round 4).
    const rates = [...card.querySelectorAll<HTMLElement>("span.tabular-nums")].filter(
      (s) => s.style.color
    );
    expect(rates).toHaveLength(13);
    for (const r of rates) expect(r.style.color).toBe("rgb(166, 85, 8)");
  });

  it("speaks of funnel tabs only on Assessment A's page", () => {
    view.payload = payload("overall");
    render(<ApEmails scope="overall" />);
    expect((view.bar as { fixedNote: string }).fixedNote).not.toMatch(/funnel tabs/);
    cleanup();
    view.payload = payload("assessment");
    render(<ApEmails scope="assessment" />);
    expect((view.bar as { fixedNote: string }).fixedNote).toMatch(/Its funnel tabs split/);
  });

  it("points to where the guide's buyer email and Mira's nudges are counted, and calls only the newsletter switched off", () => {
    view.payload = payload("overall");
    render(<ApEmails scope="overall" />);
    const card = screen.getByRole("heading", { name: "Every email" }).closest("section")!;
    expect(card.textContent).toMatch(/1 more newsletter issue is built and switched off/);
    expect(card.textContent).not.toMatch(/Mark’s rework/);
    expect(card.textContent).toMatch(
      /Body Confidence Guide’s buyer email \(sold from 11 Dec 2026\)/
    );
    expect(
      within(card).getByRole("link", { name: "Mira › Nudge emails" }).getAttribute("href")
    ).toBe("/admin/ap/mira#nudges");
    cleanup();
    view.payload = payload("assessment");
    render(<ApEmails scope="assessment" />);
    expect(screen.queryByRole("link", { name: "Mira › Nudge emails" })).toBeNull();
  });

  it("says from when the by-template table counts, with its info card", () => {
    view.payload = payload("overall", []);
    render(<ApEmails scope="overall" />);
    const card = screen
      .getByRole("heading", { name: "All emails by template" })
      .closest("section")!;
    expect(card.textContent).toMatch(/from 5 Dec 2026 \(20:23 Berlin\)/);
    expect(within(card).getByRole("button", { name: "About All emails by template" })).toBeTruthy();
  });
});

describe("the sidebar", () => {
  it("lists Emails under Reports and under Assessment A, and Promotional emails as soon", () => {
    const reports = NAV.find((g) => g.title === "Reports")!.items;
    expect(reports.map((x) => x.key)).toEqual([
      "focus",
      "emails",
      "optins",
      "meetbot",
      "libido",
      "promo",
    ]);
    expect(reports[1]).toMatchObject({ label: "Emails", href: "/admin/ap/emails", level: 1 });
    expect(reports[3]).toMatchObject({ label: "Meet bot", href: "/admin/ap/meet-bot" });
    expect(reports[5]).toMatchObject({ label: "Promotional emails", href: "", badge: "soon" });
    const items = NAV.flatMap((g) => g.items);
    const i = items.findIndex((x) => x.key === "a-unlock");
    expect(items[i + 1]).toMatchObject({
      key: "a-emails",
      href: "/admin/ap/assessment-a/emails",
      level: 2,
    });
    expect(activeKey("/admin/ap/emails")).toBe("emails");
    expect(activeKey("/admin/ap/assessment-a/emails")).toBe("a-emails");
  });
});
