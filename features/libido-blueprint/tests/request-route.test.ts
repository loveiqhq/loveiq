/**
 * POST /api/libido-blueprint/request: the report's reminder and notify-me requests. Off unless the
 * feature is on, the usual CSRF / rate / input gates, only on an unlocked report found by its token,
 * one row per report and kind (on_conflict), and turning it off keeps the row with cancelled_at.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@shared/http/csrf", () => ({ verifyCsrfToken: vi.fn().mockResolvedValue(true) }));
vi.mock("@shared/http/ratelimit", () => ({
  checkRateLimit: vi.fn().mockResolvedValue({ allowed: true, remaining: 9, resetAt: new Date() }),
  getClientIp: vi.fn().mockReturnValue("127.0.0.1"),
}));
vi.mock("@shared/observability/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("@features/admin/server/supabase", () => ({ supabaseFetch: vi.fn() }));
// Never Slack from a test.
vi.mock("@shared/observability/slack-bot", () => ({
  isSlackBotConfigured: () => true,
  postJourneyMessage: vi.fn(),
}));

import { POST } from "@/app/api/libido-blueprint/request/route";
import { supabaseFetch } from "@features/admin/server/supabase";
import { scoreLibidoBlueprint } from "@features/libido-blueprint/logic/score";
import { libidoReportPayload } from "@features/libido-blueprint/server/reportView";
import { heldBackAnswer, responseByToken } from "@features/libido-blueprint/server/store";
import { verifyCsrfToken } from "@shared/http/csrf";
import { checkRateLimit } from "@shared/http/ratelimit";
import logger from "@shared/observability/logger";
import { postJourneyMessage } from "@shared/observability/slack-bot";

import { MIA } from "./mia";
import { ID_TEXTS } from "./reportFixture";

const TOKEN = "A".repeat(32);
const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const post = (body: Record<string, unknown>) =>
  POST(
    new Request("http://localhost/api/libido-blueprint/request", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-csrf-token": "t" },
      body: JSON.stringify({ token: TOKEN, ...body }),
    })
  );
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

let report: {
  id: string;
  unlocked_at: string | null;
  libido_blueprint_request?: { kind: string; remind_on: null; updated_at: string }[];
}[] = [];
let write: Response;
let contact: Response;
const upsert = () =>
  vi
    .mocked(supabaseFetch)
    .mock.calls.find(([url]) => String(url).includes("/libido_blueprint_request"));

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("LIBIDO_BLUEPRINT_ENABLED", "true");
  report = [{ id: "r1", unlocked_at: "2026-12-18T19:00:00Z" }];
  write = new Response(null, { status: 201 });
  contact = json([{ email: "mia@example.com", name: "Mia <!here>" }]);
  vi.mocked(supabaseFetch).mockImplementation(async (url) =>
    String(url).includes("/libido_blueprint_request")
      ? write
      : String(url).includes("/libido_blueprint_contact")
        ? contact
        : json(report)
  );
  vi.mocked(postJourneyMessage).mockResolvedValue({ channel: "C0EXPERT", ts: "1.1" });
});
afterEach(() => vi.unstubAllEnvs());

describe("POST /api/libido-blueprint/request", () => {
  it("is off unless LIBIDO_BLUEPRINT_ENABLED is true", async () => {
    vi.stubEnv("LIBIDO_BLUEPRINT_ENABLED", "");
    expect((await post({ kind: "therapist", on: true })).status).toBe(404);
    expect(supabaseFetch).not.toHaveBeenCalled();
  });

  it("refuses a request without the CSRF token, and past the rate limit", async () => {
    vi.mocked(verifyCsrfToken).mockResolvedValueOnce(false);
    expect((await post({ kind: "therapist", on: true })).status).toBe(403);
    vi.mocked(checkRateLimit).mockResolvedValueOnce({
      allowed: false,
      remaining: 0,
      resetAt: new Date(),
    });
    expect((await post({ kind: "therapist", on: true })).status).toBe(429);
    expect(upsert()).toBeUndefined();
  });

  it.each([
    ["an unknown kind", { kind: "newsletter", on: true }],
    ["a reminder without its day", { kind: "retake_reminder", on: true }],
    ["a reminder in the past", { kind: "retake_reminder", on: true, remindOn: inDays(-1) }],
    ["a reminder years away", { kind: "retake_reminder", on: true, remindOn: inDays(500) }],
    ["a price: no card asks for one", { kind: "stress_guide", on: true, price: "€3,99" }],
    ["the guide that sells by now", { kind: "novelty_guide", on: true }],
    ["an extra field", { kind: "therapist", on: true, email: "a@b.c" }],
    ["a malformed token", { kind: "therapist", on: true, token: "../x" }],
  ])("refuses %s", async (_name, body) => {
    expect((await post(body)).status).toBe(400);
    expect(upsert()).toBeUndefined();
  });

  it("answers 404 for a token it doesn't know and 403 before payment", async () => {
    report = [];
    expect((await post({ kind: "therapist", on: true })).status).toBe(404);
    report = [{ id: "r1", unlocked_at: null }];
    expect((await post({ kind: "therapist", on: true })).status).toBe(403);
    expect(upsert()).toBeUndefined();
  });

  it("stores a reminder once per report, with its day", async () => {
    const day = inDays(28);
    expect((await post({ kind: "retake_reminder", on: true, remindOn: day })).status).toBe(200);
    const [url, init] = upsert()!;
    expect(String(url)).toContain("on_conflict=response_id,kind");
    expect(new Headers(init!.headers).get("Prefer")).toContain("resolution=merge-duplicates");
    expect(JSON.parse(String(init!.body))).toMatchObject({
      response_id: "r1",
      kind: "retake_reminder",
      remind_on: day,
      cancelled_at: null,
    });
  });

  it("a reminder set again after its email went out is due again", async () => {
    await post({ kind: "retake_reminder", on: true, remindOn: inDays(28) });
    expect(JSON.parse(String(upsert()![1]!.body))).toHaveProperty("sent_at", null);
    await post({ kind: "retake_reminder", on: false });
    expect(JSON.parse(String(vi.mocked(supabaseFetch).mock.lastCall![1]!.body))).not.toHaveProperty(
      "sent_at"
    );
  });

  it("stores a notify-me for a guide that isn't written yet, with no day", async () => {
    expect((await post({ kind: "stress_guide", on: true })).status).toBe(200);
    expect(JSON.parse(String(upsert()![1]!.body))).toMatchObject({
      kind: "stress_guide",
      remind_on: null,
      cancelled_at: null,
    });
  });

  it("turning it off stamps cancelled_at and leaves the day as it was", async () => {
    expect((await post({ kind: "retake_reminder", on: false })).status).toBe(200);
    const body = JSON.parse(String(upsert()![1]!.body));
    expect(body.cancelled_at).toEqual(expect.any(String));
    expect(body).not.toHaveProperty("remind_on");
  });

  it("answers 500 when the row can't be written", async () => {
    write = new Response("nope", { status: 500 });
    expect((await post({ kind: "therapist", on: true })).status).toBe(500);
  });
});

describe("What held you back? (U6)", () => {
  // Asked while the full report is still locked, unlike the cards on its last pages.
  beforeEach(() => (report = [{ id: "r1", unlocked_at: null }]));

  it("keeps the answer with the report's requests, the last one given", async () => {
    expect((await post({ kind: "held_back", answer: "privacy" })).status).toBe(200);
    const [url, init] = upsert()!;
    expect(String(url)).toContain("on_conflict=response_id,kind");
    expect(new Headers(init!.headers).get("Prefer")).toContain("resolution=merge-duplicates");
    expect(JSON.parse(String(init!.body))).toEqual({
      response_id: "r1",
      kind: "held_back",
      answer: "privacy",
      updated_at: expect.any(String),
    });
    // Bought in the meantime, it still counts.
    report[0]!.unlocked_at = "2026-12-29T19:00:00Z";
    expect((await post({ kind: "held_back", answer: "other" })).status).toBe(200);
  });

  it("ends the tap behind the answer once it is kept, so a reload can't send it again", async () => {
    const cookies = async () =>
      (await post({ kind: "held_back", answer: "privacy" })).headers.getSetCookie();
    expect(await cookies()).toEqual([
      `lb_answer=; Path=/libido-blueprint/report/${TOKEN}/why; Expires=Thu, 01 Jan 1970 00:00:00 GMT`,
    ]);
    // Not kept: the next load of the page tries again.
    write = new Response("nope", { status: 500 });
    expect(await cookies()).toEqual([]);
  });

  it.each([
    ["no answer", { kind: "held_back" }],
    ["an answer we don't offer", { kind: "held_back", answer: "Too much money" }],
    ["an answer switched off", { kind: "held_back", answer: "other", on: false }],
    ["an answer to a request", { kind: "therapist", on: true, answer: "other" }],
  ])("refuses %s", async (_name, body) => {
    report[0]!.unlocked_at = "2026-12-29T19:00:00Z";
    expect((await post(body)).status).toBe(400);
    expect(upsert()).toBeUndefined();
  });

  it("answers 404 for a report it doesn't know, and 500 when it couldn't be kept", async () => {
    report = [];
    expect((await post({ kind: "held_back", answer: "other" })).status).toBe(404);
    report = [{ id: "r1", unlocked_at: null }];
    write = new Response("nope", { status: 500 });
    expect((await post({ kind: "held_back", answer: "result_off" })).status).toBe(500);
    // The log names the request, never what was answered.
    expect(JSON.stringify(vi.mocked(logger.error).mock.calls)).not.toContain("result_off");
  });
});

describe("the answer we have (heldBackAnswer)", () => {
  it("is read for the page alone, and none is no answer", async () => {
    vi.mocked(supabaseFetch).mockResolvedValueOnce(json([{ answer: "privacy" }]));
    expect(await heldBackAnswer("r1")).toBe("privacy");
    expect(String(vi.mocked(supabaseFetch).mock.lastCall![0])).toBe(
      "/rest/v1/libido_blueprint_request?response_id=eq.r1&kind=eq.held_back&select=answer"
    );
    vi.mocked(supabaseFetch).mockResolvedValueOnce(json([]));
    expect(await heldBackAnswer("r1")).toBeNull();
    vi.mocked(supabaseFetch).mockResolvedValueOnce(json({}, 503));
    await expect(heldBackAnswer("r1")).rejects.toThrow("503");
  });
});

describe("a therapist request reaches the people who match by hand (Mark, 23 Dec 2026, M15)", () => {
  const held = [{ kind: "therapist", remind_on: null, updated_at: "2026-12-23T10:00:00Z" }];
  const sent = () => vi.mocked(postJourneyMessage).mock.calls.map(([message]) => message);
  beforeEach(() => vi.stubEnv("SLACK_EXPERT_TALKS_CHANNEL_ID", "C0EXPERT"));

  it("posts the name and the address to the private #expert-talks, and no answer", async () => {
    expect((await post({ kind: "therapist", on: true })).status).toBe(200);
    await vi.waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0]!.channel).toBe("C0EXPERT");
    // A lock screen shows `text`: the survey, never the person.
    expect(sent()[0]!.text).toBe("Libido Blueprint: a reader asks for a therapist, survey r1");
    const blocks = JSON.stringify(sent()[0]!.blocks);
    expect(blocks).toContain("`mia@example.com`");
    // A name can't call the channel.
    expect(blocks).toContain("Mia &lt;!here&gt;");
    const read = vi.mocked(supabaseFetch).mock.calls.map(([url]) => String(url));
    expect(read).toContain(
      "/rest/v1/libido_blueprint_contact?select=email,name,newsletter_optin&response_id=eq.r1&limit=1"
    );
  });

  it("says when it is taken back, so nobody writes, without the address", async () => {
    report[0]!.libido_blueprint_request = held;
    expect((await post({ kind: "therapist", on: false })).status).toBe(200);
    await vi.waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0]!.text).toBe("Libido Blueprint: a therapist request was taken back, survey r1");
    expect(JSON.stringify(sent()[0])).not.toContain("mia@example.com");
  });

  it("lets one report ask five times a day, so it can't fill the channel, and always take it back", async () => {
    vi.mocked(checkRateLimit).mockImplementation(async (key, { bucket, limit, windowMs }) => ({
      allowed: !(bucket === "libido-blueprint-therapist" && key === "r1"),
      remaining: limit,
      resetAt: new Date(windowMs),
    }));
    expect((await post({ kind: "therapist", on: true })).status).toBe(429);
    expect(upsert()).toBeUndefined();
    expect(vi.mocked(checkRateLimit).mock.calls.at(-1)?.[1]).toMatchObject({
      limit: 5,
      windowMs: 86_400_000,
    });
    report[0]!.libido_blueprint_request = held;
    expect((await post({ kind: "therapist", on: false })).status).toBe(200);
    expect((await post({ kind: "stress_guide", on: true })).status).toBe(200);
    await vi.waitFor(() => expect(sent()).toHaveLength(1));
    vi.mocked(checkRateLimit).mockResolvedValue({
      allowed: true,
      remaining: 1,
      resetAt: new Date(),
    });
  });

  it("posts nothing for a press that changes nothing, for a guide, or for a row not stored", async () => {
    await post({ kind: "therapist", on: false });
    await post({ kind: "stress_guide", on: true });
    report[0]!.libido_blueprint_request = held;
    await post({ kind: "therapist", on: true });
    report[0]!.libido_blueprint_request = [];
    write = new Response("nope", { status: 500 });
    await post({ kind: "therapist", on: true });
    await new Promise((r) => setTimeout(r, 20));
    expect(postJourneyMessage).not.toHaveBeenCalled();
  });

  it.each([
    ["Slack refuses it", () => vi.mocked(postJourneyMessage).mockResolvedValue(null)],
    ["the details can't be read", () => void (contact = json({}, 500))],
  ])(
    "keeps the request when %s, and alerts with the survey, never the person",
    async (_n, fail) => {
      fail();
      expect((await post({ kind: "therapist", on: true })).status).toBe(200);
      await vi.waitFor(() => expect(logger.error).toHaveBeenCalledTimes(1));
      const logged = JSON.stringify(vi.mocked(logger.error).mock.calls);
      expect(logged).toContain("Therapist request from Libido Blueprint survey r1 not posted");
      expect(logged).not.toMatch(/mia/i);
    }
  );
});

describe("what the reader has on comes back with their report", () => {
  it("only what they haven't taken back is read, with its day and when they asked", async () => {
    await responseByToken(TOKEN);
    const url = decodeURIComponent(String(vi.mocked(supabaseFetch).mock.calls[0]![0]));
    expect(url).toContain("libido_blueprint_request(kind,remind_on,updated_at)");
    expect(url).toContain("&libido_blueprint_request.cancelled_at=is.null&");
    // An answer to an email isn't something they have on.
    expect(url).toContain("&libido_blueprint_request.kind=neq.held_back&");
  });

  it("a reminder whose day has passed is done, and nothing shows before payment", () => {
    const row = (kind: "therapist" | "retake_reminder", remind_on: string | null) => ({
      kind,
      remind_on,
      updated_at: "2026-12-18T20:00:00Z",
    });
    const requests = (reminder: string, unlocked_at: string | null = "2026-12-18T19:00:00Z") =>
      libidoReportPayload(
        {
          answers: MIA,
          result: scoreLibidoBlueprint(MIA),
          unlocked_at,
          libido_blueprint_request: [row("therapist", null), row("retake_reminder", reminder)],
        },
        ID_TEXTS
      ).requests.map((r) => r.kind);
    expect(requests(inDays(1))).toEqual(["therapist", "retake_reminder"]);
    expect(requests(inDays(0))).toEqual(["therapist"]);
    expect(requests(inDays(1), null)).toEqual([]);
  });
});
