/**
 * GET /api/cron/libido-reminders: the report's "Remind me", kept. One email on the day the reader
 * chose, claimed before it goes; a send that fails is given back for the next day's run.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const send = vi.hoisted(() => vi.fn());
vi.mock("@shared/emails/mailer", () => ({
  getMailer: () => ({ emails: { send } }),
  sesKeysSet: () => true,
}));
const undeliverable = vi.hoisted(() => vi.fn(async (_email: string) => false));
vi.mock("@shared/emails/suppression", () => ({ isUndeliverable: undeliverable }));
vi.mock("@shared/observability/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
const recorded = vi.hoisted(() => vi.fn());
vi.mock("@shared/observability/slack-alert-dedup", async (original) => ({
  ...(await original<typeof import("@shared/observability/slack-alert-dedup")>()),
  recordCronRun: recorded,
  startCronTimer: () => async () => {},
}));
const host = vi.hoisted(() => ({ production: true }));
vi.mock("@shared/http/is-prod-cron-host", () => ({ isProdCronHost: () => host.production }));
vi.mock("@features/admin/server/supabase", () => ({ supabaseFetch: vi.fn() }));

import { GET } from "@/app/api/cron/libido-reminders/route";
import { supabaseFetch } from "@features/admin/server/supabase";

const TODAY = "2027-01-19";
const due = (id: string, remind_on = TODAY) => ({
  response_id: id,
  remind_on,
  libido_blueprint_response: {
    libido_blueprint_contact: { email: `${id}@example.com`, name: "Mia" },
  },
});
let rows: ReturnType<typeof due>[] = [];
/** The reminders someone else took, or the reader took back, since the list was read. */
let gone: string[] = [];
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

/** Our own count of sent emails, which has no say in who gets one (server/emails.ts). */
const isSendLog = (url: unknown) => String(url).includes("/email_journey_send?");

/** Every write, as [response id, sent_at set or freed], in order with the sends. */
let log: string[] = [];
const run = (auth = "Bearer cron") =>
  GET(
    new Request("http://localhost/api/cron/libido-reminders", { headers: { authorization: auth } })
  );
const reads = () =>
  vi.mocked(supabaseFetch).mock.calls.filter(([, init]) => (init?.method ?? "GET") === "GET");
const writes = () =>
  vi
    .mocked(supabaseFetch)
    .mock.calls.filter(([url, init]) => init?.method === "PATCH" && !isSendLog(url));

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(`${TODAY}T08:24:00Z`));
  vi.stubEnv("CRON_SECRET", "cron");
  vi.stubEnv("LIBIDO_BLUEPRINT_ENABLED", "true");
  vi.stubEnv("LIBIDO_BLUEPRINT_EMAILS", "true");
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://www.loveiq.org");
  host.production = true;
  rows = [due("r1")];
  gone = [];
  log = [];
  send.mockImplementation(async (p: { to: string }) => {
    log.push(`email ${p.to}`);
    return { data: { id: "m1" }, error: null };
  });
  vi.mocked(supabaseFetch).mockImplementation(async (url, init) => {
    if (isSendLog(url)) return json([{ id: 1 }]);
    if (init?.method !== "PATCH") return json(rows);
    const id = /response_id=eq\.([^&]+)/.exec(String(url))![1]!;
    const claims = JSON.parse(String(init.body)).sent_at !== null;
    log.push(`${claims ? "claim" : "free"} ${id}`);
    return json(claims && gone.includes(id) ? [] : [{ response_id: id }]);
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("GET /api/cron/libido-reminders", () => {
  it("answers only the scheduler", async () => {
    expect((await run("Bearer nope")).status).toBe(401);
    expect(supabaseFetch).not.toHaveBeenCalled();
  });

  it("sends nothing off production, nor while the test or its emails are off", async () => {
    host.production = false;
    expect(await (await run()).json()).toMatchObject({ skipped: true });
    host.production = true;
    for (const flag of ["LIBIDO_BLUEPRINT_EMAILS", "LIBIDO_BLUEPRINT_ENABLED"]) {
      recorded.mockClear();
      vi.stubEnv(flag, "");
      expect(await (await run()).json()).toMatchObject({ skipped: true });
      // It still says it ran: silence is how the watchdog tells a job that stopped.
      expect(recorded).toHaveBeenCalledWith(
        "libido-reminders",
        expect.any(Number),
        "success",
        undefined
      );
      vi.stubEnv(flag, "true");
    }
    expect(supabaseFetch).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it("reads only what is due: still on, not sent, its day come in the last week, the report open", async () => {
    await run();
    const url = decodeURIComponent(String(reads()[0]![0]));
    for (const filter of [
      "kind=eq.retake_reminder",
      "cancelled_at=is.null",
      "sent_at=is.null",
      "remind_on=gte.2027-01-12",
      "remind_on=lte.2027-01-19",
      "libido_blueprint_response.unlocked_at=not.is.null",
    ])
      expect(url).toContain(filter);
  });

  it("each reader gets one email, claimed before it goes", async () => {
    rows = [due("r1"), due("r2", "2027-01-18")];
    expect(await (await run()).json()).toMatchObject({ due: 2, sent: 2, failed: 0 });
    expect(log).toEqual(["claim r1", "email r1@example.com", "claim r2", "email r2@example.com"]);
    const claim = decodeURIComponent(String(writes()[1]![0]));
    for (const filter of ["sent_at=is.null", "cancelled_at=is.null", "remind_on=eq.2027-01-18"])
      expect(claim).toContain(filter);
    expect(recorded).toHaveBeenCalledWith(
      "libido-reminders",
      expect.any(Number),
      "success",
      undefined
    );
  });

  it("one taken back since the list was read gets none", async () => {
    rows = [due("r1"), due("r2")];
    gone = ["r1"];
    expect(await (await run()).json()).toMatchObject({ due: 2, sent: 1, failed: 0 });
    expect(log).toEqual(["claim r1", "claim r2", "email r2@example.com"]);
  });

  it("a send that fails is given back, and the run says so", async () => {
    rows = [due("r1"), due("r2")];
    send.mockResolvedValueOnce({ data: null, error: { name: "timeout" } });
    expect(await (await run()).json()).toMatchObject({ due: 2, sent: 1, failed: 1 });
    expect(log).toEqual(["claim r1", "free r1", "claim r2", "email r2@example.com"]);
    expect(recorded).toHaveBeenCalledWith(
      "libido-reminders",
      expect.any(Number),
      "error",
      expect.stringContaining("1 failed")
    );
  });

  it("an address that bounced gets none, and that is no failure", async () => {
    undeliverable.mockResolvedValueOnce(true);
    expect(await (await run()).json()).toMatchObject({ due: 1, sent: 0, failed: 0 });
    expect(log).toEqual([]);
    expect(recorded).toHaveBeenCalledWith(
      "libido-reminders",
      expect.any(Number),
      "success",
      undefined
    );
  });

  it("stops at its time budget, says so, and leaves the rest for the next run", async () => {
    rows = [due("r1"), due("r2")];
    send.mockImplementationOnce(async () => {
      vi.setSystemTime(new Date(`${TODAY}T08:24:21Z`));
      return { data: { id: "m1" }, error: null };
    });
    expect(await (await run()).json()).toMatchObject({ due: 2, sent: 1, stoppedEarly: true });
    expect(log).toEqual(["claim r1"]);
    expect(recorded).toHaveBeenCalledWith(
      "libido-reminders",
      expect.any(Number),
      "error",
      expect.stringContaining("time budget")
    );
  });

  it("a list that can't be read is an error, never a quiet day", async () => {
    vi.mocked(supabaseFetch).mockResolvedValue(new Response("{}", { status: 500 }));
    expect((await run()).status).toBe(500);
    expect(recorded).toHaveBeenCalledWith(
      "libido-reminders",
      expect.any(Number),
      "error",
      expect.any(String)
    );
  });
});
