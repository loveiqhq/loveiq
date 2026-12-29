import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mockVerifyAdminSession = vi.fn();
vi.mock("@features/admin/server/auth", () => ({
  verifyAdminSession: (...args: unknown[]) => mockVerifyAdminSession(...(args as [])),
}));
const mockCheckRateLimit = vi.fn();
vi.mock("@shared/http/ratelimit", () => ({
  checkRateLimit: (...args: unknown[]) => mockCheckRateLimit(...args),
  getClientIp: vi.fn().mockReturnValue("127.0.0.1"),
}));
const mockSupabaseFetch = vi.fn();
const mockFetchAllRows = vi.fn();
vi.mock("@features/admin/server/supabase", () => ({
  supabaseFetch: (...args: unknown[]) => mockSupabaseFetch(...args),
  fetchAllRows: (...args: unknown[]) => mockFetchAllRows(...args),
  countRows: vi.fn(),
  POSTGREST_MAX_ROWS: 1000,
}));
vi.mock("@shared/observability/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { GET } from "@/app/api/admin/ap/emails/route";
import {
  buildEmailsPage,
  clickTrend,
  COUNTED_FROM,
  countedFrom,
  countMsg,
  EMAIL_TAGS_FROM,
  EMAILS,
  fetchNoReader,
  FUNNEL_LAST_DAY,
  FUNNEL_NAMES,
  goalsByStage,
  LIBIDO_HELD_OUT,
  LIBIDO_STAGES,
  NO_READER,
  parseEmails,
  parseNewsletter,
  parseTemplates,
  readWindow,
  statOf,
  type EmailsData,
  type EmailsPayload,
  type Msg,
  type NewsletterData,
  type TemplateGroup,
} from "@features/admin/server/ap/emails";
import { EMAIL_NAMES } from "@features/attribution/server/slack-journey";
import { EMAIL_STAGES } from "@features/email-journeys/logic/catalog";
import { HELD_OUT_EMAILS } from "@features/email-journeys/logic/holdout";
import { fields, HOLDOUT_STAGES } from "@features/admin/ui/ap/fields/emails";
import { parseFilters } from "@features/admin/server/ap/filters";
import { FOLLOW_UPS, rule, type FollowUp } from "@features/libido-blueprint/logic/journey";
import { NEWSLETTERS, SERIES } from "@features/newsletter/logic/catalog";

const TODAY = "2026-11-20";
const NOW = new Date("2026-11-20T09:00:00Z");
const range = (from: string, to: string) => parseFilters({ period: "custom", from, to }, TODAY);

const msg = (stage: string, sentAt: string, over: Partial<Msg> = {}): Msg => ({
  stage,
  variant: null,
  sentAt,
  deliveredAt: null,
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
const at = (day: string, hm = "09:00") => `${day}T${hm}:00Z`;
const empty = (): EmailsData => ({ msgs: [], tallies: [], unsubs: [], finished: [] });
const def = (key: string) => EMAILS.find((d) => d.key === key)!;
const read = (data: EmailsData) => ({ data, cut: null, asOf: NOW.getTime() });

describe("the email registry", () => {
  it("names each stage once, and gives every goal a stage to read it by", () => {
    const stages = EMAILS.flatMap((d) => d.stages);
    expect(new Set(stages).size).toBe(stages.length);
    for (const d of EMAILS) if (d.goalKind) expect(d.stages.length, d.key).toBeGreaterThan(0);
    expect(goalsByStage()).toMatchObject({
      report_ready: "open_report",
      unlock_feedback: "answer",
      "72h_no_unlock": "buy_full",
      initial_gift: "open_report",
      what_199_opens: "buy_core",
    });
  });

  it("never reads a staging-polluted tally, and never both sources on one day", () => {
    const tests = EMAILS.flatMap((d) => (d.tally ? [d.tally.experiment] : []));
    // Survey done's and the receipts' daily counts also hold staging's test emails.
    for (const t of ["survey-complete", "purchase-full_report", "purchase-all_reports"]) {
      expect(tests).not.toContain(t);
    }
    for (const d of EMAILS) {
      if (d.tally && d.readerFrom && d.stages.length) {
        expect(d.tally.to && d.tally.to < d.readerFrom, d.key).toBe(true);
      }
    }
    // Share and invite are read from their tallies only once test sends can't reach them.
    expect(def("report_share").tally!.from).toBe(EMAIL_TAGS_FROM);
    expect(def("invite").tally!.from).toBe(EMAIL_TAGS_FROM);
  });

  it("lists the newsletter's issues as its catalog names them, each with its goal, the unsent two switched off", () => {
    const issues = EMAILS.filter((d) => d.kind === "newsletter");
    expect(issues.map((d) => d.stages)).toEqual(SERIES.map((s) => [s.stage]));
    for (const s of SERIES) {
      const d = EMAILS.find((x) => x.stages.includes(s.stage))!;
      // A newsletter goes to readers of any funnel: tied to no assessment, and in no funnel.
      expect(d, s.stage).toMatchObject({
        name: s.name,
        newsletter: "loveiq",
        assessment: null,
        funnel: null,
        readerFrom: "2026-12-04",
        unsub: [s.stage],
        live: false,
      });
      expect(d.also, s.stage).toBeUndefined();
      expect(d.goalKind ?? null, s.stage).toBe(s.goal);
      expect(d.goalKind || d.goalNote, s.stage).toBeTruthy();
    }
    expect(goalsByStage()).toMatchObject({
      nl_loveiq_2: "open_report",
      nl_loveiq_3: "buy_full",
      nl_loveiq_5: "open_report",
    });
    expect(goalsByStage().nl_loveiq_1).toBeUndefined();
    // On since 14 Dec 2026 but email 4, sent once; email 6 and the second guide's wait.
    expect(issues.filter((d) => d.switchedOff).map((d) => d.key)).toEqual([
      "nl_loveiq_6",
      "nl_loveiq_7",
    ]);
    expect(issues.find((d) => d.key === "nl_loveiq_4")!.ended).toBe("sent once, 14 to 16 Dec 2026");
  });

  it("lists every Libido Blueprint email under its own assessment, by the name Slack gives it", () => {
    const libido = EMAILS.filter((d) => d.assessment === "libido");
    expect(libido.map((d) => d.key).sort()).toEqual(
      [
        ...Object.keys(FOLLOW_UPS),
        "libido_report_paid",
        "libido_report_ready",
        "libido_retake_reminder",
        "libido_state_of_desire",
      ].sort()
    );
    expect(LIBIDO_STAGES).toEqual(libido.map((d) => d.key));
    for (const d of libido) {
      expect(d, d.key).toMatchObject({
        name: EMAIL_NAMES.get(d.key),
        kind: "systemic",
        stages: [d.key],
        readerFrom: "2026-12-29",
        funnel: null,
        live: false,
        // The reader asked for the reminder: it carries no unsubscribe link.
        unsub: d.key === "libido_retake_reminder" ? [] : [d.key],
      });
      // A goal is read, or the row says why it can't be.
      expect(Boolean(d.goalKind), d.key).toBe(!d.goalNote);
    }
    const selling = libido.filter((d) => d.goalKind === "buy_full").map((d) => d.key);
    expect(selling).toEqual([
      "libido_full_report",
      "libido_choose_price",
      "libido_price_reminder",
      "libido_rest_of_report",
      "libido_chapter_teaser",
      "libido_still_yours",
    ]);
    // Only an email that sells something can be read against the readers it is kept back from.
    expect(LIBIDO_HELD_OUT).toEqual(selling.filter((k) => !rule(k as FollowUp).everyone));
  });

  it("types every other email as systemic, and names each newsletter issue's newsletter", () => {
    const ours = NEWSLETTERS.map((n) => n.key as string);
    for (const d of EMAILS) {
      if (d.kind === "systemic") expect(d.newsletter, d.key).toBeUndefined();
      else expect(ours, d.key).toContain(d.newsletter);
    }
    expect(EMAILS.filter((d) => d.kind === "systemic").length).toBe(EMAILS.length - SERIES.length);
  });

  it("gives each issue the subject line its email is sent with", () => {
    const series = readFileSync("features/newsletter/emails/series.ts", "utf8");
    for (const d of EMAILS.filter((x) => x.kind === "newsletter")) {
      expect(d.subject, d.key).toBeTruthy();
      expect(series, d.key).toContain(JSON.stringify(d.subject));
    }
  });

  it("names every email the journeys send with a reader, and survey paused's two, so none is missing", () => {
    const named = new Set(EMAILS.flatMap((d) => d.stages));
    // Pay to start's go before there is a survey (no `sub`) and stopped with it on 27 Nov 2026.
    // Survey paused's two (R1, R2) are read from their send log.
    expect(NO_READER).toEqual([EMAIL_STAGES.r1, EMAIL_STAGES.r2]);
    const noReader = new Set([
      EMAIL_STAGES.s2,
      EMAIL_STAGES.s3,
      EMAIL_STAGES.s4,
      EMAIL_STAGES.s5,
      EMAIL_STAGES.r1Pts,
      EMAIL_STAGES.r2Pts,
    ]);
    for (const s of Object.values(EMAIL_STAGES)) {
      if (!noReader.has(s)) expect(named.has(s), s).toBe(true);
    }
  });
});

describe("what is live today (12 Dec 2026)", () => {
  it("lists Mark's reworked emails as live, on since 18 Nov 2026, and only the newsletter as switched off", () => {
    for (const k of [
      "what_199_opens",
      "gift_unopened",
      "core_unlocked",
      "full_unlocked",
      "back_into_report",
      "survey_paused_2",
    ]) {
      expect(def(k), k).toMatchObject({ live: true });
      expect(def(k).switchedOff, k).toBeUndefined();
    }
    expect(EMAILS.filter((d) => d.switchedOff).every((d) => d.kind === "newsletter")).toBe(true);
  });

  it("lists a retired email as not live, with when and why it stopped", () => {
    expect(def("unlock_feedback")).toMatchObject({
      live: false,
      ended: "off since 22 Oct 2026, last sent 3 Nov 2026",
    });
    expect(def("h72").live).toBe(false);
    expect(def("h72").ended).toMatch(/^last sent 30 Oct 2026/);
    expect(def("receipt_initial")).toMatchObject({
      live: false,
      ended: "replaced by Core Archetype unlocked on 18 Nov 2026",
    });
    for (const k of [
      "pts_confirm",
      "pts_report_ready",
      "pts_report_unlocked",
      "pts_initial_unlocked",
    ]) {
      expect(def(k), k).toMatchObject({ live: false, ended: "pay to start, retired 27 Nov 2026" });
    }
  });

  it("names the pre-unlock page as today's, pay to start as retired, and no €1.99 on a live email", () => {
    expect(FUNNEL_NAMES.gate).toBe("Pre-unlock page");
    expect(FUNNEL_NAMES.full).toBe("Pay to start · €29.99 (retired 27 Nov 2026)");
    expect(FUNNEL_NAMES.pre).toBe("Pay to start · €1.99 (retired 27 Nov 2026)");
    expect(FUNNEL_LAST_DAY).toEqual({ full: "2026-11-27", pre: "2026-11-27" });
    for (const d of EMAILS.filter((x) => x.live)) {
      expect(`${d.name} ${d.goal}`, d.key).not.toMatch(/€1\.99|[Pp]ay to start/);
    }
    // Every reader Survey done reaches (counted from 11 Nov 2026) meets the pre-unlock page.
    expect(def("report_ready")).toMatchObject({ funnel: "gate" });
    expect(def("report_ready").also).toBeUndefined();
  });

  it("counts each unsubscribe campaign on one row, Core Archetype unlocked's on its own", () => {
    const owners = new Map<string, string[]>();
    for (const d of EMAILS)
      for (const c of d.unsub) owners.set(c, [...(owners.get(c) ?? []), d.key]);
    for (const [c, keys] of owners) expect(keys, c).toHaveLength(1);
    expect(owners.get("initial_unlocked")).toEqual(["core_unlocked"]);
    expect(owners.get("report_unlocked")).toEqual(["receipt_full"]);
    // From the day the receipt it replaced was counted: no unsubscribe of theirs falls between.
    expect(countedFrom(def("core_unlocked"))! <= countedFrom(def("receipt_initial"))!).toBe(true);
  });

  it("marks the tests that are over: Survey done's and survey paused's A/B, and the unlock email's subject lines", () => {
    expect(def("report_ready").testEnded).toMatch(/ended 18 Nov 2026/);
    // Survey paused's test had its own end: its last sends, B's on 28 Sep and A's on 18 Oct.
    expect(def("survey_paused").testEnded).toBe(
      "its A/B test's last emails went out on 28 Sep (B) and 18 Oct 2026 (A); the redesign (No version) replaced both on 18 Nov 2026"
    );
    expect(def("unlock_feedback").testEnded).toMatch(/\(#8\) ended 23 Nov 2026 without a winner/);
  });
});

describe("counting one email", () => {
  it("lets a click imply an open and an open a delivery", () => {
    const c = countMsg(
      msg("h", at("2026-11-12"), { clickedAt: at("2026-11-12", "10:00") }),
      undefined
    );
    expect(c).toMatchObject({ delivered: true, opened: true, clicked: true });
  });

  it("counts an answer to the unlock question as a click, not a scanner's or one without a reason", () => {
    const base = { deliveredAt: at("2026-11-12", "09:00") };
    const real = countMsg(
      msg("unlock_feedback", at("2026-11-12"), {
        ...base,
        goalAt: at("2026-11-12", "09:30"),
        goalReason: "too_expensive",
      }),
      "answer"
    );
    expect(real).toMatchObject({ goal: true, clicked: true, opened: true });
    expect(real.clickAt).toBe(at("2026-11-12", "09:30"));
    const fast = countMsg(
      msg("unlock_feedback", at("2026-11-12"), {
        ...base,
        goalAt: "2026-11-12T09:00:01Z",
        goalReason: "too_expensive",
      }),
      "answer"
    );
    expect(fast).toMatchObject({ goal: false, clicked: false });
    const noReason = countMsg(
      msg("unlock_feedback", at("2026-11-12"), {
        ...base,
        goalAt: at("2026-11-12", "09:30"),
        goalReason: "hacked",
      }),
      "answer"
    );
    expect(noReason.goal).toBe(false);
  });

  it("keeps a newsletter's clicks on its main call to action and on its other links apart, each one a click", () => {
    const main = countMsg(
      msg("nl_loveiq_2", at("2026-12-08"), { clickedMainAt: at("2026-12-08", "10:00") }),
      "open_report"
    );
    // The click's own row lost: its kind still makes it a click, an open and a delivery.
    expect(main).toMatchObject({
      delivered: true,
      opened: true,
      clicked: true,
      clickedMain: true,
      clickedOther: false,
    });
    expect(main.clickAt).toBe(at("2026-12-08", "10:00"));
    const both = countMsg(
      msg("nl_loveiq_2", at("2026-12-08"), {
        clickedMainAt: at("2026-12-08", "12:00"),
        clickedOtherAt: at("2026-12-08", "11:00"),
      }),
      undefined
    );
    expect(both).toMatchObject({ clicked: true, clickedMain: true, clickedOther: true });
    expect(both.clickAt).toBe(at("2026-12-08", "11:00")); // the first of them
    const cut = countMsg(
      msg("nl_loveiq_2", at("2026-12-08"), {
        deliveredAt: at("2026-12-08"),
        clickedAt: at("2026-12-10"),
        clickedMainAt: at("2026-12-10"),
      }),
      undefined,
      Date.parse(at("2026-12-09"))
    );
    expect(cut).toMatchObject({ delivered: true, clicked: false, clickedMain: false });
  });

  it("reads an email as it stood at the cut (the period before at the same age)", () => {
    const m = msg("h", at("2026-11-12"), {
      deliveredAt: at("2026-11-12", "09:01"),
      openedAt: at("2026-11-14"),
      goalAt: at("2026-11-15"),
    });
    const c = countMsg(m, "open_report", Date.parse(at("2026-11-13")));
    expect(c).toMatchObject({ delivered: true, opened: false, goal: false });
  });
});

describe("one email over a range", () => {
  it("counts per reader by the send day, from the day it is counted, our probes left out", () => {
    const data = empty();
    data.msgs = [
      msg("report_ready", at("2026-11-10"), { deliveredAt: at("2026-11-10") }), // before it is counted
      msg("report_ready", at(EMAIL_TAGS_FROM), {
        deliveredAt: at(EMAIL_TAGS_FROM),
        goalAt: at(EMAIL_TAGS_FROM, "12:00"),
      }),
      msg("report_ready", at("2026-11-12"), { bouncedAt: at("2026-11-12") }),
      msg("report_ready", at("2026-11-12"), {
        src: "prod-verification",
        med: null,
        deliveredAt: at("2026-11-12"),
      }),
      msg("report_ready", at("2026-11-12"), {
        src: null,
        med: "probe",
        deliveredAt: at("2026-11-12"),
      }),
      msg("report_ready", at("2026-11-19"), { deliveredAt: at("2026-11-19") }), // after the range
    ];
    const s = statOf(def("report_ready"), read(data), "2026-11-01", "2026-11-15");
    expect(s).toMatchObject({ sent: 2, delivered: 1, bounced: 1, conv: 1, convSent: 2 });
  });

  it("counts a newsletter issue's main call to action and other links once per email, of the delivered", () => {
    const data = empty();
    const day = "2026-12-08";
    const sent = (over: Partial<Msg> = {}) =>
      msg("nl_loveiq_2", at(day), { deliveredAt: at(day, "09:01"), ...over });
    data.msgs = [
      sent({ clickedAt: at(day, "10:00"), clickedMainAt: at(day, "10:00") }),
      sent({ clickedAt: at(day, "10:00"), clickedOtherAt: at(day, "10:00") }),
      sent({
        clickedAt: at(day, "10:00"),
        clickedMainAt: at(day, "10:05"),
        clickedOtherAt: at(day, "10:00"),
      }),
      sent(),
      msg("nl_loveiq_2", at(day), { bouncedAt: at(day, "09:01") }),
      sent({ clickedMainAt: at(day, "10:00"), src: "prod-verification", med: null }), // a probe
      msg("nl_loveiq_2", at("2026-12-03"), { clickedMainAt: at("2026-12-03") }), // before it is counted
    ];
    const s = statOf(def("nl_loveiq_2"), read(data), "2026-12-01", "2026-12-14");
    expect(s).toMatchObject({
      sent: 5,
      delivered: 4,
      clicked: 3,
      clickedMain: 2,
      clickedOther: 2,
    });
    // A systemic email has no such links: its counts stay 0.
    data.msgs = [msg("72h_no_unlock", at(day), { clickedAt: at(day, "10:00") })];
    expect(statOf(def("h72"), read(data), "2026-12-01", "2026-12-14")).toMatchObject({
      clicked: 1,
      clickedMain: 0,
      clickedOther: 0,
    });
  });

  it("knows no open of an email sent before open tracking, read per reader too", () => {
    const data = empty();
    data.msgs = [
      msg("newsletter_x", at("2026-10-14"), { deliveredAt: at("2026-10-14") }),
      msg("newsletter_x", at("2026-10-17"), {
        deliveredAt: at("2026-10-17"),
        openedAt: at("2026-10-18"),
      }),
    ];
    const page = buildEmailsPage({
      data,
      previous: null,
      filters: range("2026-10-10", "2026-10-20"),
      scope: "overall",
      today: TODAY,
      now: NOW,
    });
    expect(page.rows.find((r) => r.key === "stage:newsletter_x")!.stat).toMatchObject({
      sent: 2,
      delivered: 2,
      opened: 1,
      openBase: 1,
    });
  });

  it("lists versions only when an email went out as two or more", () => {
    const data = empty();
    data.msgs = [
      msg("72h_no_unlock", at("2026-11-12"), { variant: "a", deliveredAt: at("2026-11-12") }),
      msg("72h_no_unlock", at("2026-11-13"), { variant: "a", deliveredAt: at("2026-11-13") }),
    ];
    const page = buildEmailsPage({
      data,
      previous: null,
      filters: range("2026-11-11", "2026-11-17"),
      scope: "overall",
      today: TODAY,
      now: NOW,
    });
    expect(page.rows.filter((r) => r.key === "h72")).toHaveLength(1);
  });

  it("reads a goal only once its 7 days are over, so a new email isn't ranked on misses", () => {
    const data = empty();
    data.msgs = [
      msg("72h_no_unlock", at("2026-11-10"), {
        deliveredAt: at("2026-11-10"),
        goalAt: at("2026-11-11"),
      }),
      msg("72h_no_unlock", at("2026-11-12"), { deliveredAt: at("2026-11-12") }),
      msg("72h_no_unlock", at("2026-11-19"), { deliveredAt: at("2026-11-19") }), // a day old on 20 Nov
    ];
    const s = statOf(def("h72"), read(data), "2026-11-01", "2026-11-19");
    expect(s).toMatchObject({ sent: 3, conv: 1, convSent: 2 });
  });

  it("reads Resend's daily tallies by the event's day, opens only from 16 Oct", () => {
    const data = empty();
    const t = (day: string, event: string, n: number, arm = "a") => ({
      experiment: "survey-paused",
      arm,
      day,
      event,
      n,
    });
    data.tallies = [
      t("2026-10-14", "sent", 4),
      t("2026-10-14", "delivered", 4),
      t("2026-10-17", "sent", 2),
      t("2026-10-17", "delivered", 1),
      t("2026-10-17", "bounced", 1),
      t("2026-10-17", "opened", 1),
      t("2026-10-17", "clicked", 2),
      t("2026-10-17", "sent", 1, "b"),
      { experiment: "survey-complete", arm: "a", day: "2026-10-17", event: "sent", n: 99 },
    ];
    const s = statOf(def("survey_paused"), read(data), "2026-10-10", "2026-10-20");
    expect(s).toMatchObject({
      sent: 7,
      delivered: 5,
      openBase: 1,
      opened: 1,
      clicked: 2,
      bounced: 1,
      conv: null,
    });
    expect(statOf(def("survey_paused"), read(data), "2026-10-10", "2026-10-20", "b").sent).toBe(1);
  });

  it("caps a version's opens, clicks and complaints from its daily counts at the emails it delivered", () => {
    // Invite's version B (round 4, 13 Dec 2026): 1 delivered and 2 opens read "Opened 200.0%".
    // A daily count counts events, so one reader opening twice counts twice.
    const data = empty();
    const t = (arm: string, event: string, n: number) => ({
      experiment: "invite",
      arm,
      day: "2026-12-01",
      event,
      n,
    });
    data.tallies = [
      t("a", "sent", 4),
      t("a", "delivered", 4),
      t("a", "opened", 1),
      t("b", "sent", 1),
      t("b", "delivered", 1),
      t("b", "opened", 2),
      t("b", "clicked", 3),
      t("b", "complained", 2),
    ];
    const r = read(data);
    expect(statOf(def("invite"), r, "2026-11-20", "2026-12-12", "b")).toMatchObject({
      delivered: 1,
      openBase: 1,
      opened: 1,
      clicked: 1,
      complained: 1,
    });
    // The email as a whole: each version capped, then added, so B's second open is no A reader's.
    expect(statOf(def("invite"), r, "2026-11-20", "2026-12-12")).toMatchObject({
      sent: 5,
      delivered: 5,
      openBase: 5,
      opened: 2,
      clicked: 1,
      complained: 1,
    });
  });

  it("counts survey paused from its daily counts to 18 Oct 2026, then each send from its log, one kept without events in no share", () => {
    const data = empty();
    const t = (day: string, event: string, n: number) => ({
      experiment: "survey-paused",
      arm: "a",
      day,
      event,
      n,
    });
    data.tallies = [
      t("2026-10-17", "sent", 2),
      t("2026-10-17", "delivered", 2),
      // After the daily counts end: never read, the send log has it.
      t("2026-11-30", "sent", 5),
    ];
    data.msgs = [
      // Before 5 Dec 2026 no event of it was kept.
      msg("survey_paused", at("2026-11-27"), { src: null, med: null, kept: false }),
      msg("survey_paused", at("2026-12-09"), {
        src: null,
        med: null,
        kept: true,
        deliveredAt: at("2026-12-09", "09:01"),
      }),
      msg("survey_paused_2", at("2026-12-11"), {
        src: null,
        med: null,
        kept: true,
        deliveredAt: at("2026-12-11", "09:01"),
      }),
    ];
    const r = read(data);
    expect(statOf(def("survey_paused"), r, "2026-10-01", "2026-12-11")).toMatchObject({
      sent: 4,
      kept: 3,
      delivered: 3,
      conv: null,
    });
    expect(statOf(def("survey_paused_2"), r, "2026-10-01", "2026-12-11")).toMatchObject({
      sent: 1,
      kept: 1,
      delivered: 1,
    });
  });

  it("counts an unsubscribe by its campaign, only on days its email is counted", () => {
    const data = empty();
    data.unsubs = [
      { campaign: "survey_complete", day: "2026-11-05", n: 3 }, // before Survey done is counted
      { campaign: "survey_complete", day: "2026-11-12", n: 2 },
      { campaign: "unlock_feedback", day: "2026-11-12", n: 7 },
      { campaign: null, day: "2026-11-12", n: 9 },
    ];
    expect(statOf(def("report_ready"), read(data), "2026-11-01", "2026-11-15").unsub).toBe(2);
  });
});

describe("the page", () => {
  function data(): EmailsData {
    const d = empty();
    const uf = (i: number, over: Partial<Msg> = {}) =>
      msg("unlock_feedback", at("2026-11-12", `0${i % 10}:00`), {
        variant: i % 2 ? "A" : "B",
        deliveredAt: at("2026-11-12", "09:00"),
        ...over,
      });
    d.msgs = [
      ...Array.from({ length: 50 }, (_, i) => uf(i)),
      uf(1, {
        clickedAt: at("2026-11-13"),
        goalAt: at("2026-11-13", "10:00"),
        goalReason: "too_expensive",
      }),
      ...Array.from({ length: 25 }, () =>
        msg("72h_no_unlock", at("2026-11-13"), {
          deliveredAt: at("2026-11-13"),
          clickedAt: at("2026-11-14"),
        })
      ),
      msg("newsletter_dec", at("2026-11-13"), { deliveredAt: at("2026-11-13") }),
    ];
    d.finished = [
      { day: "2026-11-12", src: "google", med: "cpc", n: 10 },
      { day: "2026-11-12", src: "verify", med: null, n: 5 },
    ];
    return d;
  }

  it("lists every live email, an off one only once it sends, and a stage it doesn't know on the overall page only", () => {
    const f = range("2026-11-11", "2026-11-17");
    const overall = buildEmailsPage({
      data: data(),
      previous: null,
      filters: f,
      scope: "overall",
      today: TODAY,
      now: NOW,
    });
    const keys = overall.rows.filter((r) => r.version === null).map((r) => r.key);
    expect(keys).toContain("report_ready");
    // Live with none sent in the range; retired and not sent in it: not listed.
    expect(keys).toContain("what_199_opens");
    expect(keys).toContain("survey_paused_2");
    expect(keys).not.toContain("pts_confirm");
    expect(keys).not.toContain("receipt_initial");
    expect(keys).toContain("stage:newsletter_dec");
    // The newsletter's email 6 and the second guide's are switched off.
    expect(overall.off).toBe(2);
    // A retired email that sent in the range: listed, saying since when it isn't sent.
    expect(overall.rows.find((r) => r.key === "h72")!.note).toMatch(/^last sent 30 Oct 2026/);
    // The tile counts the emails that went out, not every row.
    expect(overall.tiles.find((t) => t.key === "sent")!.foot).toBe("3 email types");
    expect(overall.byAssessment.find((a) => a.name === "Not tied to an assessment")).toMatchObject({
      status: "live",
      emails: 1,
    });
    const assessment = buildEmailsPage({
      data: data(),
      previous: null,
      filters: f,
      scope: "assessment",
      today: TODAY,
      now: NOW,
    });
    expect(assessment.rows.some((r) => r.key === "stage:newsletter_dec")).toBe(false);
    expect(assessment.byAssessment).toEqual([]);
  });

  it("gives the Libido Blueprint a card and rows of its own from its first email, and no share of LoveIQ's surveys", () => {
    const page = (msgs: Msg[], scope: "overall" | "assessment" = "overall") =>
      buildEmailsPage({
        data: {
          ...empty(),
          msgs,
          finished: [{ day: "2027-01-02", src: "google", med: "cpc", n: 40 }],
        },
        previous: null,
        filters: parseFilters(
          { period: "custom", from: "2026-12-31", to: "2027-01-06" },
          "2027-01-20"
        ),
        scope,
        today: "2027-01-20",
        now: new Date("2027-01-20T09:00:00Z"),
      });
    const card = (p: EmailsPayload) => p.byAssessment.find((a) => a.name === "Libido Blueprint");
    const libidoRows = (p: EmailsPayload) => p.rows.filter((r) => r.assessment === "libido");
    // LoveIQ's own on the same day: neither card holds the other's.
    const before = page([msg("report_ready", at("2027-01-02"))]);
    expect(card(before)).toEqual({
      name: "Libido Blueprint",
      status: "soon",
      stat: null,
      emails: 0,
    });
    expect(libidoRows(before)).toEqual([]);

    const sent = [
      msg("report_ready", at("2027-01-02")),
      msg("libido_price_reminder", at("2027-01-02"), { goalAt: at("2027-01-04") }),
      msg("libido_price_reminder", at("2027-01-03")),
      msg("libido_report_ready", at("2027-01-03")),
    ];
    const after = page(sent);
    expect(card(after)).toMatchObject({ status: "live", emails: 2, stat: { sent: 3 } });
    expect(after.byAssessment.find((a) => a.name === "Assessment A")!.stat!.sent).toBe(1);
    expect(after.byAssessment.find((a) => a.name === "Not tied to an assessment")!.stat).toBeNull();
    const reminder = libidoRows(after).find((r) => r.key === "libido_price_reminder")!;
    expect(reminder).toMatchObject({ funnel: null, finished: 0, stat: { sent: 2, conv: 1 } });
    expect(libidoRows(after).find((r) => r.key === "libido_report_ready")).toMatchObject({
      stat: { sent: 1, conv: null },
      goalNote: expect.stringMatching(/click/),
    });
    expect(libidoRows(page(sent, "assessment"))).toEqual([]);
  });

  it("splits a test's versions under its email, and marks the best of them", () => {
    const page = buildEmailsPage({
      data: data(),
      previous: null,
      filters: range("2026-11-11", "2026-11-17"),
      scope: "overall",
      today: TODAY,
      now: NOW,
    });
    const versions = page.rows.filter((r) => r.key === "unlock_feedback" && r.version !== null);
    expect(versions.map((v) => v.name)).toEqual(["Version A", "Version B"]);
    expect(versions[0]!.stat).toMatchObject({ sent: 26, conv: 1, unsub: null });
    // Its subject test (#8) ended on 23 Nov 2026 without a winner: no version is the best.
    expect(versions.map((v) => v.standing.conv)).toEqual(["plain", "plain"]);
    expect(page.rows.find((r) => r.key === "unlock_feedback" && r.version === null)!.note).toBe(
      "off since 22 Oct 2026, last sent 3 Nov 2026 · its subject test (#8) ended 23 Nov 2026 without a winner"
    );
    // A test still running marks its best version.
    const d = empty();
    d.msgs = (["a", "b"] as const).flatMap((v) =>
      Array.from({ length: 20 }, (_, i) =>
        msg("receipt_all_reports", at("2026-12-05"), {
          variant: v,
          deliveredAt: at("2026-12-05", "09:01"),
          clickedAt: v === "a" && i < 4 ? at("2026-12-05", "10:00") : null,
        })
      )
    );
    const running = buildEmailsPage({
      data: d,
      previous: null,
      filters: parseFilters(
        { period: "custom", from: "2026-12-05", to: "2026-12-11" },
        "2026-12-12"
      ),
      scope: "overall",
      today: "2026-12-12",
      now: new Date("2026-12-12T09:00:00Z"),
    });
    const all = running.rows.filter((r) => r.key === "receipt_all" && r.version !== null);
    expect(all.map((v) => [v.name, v.standing.click])).toEqual([
      ["Version A", "best"],
      ["Version B", "plain"],
    ]);
    expect(
      running.rows.find((r) => r.key === "receipt_all" && r.version === null)!.note
    ).toBeNull();
  });

  it("ranks emails with 20 or more delivered, greys the rest", () => {
    const page = buildEmailsPage({
      data: data(),
      previous: null,
      filters: range("2026-11-11", "2026-11-17"),
      scope: "overall",
      today: TODAY,
      now: NOW,
    });
    const row = (k: string) => page.rows.find((r) => r.key === k && r.version === null)!;
    expect(row("h72").standing.click).toBe("best");
    expect(row("unlock_feedback").standing.click).toBe("worst");
    expect(row("stage:newsletter_dec").standing.click).toBe("thin");
  });

  // 12 Dec 2026, last 90 days: Survey done read "32.9% of submissions" though every finisher gets
  // it, as its 340 sends (counted from 11 Nov 2026) were over every finisher since 13 Sep.
  it("gives each email's sends as a share of the finishers over the days it is counted", () => {
    const d = data();
    d.finished = [...d.finished, { day: "2026-11-05", src: "google", med: "cpc", n: 30 }];
    const page = buildEmailsPage({
      data: d,
      previous: null,
      filters: range("2026-11-01", "2026-11-17"),
      scope: "overall",
      today: TODAY,
      now: NOW,
    });
    const row = (k: string) => page.rows.find((r) => r.key === k && r.version === null)!;
    // Every finisher of the range, our probes left out: 30 + 10.
    expect(page.finished).toBe(40);
    // Survey done is counted from 11 Nov 2026: of the 10 who finished from then.
    expect(countedFrom(def("report_ready"))).toBe("2026-11-11");
    expect(row("report_ready").finished).toBe(10);
  });

  it("counts finished surveys without our probes, and adds up the tiles", () => {
    const page = buildEmailsPage({
      data: data(),
      previous: null,
      filters: range("2026-11-11", "2026-11-17"),
      scope: "overall",
      today: TODAY,
      now: NOW,
    });
    expect(page.finished).toBe(10);
    const tile = (k: string) => page.tiles.find((t) => t.key === k)!;
    expect(tile("sent").value).toBe(77);
    expect(tile("clicked").value).toBeCloseTo(26 / 77);
    expect(page.total.stat).toMatchObject({ sent: 77, conv: 1, convSent: 76 });
  });

  it("compares with the period before only when every email was counted through it", () => {
    const f = range("2026-11-11", "2026-11-17");
    const prev = data();
    const page = buildEmailsPage({
      data: data(),
      previous: prev,
      filters: f,
      scope: "overall",
      today: TODAY,
      now: NOW,
    });
    expect(page.tiles.every((t) => t.prev === null)).toBe(true);
    expect(page.notes.join(" ")).toMatch(/Not compared with the period before/);
    // Over a range where only the long-counted emails sent, the change is read.
    const older = empty();
    older.msgs = [msg("72h_no_unlock", at("2026-11-02"), { deliveredAt: at("2026-11-02") })];
    const cur = empty();
    cur.msgs = [
      msg("72h_no_unlock", at("2026-11-12"), { deliveredAt: at("2026-11-12") }),
      msg("72h_no_unlock", at("2026-11-13"), { deliveredAt: at("2026-11-13") }),
    ];
    const ok = buildEmailsPage({
      data: cur,
      previous: older,
      filters: range("2026-11-09", "2026-11-15"),
      scope: "assessment",
      today: TODAY,
      now: NOW,
    });
    // Survey done and others are counted from EMAIL_TAGS_FROM, inside the period before: no change.
    expect(ok.tiles.find((t) => t.key === "sent")!.prev).toBeNull();
  });

  it("says when an email is counted only from a day in the range, and when opens begin", () => {
    const page = buildEmailsPage({
      data: empty(),
      previous: null,
      filters: range("2026-10-01", "2026-11-15"),
      scope: "overall",
      today: TODAY,
      now: NOW,
    });
    expect(page.rows.find((r) => r.key === "report_ready")!.note).toBe("from 11 Nov 2026");
    const before = buildEmailsPage({
      data: empty(),
      previous: null,
      filters: range("2026-10-01", "2026-11-09"),
      scope: "overall",
      today: TODAY,
      now: NOW,
    });
    expect(before.rows.find((r) => r.key === "report_ready")).toMatchObject({
      stat: null,
      note: "counted from 11 Nov 2026",
    });
    // Pay to start's confirmation, never counted, is retired: no longer listed.
    expect(before.rows.some((r) => r.key === "pts_confirm")).toBe(false);
    expect(page.notes.join(" ")).toMatch(/counted from 11 Nov 2026/);
    expect(page.notes.join(" ")).toMatch(/Opens are known from 16 Oct 2026/);
  });

  it("says which days each late email is counted from when it can't compare, not the latest alone", () => {
    const page = buildEmailsPage({
      data: data(),
      previous: data(),
      filters: range("2026-11-11", "2026-11-17"),
      scope: "overall",
      today: TODAY,
      now: NOW,
    });
    const note = page.notes.find((x) => x.startsWith("Not compared"))!;
    expect(note).toMatch(
      /^Not compared with the period before: \d+ of these emails are counted only from days between 9 Nov 2026 and 11 Nov 2026\.$/
    );
  });

  it("keeps only the notes this page needs, and starts its lines where emails are first counted", () => {
    const page = buildEmailsPage({
      data: empty(),
      previous: null,
      filters: parseFilters({ period: "12m" }, TODAY),
      scope: "overall",
      today: TODAY,
      now: NOW,
    });
    const notes = page.notes.join(" ");
    expect(notes).toMatch(/LoveIQ's records start on 21 Mar 2026/);
    expect(notes).not.toMatch(/visit log|source is recorded|survey steps|Unfinished survey starts/);
    // Nothing before LoveIQ's records to compare with: no second note saying why not.
    expect(notes).toMatch(/Nothing to compare with/);
    expect(notes).not.toMatch(/Not compared with the period before/);
    expect(COUNTED_FROM).toBe("2026-09-19");
    expect(notes).toMatch(
      /No email is counted before 19 Sep 2026: the weeks and lines start there\./
    );
    expect(page.weeks[0]!.from).toBe(COUNTED_FROM);
    expect(page.weeks[0]!.label).toBe("14 Sep");
  });

  it("reads the delivered and bounced shares of the sends whose delivery was kept, and says how many weren't", () => {
    const d = empty();
    d.msgs = [
      msg("survey_paused", at("2026-12-02"), { src: null, med: null, kept: false }),
      msg("survey_paused", at("2026-12-09"), {
        src: null,
        med: null,
        deliveredAt: at("2026-12-09", "09:01"),
      }),
    ];
    const page = buildEmailsPage({
      data: d,
      previous: null,
      filters: parseFilters(
        { period: "custom", from: "2026-12-01", to: "2026-12-11" },
        "2026-12-12"
      ),
      scope: "overall",
      today: "2026-12-12",
      now: new Date("2026-12-12T09:00:00Z"),
    });
    const tile = (k: string) => page.tiles.find((t) => t.key === k)!;
    expect(tile("sent").value).toBe(2);
    expect(tile("delivered")).toMatchObject({ value: 1, foot: "1 of 1 sent (1 unknown)" });
    expect(page.weeks.map((w) => [w.sent, w.kept])).toEqual([
      [1, 0],
      [1, 1],
    ]);
  });

  it("marks the emails that go to the team in the by-template table", () => {
    const page = buildEmailsPage({
      data: empty(),
      previous: null,
      templates: [
        {
          template: "funding_radar",
          delivered: true,
          opened: false,
          clicked: false,
          bounced: false,
          complained: false,
          n: 7,
        },
        {
          template: "nl_trial",
          delivered: true,
          opened: false,
          clicked: false,
          bounced: false,
          complained: false,
          n: 3,
        },
        {
          template: "report_ready",
          delivered: true,
          opened: false,
          clicked: false,
          bounced: false,
          complained: false,
          n: 9,
        },
      ],
      filters: parseFilters(
        { period: "custom", from: "2026-12-05", to: "2026-12-11" },
        "2026-12-12"
      ),
      scope: "overall",
      today: "2026-12-12",
      now: new Date("2026-12-12T09:00:00Z"),
    });
    expect(page.templates!.rows.map((r) => r.label)).toEqual([
      "report_ready",
      "funding_radar (to the team)",
      "nl_trial (to the team)",
    ]);
  });

  it("draws the clicks of the 30 days ending with the range, by the click's day", () => {
    const d = empty();
    d.msgs = [
      msg("72h_no_unlock", at("2026-10-20"), {
        deliveredAt: at("2026-10-20"),
        clickedAt: at("2026-11-14"),
      }),
      msg("72h_no_unlock", at("2026-10-20"), {
        deliveredAt: at("2026-10-20"),
        clickedAt: at("2026-10-01"),
      }),
      // A retired email is listed in a range it sent in.
      msg("72h_no_unlock", at("2026-11-12"), { deliveredAt: at("2026-11-12") }),
    ];
    const page = buildEmailsPage({
      data: d,
      previous: null,
      filters: range("2026-11-11", "2026-11-17"),
      scope: "overall",
      today: TODAY,
      now: NOW,
    });
    const row = page.rows.find((r) => r.key === "h72" && r.version === null)!;
    expect(row.clicks).toHaveLength(30);
    expect(row.clicks.reduce((a, b) => a + b, 0)).toBe(1);
    expect(row.clicks[30 - 1 - 3]).toBe(1); // 14 Nov, three days before the 17th
    expect(page.clicksFrom).toBe("2026-10-19");
  });
});

describe("By newsletter", () => {
  const TODAY_NL = "2026-12-20";
  const NOW_NL = new Date("2026-12-20T09:00:00Z");
  const page = (
    data: EmailsData,
    newsletter?: NewsletterData | null,
    scope: "overall" | "assessment" = "overall"
  ) =>
    buildEmailsPage({
      data,
      previous: null,
      newsletter,
      filters: parseFilters({ period: "custom", from: "2026-12-04", to: "2026-12-18" }, TODAY_NL),
      scope,
      today: TODAY_NL,
      now: NOW_NL,
    });
  function sends(): EmailsData {
    const d = empty();
    const welcome = (day: string, over: Partial<Msg> = {}) =>
      msg("nl_loveiq_1", at(day), { deliveredAt: at(day, "09:01"), ...over });
    d.msgs = [
      // Email 1 goes out on each reader's own day: one issue, sent over the range.
      welcome("2026-12-04", { openedAt: at("2026-12-04", "12:00") }),
      welcome("2026-12-11", {
        clickedAt: at("2026-12-11", "12:00"),
        clickedOtherAt: at("2026-12-11", "12:00"),
      }),
      welcome("2026-12-18"),
      welcome("2026-12-19"), // after the range
      welcome("2026-12-10", { src: null, med: "probe" }), // our probe
      msg("nl_loveiq_2", at("2026-12-08"), {
        deliveredAt: at("2026-12-08", "09:01"),
        clickedAt: at("2026-12-08", "10:00"),
        clickedMainAt: at("2026-12-08", "10:00"),
      }),
      msg("nl_anxiety_1", at("2026-12-09"), { deliveredAt: at("2026-12-09", "09:01") }),
      msg("72h_no_unlock", at("2026-12-09"), { deliveredAt: at("2026-12-09", "09:01") }),
    ];
    d.unsubs = [{ campaign: "nl_loveiq_1", day: "2026-12-11", n: 1 }];
    return d;
  }

  it("types each row, an unknown newsletter stage by its own name", () => {
    const rows = page(sends()).rows.filter((r) => r.version === null);
    const row = (k: string) => rows.find((r) => r.key === k)!;
    expect(row("nl_loveiq_1")).toMatchObject({
      kind: "newsletter",
      newsletter: "loveiq",
      assessment: null,
      funnel: null,
    });
    expect(row("stage:nl_anxiety_1")).toMatchObject({
      kind: "newsletter",
      newsletter: "anxiety",
      assessment: null,
    });
    expect(row("h72")).toMatchObject({ kind: "systemic", newsletter: null });
    // Not sent in the range: an issue is listed from its first send.
    expect(rows.some((r) => r.key === "nl_loveiq_3")).toBe(false);
  });

  it("lists LoveIQ's issues sent in the range, with their first and last day and subject, then the topics to come", () => {
    const p = page(sends());
    expect(p.byNewsletter.map((n) => [n.key, n.name])).toEqual([
      ["loveiq", "LoveIQ"],
      ["other", "Other topics that will follow"],
    ]);
    const [loveiq, other] = p.byNewsletter;
    expect(loveiq!.issues.map((i) => [i.key, i.firstSent, i.lastSent])).toEqual([
      ["nl_loveiq_1", "2026-12-04", "2026-12-18"],
      ["nl_loveiq_2", "2026-12-08", "2026-12-08"],
    ]);
    expect(loveiq!.issues[0]).toMatchObject({
      name: "Email 1 · Welcome",
      subject: "Welcome to LoveIQ. The science of better sex, in your inbox.",
    });
    expect(loveiq!.issues[0]!.stat).toMatchObject({
      sent: 3,
      delivered: 3,
      opened: 2,
      clicked: 1,
      clickedMain: 0,
      clickedOther: 1,
      unsub: 1,
    });
    expect(loveiq!.stat).toMatchObject({
      sent: 4,
      delivered: 4,
      clicked: 2,
      clickedMain: 1,
      clickedOther: 1,
    });
    // A newsletter no catalog entry names shows with the topics to come, from its first issue.
    expect(other!.issues.map((i) => i.key)).toEqual(["stage:nl_anxiety_1"]);
    expect(other!.stat).toMatchObject({ sent: 1 });
    // ap_newsletter unread: its parts are unavailable, not zero.
    expect(loveiq!.readers).toBeNull();
  });

  it("has no card with an issue before a newsletter sends, and none on the assessment page", () => {
    const quiet = page(empty());
    expect(quiet.byNewsletter.map((n) => [n.key, n.issues.length, n.stat])).toEqual([
      ["loveiq", 0, null],
      ["other", 0, null],
    ]);
    expect(page(sends(), null, "assessment").byNewsletter).toEqual([]);
  });

  it("reads the readers: subscribers now, enrolled, why readers left (most first) and kept with less", () => {
    const nl: NewsletterData = {
      subscribers: [{ newsletter: "loveiq", active: 812, paused: 14 }],
      enrolled: [
        { newsletter: "loveiq", source: "optin", n: 100 },
        { newsletter: "loveiq", source: "backlog", n: 20 },
      ],
      events: [
        { newsletter: "loveiq", kind: "unsubscribed", reason: "not_useful", n: 1 },
        { newsletter: "loveiq", kind: "unsubscribed", reason: "too_many", n: 3 },
        { newsletter: "loveiq", kind: "unsubscribed", reason: "too_many", n: 1 }, // another issue's
        { newsletter: "loveiq", kind: "unsubscribed", reason: null, n: 2 },
        { newsletter: "loveiq", kind: "paused", reason: null, n: 4 },
        { newsletter: "loveiq", kind: "saved", reason: null, n: 5 },
        { newsletter: "loveiq", kind: "resubscribed", reason: null, n: 1 },
      ],
    };
    const [loveiq, other] = page(empty(), nl).byNewsletter;
    expect(loveiq!.readers).toEqual({
      subscribers: { active: 812, paused: 14 },
      enrolled: 120,
      left: [
        { reason: "too_many", label: "Too many emails", n: 4 },
        { reason: null, label: "No reason given", n: 2 },
        { reason: "not_useful", label: "Content isn’t useful to me", n: 1 },
      ],
      kept: { paused: 4, saved: 5 },
    });
    expect(other!.readers).toEqual({
      subscribers: null,
      enrolled: 0,
      left: [],
      kept: { paused: 0, saved: 0 },
    });
  });

  it("refuses an ap_newsletter payload missing a part", () => {
    expect(() => parseNewsletter({ subscribers: [], enrolled: [] })).toThrow(
      /ap_newsletter: unexpected shape/
    );
    expect(
      parseNewsletter({
        subscribers: [{ newsletter: "loveiq", active: "3", paused: 0, unsubscribed: 1 }],
        enrolled: [],
        events: [
          { newsletter: "loveiq", kind: "unsubscribed", reason: "", campaign: "nl_loveiq_1", n: 2 },
        ],
      })
    ).toEqual({
      subscribers: [{ newsletter: "loveiq", active: 3, paused: 0 }],
      enrolled: [],
      events: [{ newsletter: "loveiq", kind: "unsubscribed", reason: null, n: 2 }],
    });
  });
});

describe("the sends read from our own log (fetchNoReader)", () => {
  afterEach(() => mockFetchAllRows.mockReset());
  const KEYS = [...NO_READER, ...LIBIDO_STAGES].join(",");

  it("reads each send of R1 and R2 in the Berlin days from its log, with its first events by its id", async () => {
    mockFetchAllRows.mockImplementation(async (path: string) =>
      path.startsWith("/rest/v1/email_journey_send")
        ? [
            { email_key: "survey_paused", sent_at: "2026-12-02T03:08:32Z", resend_id: "old-id" },
            { email_key: "survey_paused", sent_at: "2026-12-09T02:08:00Z", resend_id: "id-1" },
            { email_key: "survey_paused_2", sent_at: "2026-12-11T01:56:01Z", resend_id: null },
          ]
        : [
            { message_id: "id-1", event_type: "email.sent", received_at: "2026-12-09T02:08:01Z" },
            {
              message_id: "id-1",
              event_type: "email.delivered",
              received_at: "2026-12-09T02:08:03Z",
            },
            { message_id: "id-1", event_type: "email.opened", received_at: "2026-12-09T09:00:00Z" },
            { message_id: "id-1", event_type: "email.opened", received_at: "2026-12-09T08:00:00Z" },
            // Staging's email of the same template: no send of ours has its id.
            {
              message_id: "other",
              event_type: "email.clicked",
              received_at: "2026-12-09T10:00:00Z",
            },
          ]
    );
    const msgs = await fetchNoReader("2026-11-12", "2026-12-11");
    const [sends, events] = mockFetchAllRows.mock.calls.map((c) => c[0] as string);
    // Berlin days: 12 Nov 00:00 Berlin is 11 Nov 23:00 UTC; the events from a day earlier.
    expect(sends).toBe(
      `/rest/v1/email_journey_send?email_key=in.(${KEYS})&status=eq.sent&sent_at=gte.2026-11-11T23:00:00.000Z&sent_at=lt.2026-12-11T23:00:00.000Z&select=email_key,target,sent_at,resend_id&order=id.asc`
    );
    expect(events).toBe(
      `/rest/v1/resend_webhook_event?template=in.(${KEYS})&received_at=gte.2026-11-10T23:00:00.000Z&select=message_id,event_type,received_at&order=id.asc`
    );
    // The Libido Blueprint's tables come with its launch: none is asked for while none of its emails went.
    expect(mockFetchAllRows).toHaveBeenCalledTimes(2);
    expect(msgs.map((m) => [m.stage, m.kept, m.deliveredAt, m.openedAt, m.clickedAt])).toEqual([
      ["survey_paused", false, null, null, null],
      ["survey_paused", true, "2026-12-09T02:08:03Z", "2026-12-09T08:00:00Z", null],
      ["survey_paused_2", false, null, null, null],
    ]);
    expect(msgs[1]).toMatchObject({ src: null, med: null, goalAt: null, variant: null });
  });

  it("stops the page when either read fails, never reading it as none sent", async () => {
    mockFetchAllRows.mockResolvedValueOnce(null).mockResolvedValueOnce([]);
    await expect(fetchNoReader("2026-11-12", "2026-12-11")).rejects.toThrow(/unreadable/);
  });

  const report = (n: number) => `${String(n).padStart(8, "0")}-0000-4000-8000-000000000000`;
  const SENT = "2026-12-30T10:29:00Z";
  const days = (n: number, ms = 0) =>
    new Date(Date.parse(SENT) + n * 86_400_000 + ms).toISOString();
  const libidoSend = (email_key: string, n: number, copy = "") => ({
    email_key,
    target: `libido:${report(n)}${copy}`,
    sent_at: SENT,
    resend_id: null,
  });
  const paid = (at: string, over: object = {}) => ({
    is_test: false,
    status: "paid",
    amount_paid_cents: 699,
    paid_at: at,
    ...over,
  });
  /** One report as PostgREST embeds it: its details' address and its payments. */
  const reportRow = (n: number, payments: object[] = [], email: string | null = "a@b.example") => ({
    id: report(n),
    libido_blueprint_contact: email ? { email } : null,
    libido_blueprint_payment: payments,
  });
  const libidoReads = (sends: object[], reports: object[] | null) =>
    mockFetchAllRows.mockImplementation(async (path: string) => {
      if (path.startsWith("/rest/v1/email_journey_send")) return sends;
      if (!path.startsWith("/rest/v1/libido_blueprint_response")) return [];
      return reports?.filter((r) => path.includes((r as { id: string }).id)) ?? null;
    });

  it("reads who bought the report within 7 days of a Libido Blueprint email, the team left out", async () => {
    libidoReads(
      [
        libidoSend("libido_price_reminder", 1),
        libidoSend("libido_price_reminder", 2),
        libidoSend("libido_rest_of_report", 3),
        libidoSend("libido_still_yours", 4),
        libidoSend("libido_full_report", 5),
        libidoSend("libido_report_paid", 1, "-payer"),
        libidoSend("libido_choose_price", 6),
        libidoSend("libido_chapter_teaser", 7),
      ],
      [
        // Bought twice since, and once before the email.
        reportRow(1, [paid(days(5)), paid(days(3)), paid(days(-1))]),
        reportRow(2, [paid(days(7))]),
        // A free code, a refund and a checkout nobody finished: no purchase.
        reportRow(3, [
          paid(days(1), { amount_paid_cents: 0 }),
          paid(days(1), { status: "refunded" }),
          paid(days(1), { status: "pending", paid_at: null }),
        ]),
        reportRow(4, [paid(days(1))], "ec@loveiq.org"),
        reportRow(5, [paid(days(1), { is_test: true })]),
        reportRow(7, [paid(days(7, -1))], null),
      ]
    );
    const msgs = await fetchNoReader("2026-12-30", "2026-12-30");
    expect(msgs.map((m) => [m.stage, m.goalAt])).toEqual([
      ["libido_price_reminder", days(3)],
      ["libido_price_reminder", null],
      ["libido_rest_of_report", null],
      // The payer's copy of the receipt: it sells nothing, so it has no goal to reach.
      ["libido_report_paid", null],
      ["libido_chapter_teaser", days(7, -1)],
    ]);
    const asked = mockFetchAllRows.mock.calls.map((c) => c[0] as string).slice(2);
    expect(asked).toEqual([
      `/rest/v1/libido_blueprint_response?id=in.(${[1, 2, 3, 4, 5, 6, 7].map(report).join(",")})` +
        "&select=id,libido_blueprint_contact(email),libido_blueprint_payment(is_test,status,amount_paid_cents,paid_at)&order=id.asc",
    ]);
  });

  it("asks for many Libido Blueprint readers 100 at a time, and stops the page when they can't be read", async () => {
    const all = Array.from({ length: 250 }, (_, i) => i + 1);
    libidoReads(
      all.map((n) => libidoSend("libido_still_yours", n)),
      all.map((n) => reportRow(n, n === 201 ? [paid(days(1))] : []))
    );
    const msgs = await fetchNoReader("2026-12-30", "2026-12-30");
    expect(msgs).toHaveLength(250);
    expect(msgs.flatMap((m, i) => (m.goalAt ? [i + 1] : []))).toEqual([201]);
    expect(mockFetchAllRows).toHaveBeenCalledTimes(2 + 3);
    libidoReads([libidoSend("libido_still_yours", 1)], null);
    await expect(fetchNoReader("2026-12-30", "2026-12-30")).rejects.toThrow(/Libido Blueprint/);
  });
});

describe("the info cards", () => {
  it("count a newsletter reader who said no on a retake as gone, as ap_newsletter does", () => {
    expect(fields["emails.nlSubscribers"]!.query!.text).toMatch(/not ss\.marketing_opt_in/);
    expect(fields["emails.nlSubscribers"]!.caveat).toMatch(/take the survey again/);
  });

  it("read survey paused from its send log and its daily counts only to 18 Oct 2026", () => {
    const sql = fields["emails.sent"]!.query!.text;
    expect(sql).toMatch(/from email_journey_send g/);
    expect(sql).toMatch(/'survey-paused', date '2026-09-19', date '2026-10-18'/);
    expect(fields["emails.delivered"]!.query!.text).toMatch(/count\(\*\) filter \(where kept\)/);
  });

  it("compare every email with a holdout against its readers kept back, on one clock", () => {
    const sql = fields["emails.holdout"]!.query!.text;
    expect([...HOLDOUT_STAGES]).toEqual([...HELD_OUT_EMAILS]);
    for (const stage of [...HELD_OUT_EMAILS, ...LIBIDO_HELD_OUT]) {
      expect(sql).toContain(`'${stage}'`);
    }
    expect(sql).toMatch(/g\.status in \('sent', 'held'\)/);
    expect(sql).toMatch(/>= r\.claimed_at/);
    expect(sql).toMatch(/pm\.amount > 0/);
    expect(sql).toMatch(/p\.paid_at >= g\.claimed_at/);
    expect(sql).toMatch(/p\.amount_paid_cents > 0/);
    expect(sql).not.toMatch(/sent_at/);
  });

  it("read the Libido Blueprint's emails from the same log, a sale by its report, the team left out", () => {
    const sql = fields["emails.conversions"]!.query!.text;
    for (const stage of LIBIDO_STAGES) expect(sql).toContain(`'${stage}'`);
    expect(sql).toContain("('libido_price_reminder', date '2026-12-29', 'buy_full')");
    expect(sql).toMatch(/p\.paid_at >= g\.sent_at/);
    expect(sql).toContain("n.goal, n.goal_at, n.kept");
    for (const k of ["emails.sent", "emails.holdout"]) {
      expect(fields[k]!.query!.text, k).toMatch(/from libido_blueprint_contact where email ~\*/);
      expect(fields[k]!.query!.text, k).toMatch(/not exists \(select 1 from team t where/);
    }
  });

  it("explain the by-template table, and name no retired email as current", () => {
    expect(fields["emails.byTemplate"]!.caveat).toMatch(/from 5 Dec 2026 \(20:23 Berlin\)/);
    expect(fields["emails.goal"]!.caveat).not.toMatch(/pay to start/i);
    expect(fields["emails.unsubscribed"]!.caveat).not.toMatch(/pay to start/i);
    for (const k of ["emails.clicked", "emails.clicks30"]) {
      expect(fields[k]!.caveat, k).toMatch(/survey paused's did until 18 Oct 2026/);
    }
  });
});

describe("helpers", () => {
  it("reads the clicks line's 30 days with the range", () => {
    expect(readWindow({ from: "2026-11-11", to: "2026-11-17" })).toEqual({
      from: "2026-10-19",
      to: "2026-11-17",
    });
    expect(readWindow({ from: "2026-09-01", to: "2026-11-17" })).toEqual({
      from: "2026-09-01",
      to: "2026-11-17",
    });
  });

  it("writes the clicks trend per week", () => {
    expect(clickTrend(new Array(30).fill(0))).toEqual({ text: "no clicks", tone: "none" });
    expect(clickTrend(Array.from({ length: 30 }, (_, i) => i)).tone).toBe("good");
    expect(clickTrend(Array.from({ length: 30 }, (_, i) => 30 - i)).tone).toBe("bad");
    expect(clickTrend(new Array(30).fill(1))).toEqual({ text: "30 clicks · flat", tone: "flat" });
  });

  it("reads a newsletter email's two click times, and none for an older payload", () => {
    const row = {
      stage: "nl_loveiq_2",
      sent_at: "2026-12-08T09:00:00+00:00",
      clicked_main_at: "2026-12-08T10:00:00+00:00",
    };
    const [m] = parseEmails({ msgs: [row], tallies: [], unsubs: [], finished: [] }).msgs;
    expect(m).toMatchObject({ clickedMainAt: "2026-12-08T10:00:00+00:00", clickedOtherAt: null });
  });

  it("refuses a payload missing a part, never reading it as zero", () => {
    expect(() => parseEmails({ msgs: [], tallies: [], unsubs: [] })).toThrow(/unexpected shape/);
    expect(() => parseEmails(null)).toThrow(/unexpected shape/);
  });
});

describe("GET /api/admin/ap/emails", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  const url =
    "http://localhost/api/admin/ap/emails?period=custom&from=2026-11-11&to=2026-11-17&scope=assessment";
  beforeEach(() => {
    vi.clearAllMocks();
    mockVerifyAdminSession.mockResolvedValue({ email: "mb@loveiq.org", role: "viewer" });
    mockCheckRateLimit.mockResolvedValue({ allowed: true });
    mockFetchAllRows.mockResolvedValue([]);
    mockSupabaseFetch.mockImplementation(async () => ({
      ok: true,
      status: 200,
      headers: new Headers(),
      json: async () => ({ msgs: [], tallies: [], unsubs: [], finished: [] }),
    }));
  });

  it("answers 401 without a session and 429 over the limit, reading nothing", async () => {
    mockVerifyAdminSession.mockResolvedValueOnce(null);
    expect((await GET(new Request(url))).status).toBe(401);
    mockCheckRateLimit.mockResolvedValueOnce({ allowed: false });
    expect((await GET(new Request(url))).status).toBe(429);
    expect(mockSupabaseFetch).not.toHaveBeenCalled();
    expect(mockCheckRateLimit.mock.calls[0]![1]).toMatchObject({ bucket: "admin-ap-emails" });
  });

  it("reads the range with the clicks line's days, and the period before, with each stage's goal", async () => {
    const res = await GET(new Request(url));
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toMatch(/no-store/);
    const bodies = mockSupabaseFetch.mock.calls.map((c) =>
      JSON.parse((c[1] as { body: string }).body)
    );
    expect(mockSupabaseFetch.mock.calls.every((c) => c[0] === "/rest/v1/rpc/ap_emails")).toBe(true);
    expect(bodies).toContainEqual(
      expect.objectContaining({ p_from: "2026-10-19", p_to: "2026-11-17" })
    );
    expect(bodies).toContainEqual(
      expect.objectContaining({ p_from: "2026-11-04", p_to: "2026-11-10" })
    );
    expect(bodies[0].p_goals).toEqual(goalsByStage());
    expect((await res.json()).scope).toBe("assessment");
    // Survey paused's sends, from their log, for both windows (Berlin midnights in UTC).
    const logs = mockFetchAllRows.mock.calls
      .map((c) => c[0] as string)
      .filter((p) => p.startsWith("/rest/v1/email_journey_send?email_key=in.(survey_paused"));
    expect(logs).toHaveLength(2);
    expect(logs.some((p) => p.includes("sent_at=gte.2026-10-18T22:00:00.000Z"))).toBe(true);
    expect(logs.some((p) => p.includes("sent_at=gte.2026-11-03T23:00:00.000Z"))).toBe(true);
  });

  it("adds survey paused's sends from their log to the page's emails", async () => {
    mockFetchAllRows.mockImplementation(async (path: string) => {
      if (path.startsWith("/rest/v1/email_journey_send?email_key=in.(price_reminder")) return [];
      return path.startsWith("/rest/v1/email_journey_send")
        ? [{ email_key: "survey_paused_2", sent_at: "2026-11-13T09:00:00Z", resend_id: "r2" }]
        : [
            {
              message_id: "r2",
              event_type: "email.delivered",
              received_at: "2026-11-13T09:00:05Z",
            },
          ];
    });
    const res = await GET(new Request(url));
    const row = ((await res.json()) as EmailsPayload).rows.find(
      (r) => r.key === "survey_paused_2" && r.version === null
    )!;
    expect(row.stat).toMatchObject({ sent: 1, kept: 1, delivered: 1 });
  });

  it("fails plainly when survey paused's sends can't be read", async () => {
    mockFetchAllRows.mockResolvedValue(null);
    const res = await GET(new Request(url));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Unable to load the emails page." });
  });

  it("compares each email's readers with those kept back: Assessment A's on both pages, the Libido Blueprint's overall", async () => {
    const ours = [
      "Price reminder",
      "The rest of your report",
      "A chapter from your full report",
      "Your €10 credit",
    ];
    for (const [page, rows] of [
      [url, ours],
      [
        url.replace("scope=assessment", "scope=overall"),
        [...ours, ...LIBIDO_HELD_OUT.map((k) => def(k).name)],
      ],
    ] as const) {
      mockFetchAllRows.mockClear();
      const { holdout } = (await (await GET(new Request(page))).json()) as EmailsPayload;
      expect(holdout!.rows.map((r) => r.label)).toEqual(rows);
      // The page's range, in Berlin days: not the clicks line's 30.
      const logs = mockFetchAllRows.mock.calls
        .map((c) => c[0] as string)
        .filter((p) => p.startsWith("/rest/v1/email_journey_send?email_key=in.(price_reminder"));
      expect(logs).toHaveLength(1);
      expect(logs[0]).toContain(
        "claimed_at=gte.2026-11-10T23:00:00.000Z&claimed_at=lt.2026-11-17T23:00:00.000Z"
      );
    }
  });

  it("shows the page when the readers kept back can't be read, that part unavailable", async () => {
    mockFetchAllRows.mockImplementation(async (path: string) =>
      path.includes("email_key=in.(price_reminder") ? null : []
    );
    const res = await GET(new Request(url));
    expect(res.status).toBe(200);
    expect(((await res.json()) as EmailsPayload).holdout).toBeNull();
  });

  it("reads the newsletters' readers for the range on the overall page only", async () => {
    const overall = url.replace("scope=assessment", "scope=overall");
    const res = await GET(new Request(overall));
    expect(res.status).toBe(200);
    const nl = mockSupabaseFetch.mock.calls.filter((c) => c[0] === "/rest/v1/rpc/ap_newsletter");
    expect(nl).toHaveLength(1);
    expect(JSON.parse((nl[0]![1] as { body: string }).body)).toEqual({
      p_from: "2026-11-11",
      p_to: "2026-11-17",
    });
    mockSupabaseFetch.mockClear();
    await GET(new Request(url));
    expect(mockSupabaseFetch.mock.calls.some((c) => c[0] === "/rest/v1/rpc/ap_newsletter")).toBe(
      false
    );
  });

  it("shows the page when the newsletters' readers can't be read, those parts unavailable", async () => {
    const overall = url.replace("scope=assessment", "scope=overall");
    const ok = {
      ok: true,
      status: 200,
      headers: new Headers(),
      json: async () => ({ msgs: [], tallies: [], unsubs: [], finished: [] }),
    };
    for (const failed of [
      { ok: false, status: 500, headers: new Headers(), json: async () => ({}) },
      // An answer of the wrong shape (a function the migration hasn't reached yet).
      { ok: true, status: 200, headers: new Headers(), json: async () => ({ code: "PGRST202" }) },
    ]) {
      mockSupabaseFetch.mockImplementation(async (path: string) =>
        path === "/rest/v1/rpc/ap_newsletter" ? failed : ok
      );
      const res = await GET(new Request(overall));
      expect(res.status).toBe(200);
      const body = (await res.json()) as { byNewsletter: Array<{ key: string; readers: unknown }> };
      expect(body.byNewsletter.map((n) => [n.key, n.readers])).toEqual([
        ["loveiq", null],
        ["other", null],
      ]);
    }
  });

  it("reads every email by template for the range on the overall page only, and shows the page without it when it can't", async () => {
    const overall = url.replace("scope=assessment", "scope=overall");
    const ok = (body: unknown) => ({
      ok: true,
      status: 200,
      headers: new Headers(),
      json: async () => body,
    });
    const page = { msgs: [], tallies: [], unsubs: [], finished: [] };
    const invite = { ...group("invite", 4), delivered: true };
    mockSupabaseFetch.mockImplementation(async (path: string) =>
      ok(path === "/rest/v1/rpc/ap_email_templates" ? [invite] : page)
    );
    let res = await GET(new Request(overall));
    const reads = mockSupabaseFetch.mock.calls.filter(
      (c) => c[0] === "/rest/v1/rpc/ap_email_templates"
    );
    expect(reads.map((c) => JSON.parse((c[1] as { body: string }).body))).toEqual([
      { p_from: "2026-11-11", p_to: "2026-11-17" },
    ]);
    expect(((await res.json()) as EmailsPayload).templates!.rows).toEqual([
      { label: "invite", values: [4, 4, 1, 0, 0, 0, 0, 0, 0] },
    ]);
    mockSupabaseFetch.mockClear();
    await GET(new Request(url));
    expect(
      mockSupabaseFetch.mock.calls.some((c) => c[0] === "/rest/v1/rpc/ap_email_templates")
    ).toBe(false);
    // Before the migration: the function isn't there yet.
    mockSupabaseFetch.mockImplementation(async (path: string) =>
      path === "/rest/v1/rpc/ap_email_templates"
        ? { ok: false, status: 404, headers: new Headers(), json: async () => ({}) }
        : ok(page)
    );
    res = await GET(new Request(overall));
    expect(res.status).toBe(200);
    expect(((await res.json()) as EmailsPayload).templates).toBeNull();
  });

  it("shows the page uncompared when the period before can't be read, and fails plainly otherwise", async () => {
    mockSupabaseFetch.mockImplementation(async (_p: string, init: { body: string }) => {
      const { p_from } = JSON.parse(init.body) as { p_from: string };
      return p_from === "2026-11-04"
        ? { ok: false, status: 500, headers: new Headers(), json: async () => ({}) }
        : {
            ok: true,
            status: 200,
            headers: new Headers(),
            json: async () => ({ msgs: [], tallies: [], unsubs: [], finished: [] }),
          };
    });
    expect((await GET(new Request(url))).status).toBe(200);
    mockSupabaseFetch.mockResolvedValue({
      ok: false,
      status: 500,
      headers: new Headers(),
      json: async () => ({}),
    });
    const res = await GET(new Request(url));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Unable to load the emails page." });
  });
});

describe("the reader's SQL (ap_emails)", () => {
  const SQL = readFileSync("supabase/migrations/20261110090000_ap_emails.sql", "utf8");
  const DOWN = readFileSync("supabase/rollbacks/20261110090000_ap_emails_down.sql", "utf8");

  it("runs as its owner on a fixed path, for the service role only", () => {
    expect(SQL).toMatch(/STABLE SECURITY DEFINER\s+SET search_path TO 'public', 'pg_temp'/);
    expect(SQL).toMatch(
      /REVOKE ALL ON FUNCTION public\.ap_emails\(date, date, jsonb\) FROM PUBLIC, anon, authenticated;/
    );
    expect(SQL).toMatch(
      /GRANT EXECUTE ON FUNCTION public\.ap_emails\(date, date, jsonb\) TO service_role;/
    );
  });

  it("leaves the team out by ap_team_user, and returns no address", () => {
    expect(SQL).toMatch(/staff AS \(SELECT id FROM ap_team_user\)/);
    expect(SQL).toMatch(/WHERE NOT EXISTS \(SELECT 1 FROM staff WHERE staff\.id = s\.user_id\)/);
    const out = SQL.slice(SQL.indexOf("SELECT json_build_object("));
    expect(out).not.toMatch(/email['"]?\s*,\s*[a-z]+\.email|'email'|'addr'/);
  });

  it("keeps the version column bounded, and the rollback takes both away", () => {
    expect(SQL).toMatch(
      /ADD COLUMN IF NOT EXISTS variant text\s+CONSTRAINT email_message_event_variant_check CHECK \(variant ~ '\^\[A-Za-z0-9_-\]\{1,16\}\$'\)/
    );
    expect(DOWN).toMatch(/DROP FUNCTION IF EXISTS public\.ap_emails\(date, date, jsonb\);/);
    expect(DOWN).toMatch(/DROP COLUMN IF EXISTS variant;/);
  });

  it("reads a goal only in the 7 days after the send", () => {
    const windows = SQL.match(/< r\.sent_at \+ interval '7 days'/g) ?? [];
    expect(windows.length).toBeGreaterThanOrEqual(6);
  });
});

describe("the newsletter's SQL (20261204150000), as the page reads it", () => {
  const SQL = readFileSync("supabase/migrations/20261204150000_newsletter.sql", "utf8");
  const reader = SQL.slice(SQL.indexOf("CREATE OR REPLACE FUNCTION public.ap_newsletter"));

  it("gives ap_emails' emails their two click times", () => {
    expect(SQL).toMatch(
      /'clicked_main_at', r\.clicked_main_at, 'clicked_other_at', r\.clicked_other_at/
    );
  });

  it("returns each part and field of ap_newsletter that the page reads, the team left out", () => {
    for (const key of [
      "subscribers",
      "enrolled",
      "events",
      "newsletter",
      "active",
      "paused",
      "source",
      "kind",
      "reason",
      "n",
    ]) {
      expect(reader, key).toContain(`'${key}'`);
    }
    expect(reader).toMatch(/WHERE NOT EXISTS \(SELECT 1 FROM staff WHERE staff\.id = s\.user_id\)/);
  });
});

function group(template: string, n: number, over: Partial<TemplateGroup> = {}): TemplateGroup {
  return {
    template,
    delivered: false,
    opened: false,
    clicked: false,
    bounced: false,
    complained: false,
    n,
    ...over,
  };
}

describe("All emails by template", () => {
  const page = (templates: TemplateGroup[] | null, scope: "overall" | "assessment" = "overall") =>
    buildEmailsPage({
      data: empty(),
      previous: null,
      templates,
      filters: range("2026-11-11", "2026-11-17"),
      scope,
      today: TODAY,
      now: NOW,
    });

  it("counts each template's emails, a click as an open and an open as a delivery, most sent first", () => {
    const table = page([
      group("report_ready", 6, { delivered: true, opened: true }),
      // A click whose delivery and open never arrived: delivered and opened all the same.
      group("report_ready", 1, { clicked: true }),
      group("report_ready", 2, { delivered: true }),
      group("report_ready", 1, { bounced: true }),
      group("mira_sign_in", 12, { delivered: true }),
      group("mira_sign_in", 1, { delivered: true, complained: true }),
    ]).templates!;
    expect(table.columns.map((c) => c.label)).toEqual([
      "Template",
      "Sent",
      "Delivered",
      "Delivery rate",
      "Opened",
      "Open rate",
      "Clicked",
      "Click rate",
      "Bounced",
      "Spam complaints",
    ]);
    expect(table.rows.map((r) => [r.label, ...r.values])).toEqual([
      ["mira_sign_in", 13, 13, 1, 0, 0, 0, 0, 0, 1],
      ["report_ready", 10, 9, 0.9, 7, 7 / 9, 1, 1 / 9, 1, 0],
    ]);
  });

  it("has no table on Assessment A's page, nor when the read failed", () => {
    expect(page([group("invite", 3)], "assessment").templates).toBeNull();
    expect(page(null).templates).toBeNull();
  });

  it("refuses an ap_email_templates payload that is no list, never reading it as zero", () => {
    expect(() => parseTemplates({ code: "PGRST202" })).toThrow(/unexpected shape/);
    expect(
      parseTemplates([{ template: "invite", delivered: true, opened: "yes", n: "3" }])
    ).toEqual([group("invite", 3, { delivered: true })]);
  });
});

describe("the template read's SQL (20261205171500)", () => {
  const SQL = readFileSync(
    "supabase/migrations/20261205171500_email_template_tracking.sql",
    "utf8"
  );
  const DOWN = readFileSync(
    "supabase/rollbacks/20261205171500_email_template_tracking_down.sql",
    "utf8"
  );
  const fn = SQL.slice(SQL.indexOf("CREATE OR REPLACE FUNCTION public.ap_email_templates"));

  it("adds the two columns only where absent, under a lock timeout, and the rollback takes them away", () => {
    expect(SQL).toMatch(/SET LOCAL lock_timeout = '5s';/);
    expect(SQL).toMatch(
      /ADD COLUMN IF NOT EXISTS message_id text,\s+ADD COLUMN IF NOT EXISTS template text;/
    );
    expect(DOWN).toMatch(/DROP FUNCTION IF EXISTS public\.ap_email_templates\(date, date\);/);
    expect(DOWN).toMatch(/DROP COLUMN IF EXISTS message_id,\s+DROP COLUMN IF EXISTS template;/);
  });

  it("runs as its caller on a fixed path, for the service role only", () => {
    expect(fn).not.toMatch(/SECURITY DEFINER/);
    expect(fn).toMatch(/STABLE\s+SET search_path TO 'public', 'pg_temp'/);
    expect(SQL).toMatch(
      /REVOKE ALL ON FUNCTION public\.ap_email_templates\(date, date\) FROM PUBLIC, anon, authenticated;/
    );
    expect(SQL).toMatch(
      /GRANT EXECUTE ON FUNCTION public\.ap_email_templates\(date, date\) TO service_role;/
    );
  });

  it("takes an email by its send in the range, and returns each field the page reads", () => {
    expect(fn).toMatch(/w\.event_type = 'email\.sent'/);
    for (const key of [
      "template",
      "delivered",
      "opened",
      "clicked",
      "bounced",
      "complained",
      "n",
    ]) {
      expect(fn, key).toContain(`'${key}'`);
    }
  });
});
