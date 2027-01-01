/**
 * POST /api/libido-blueprint: off unless switched on, the usual CSRF / rate / input gates, nothing stored
 * under 18, only real and shown questions stored, the result computed on the server, the details kept
 * apart from the answers, and a private report link whose token is never stored.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@shared/http/csrf", () => ({ verifyCsrfToken: vi.fn().mockResolvedValue(true) }));
vi.mock("@shared/http/ratelimit", () => ({
  checkRateLimit: vi.fn().mockResolvedValue({ allowed: true, remaining: 4, resetAt: new Date() }),
  getClientIp: vi.fn().mockReturnValue("127.0.0.1"),
}));
vi.mock("@shared/observability/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("@features/admin/server/supabase", () => ({ supabaseFetch: vi.fn() }));
vi.mock("@shared/observability/slack", () => ({
  notifySlack: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@shared/observability/slack-bot", () => ({ postJourneyMessage: vi.fn() }));
const codes = vi.hoisted(() => ({ on: false, url: null as string | null }));
vi.mock("@shared/flags/system-flags", () => ({ isFeatureEnabled: async () => codes.on }));
vi.mock("@features/newsletter/logic/catalog", () => ({
  get STATE_OF_DESIRE_URL() {
    return codes.url;
  },
}));

import { createHash } from "node:crypto";

import { notifySlack } from "@shared/observability/slack";
import { postJourneyMessage } from "@shared/observability/slack-bot";
import { POST } from "@/app/api/libido-blueprint/route";
import { supabaseFetch } from "@features/admin/server/supabase";
import { reportPathAgain } from "@features/libido-blueprint/server/store";
import { DESIRE_SHEET_COPY_VERSION } from "@features/survey/surveySheetsCopy";
import { verifyCsrfToken } from "@shared/http/csrf";
import { checkRateLimit } from "@shared/http/ratelimit";

import { MIA } from "./mia";

const CONTACT = { email: " Mia@Example.com ", name: "Mia", optin: false };
const post = (body: Record<string, unknown>) =>
  POST(
    new Request("http://localhost/api/libido-blueprint", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-csrf-token": "t" },
      body: JSON.stringify({ contact: CONTACT, ...body }),
    })
  );
/** The record of who sends what (features/email-journeys/server/send.ts). */
const SENDS = "/rest/v1/email_journey_send";
/** What the survey's one write saved: the answers' row and, apart from it, the details'. */
const saved = () => {
  const writes = vi
    .mocked(supabaseFetch)
    .mock.calls.filter(([url, init]) => init?.method && !String(url).includes(SENDS));
  expect(writes.map(([url]) => url)).toEqual(["/rest/v1/rpc/libido_blueprint_save"]);
  return JSON.parse(String(writes[0]![1]!.body));
};
/** How long ago "I agree" was pressed: a minute. */
const consentAgo = 60_000;
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

let earlier: { response_id: string }[] = [];
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("LIBIDO_BLUEPRINT_ENABLED", "true");
  earlier = [];
  vi.mocked(supabaseFetch).mockImplementation(async (url, init) => {
    const u = String(url);
    if (u.includes("/libido_blueprint_text")) return json([]);
    return init?.method ? json("saved") : json(earlier);
  });
});
afterEach(() => vi.unstubAllEnvs());

describe("POST /api/libido-blueprint", () => {
  it("is off unless LIBIDO_BLUEPRINT_ENABLED is true", async () => {
    vi.stubEnv("LIBIDO_BLUEPRINT_ENABLED", "");
    expect((await post({ answers: MIA, consent: true, consentAgo })).status).toBe(404);
    expect(supabaseFetch).not.toHaveBeenCalled();
  });

  it("refuses a bad CSRF token, the rate limit, a missing consent and invalid answers", async () => {
    vi.mocked(verifyCsrfToken).mockResolvedValueOnce(false);
    expect((await post({ answers: MIA, consent: true, consentAgo })).status).toBe(403);
    vi.mocked(checkRateLimit).mockResolvedValueOnce({
      allowed: false,
      remaining: 0,
      resetAt: new Date(),
    });
    expect((await post({ answers: MIA, consent: true, consentAgo })).status).toBe(429);
    expect((await post({ answers: MIA, consentAgo })).status).toBe(400);
    expect((await post({ answers: MIA, consent: true })).status).toBe(400);
    for (const wrong of [8 * 24 * 3600_000, -1, "60000"])
      expect((await post({ answers: MIA, consent: true, consentAgo: wrong })).status).toBe(400);
    expect((await post({ answers: { ...MIA, "A1.1": 9 }, consent: true, consentAgo })).status).toBe(
      400
    );
    expect(supabaseFetch).not.toHaveBeenCalled();
  });

  it("needs the details: a real email; the name may stay empty, and no country is asked", async () => {
    const base = { answers: MIA, consent: true, consentAgo };
    expect((await post({ ...base, contact: undefined })).status).toBe(400);
    const refused = await post({ ...base, contact: { ...CONTACT, email: "not-an-email" } });
    expect(refused.status).toBe(400);
    // Only this one sends the reader back to the email field.
    expect(await refused.json()).toEqual({ error: "Invalid email" });
    const other = await post({ ...base, answers: { ...MIA, "A1.1": 9 } });
    expect(await other.json()).toEqual({ error: "Invalid input" });
    expect(supabaseFetch).not.toHaveBeenCalled();
    expect((await post({ ...base, contact: { ...CONTACT, name: null } })).status).toBe(200);
    // A page opened before the country was dropped still sends one: it is accepted and not kept.
    vi.mocked(supabaseFetch).mockClear();
    expect((await post({ ...base, contact: { ...CONTACT, country: "DE" } })).status).toBe(200);
    expect(saved().p_contact).not.toHaveProperty("country");
  });

  it("stores nothing for someone under 18 (L1)", async () => {
    expect(
      (await post({ answers: { ...MIA, "INT.A": 16 }, consent: true, consentAgo })).status
    ).toBe(403);
    expect(supabaseFetch).not.toHaveBeenCalled();
  });

  it("keeps the ad, email or site that brought the visit, cleaned as the steps', and saves without it", async () => {
    const base = { answers: MIA, consent: true, consentAgo };
    const cameFrom = { utm_source: "Google", utm_medium: "CPC", utm_campaign: "C1 Women!" };
    expect((await post({ ...base, cameFrom })).status).toBe(200);
    expect(saved().p_response).toMatchObject({
      utm_source: "google",
      utm_medium: "cpc",
      utm_campaign: "c1 women",
    });
    // A tag we can't read never costs a survey.
    for (const strange of [undefined, null, "google", { utm_source: 7 }, { utm_source: "!" }]) {
      vi.mocked(supabaseFetch).mockClear();
      expect((await post({ ...base, cameFrom: strange })).status, String(strange)).toBe(200);
      expect(saved().p_response).toMatchObject({
        utm_source: null,
        utm_medium: null,
        utm_campaign: null,
      });
    }
  });

  it("stores only real questions the person was shown, and the server's own result", async () => {
    const res = await post({
      answers: {
        ...MIA,
        "INT.P": "yes",
        junk: "x",
        "AI.1": "I want to feel close again.",
        "AI.1.M_question": "That matters. If nothing changes, where do you worry this leads?",
        "AI.1.M": "Further apart.",
        "AI.2.M_question": "A question with no answer it was for.",
      },
      consent: true,
      consentAgo,
      result: { forged: true },
    });
    expect(res.status).toBe(200);
    const row = saved().p_response;
    expect(row.answers).not.toHaveProperty("junk");
    expect(row.answers).not.toHaveProperty("INT.P");
    expect(row.result.acc.percentile).toBe(88);
    expect(row).toMatchObject({
      spec_version: "1.5",
      consent_version: "libido-consent-2026-12-23",
    });
    expect(Math.abs(Date.now() - Date.parse(row.consent_at) - consentAgo)).toBeLessThan(5_000);
    // The AI answer, Mira's question and the answer to it are kept together (L16, Data sheet).
    expect(row.answers).toMatchObject({
      "AI.1": "I want to feel close again.",
      "AI.1.M_question": "That matters. If nothing changes, where do you worry this leads?",
      "AI.1.M": "Further apart.",
    });
    expect(row.answers).not.toHaveProperty("AI.2.M_question");
  });

  it("takes out what Postgres refuses in a text, or one odd character would cost the survey", async () => {
    const res = await post({
      answers: { ...MIA, "AI.1": "Tired,\n\u0000 mostly \ud83d\ude42\ud83d." },
      consent: true,
      consentAgo,
      contact: { ...CONTACT, name: "Mi\u0000a" },
    });
    expect(res.status).toBe(200);
    expect(saved().p_response.answers["AI.1"]).toBe("Tired,\n mostly \ud83d\ude42.");
    expect(saved().p_contact.name).toBe("Mia");
  });

  it("answers with the private link, and keeps only its token's hash", async () => {
    const res = await post({ answers: MIA, consent: true, consentAgo });
    const body = await res.json();
    expect(Object.keys(body).sort()).toEqual(["reportUrl", "success"]);
    const token = String(body.reportUrl).replace("/libido-blueprint/report/", "");
    expect(token).toMatch(/^[A-Za-z0-9_-]{32}$/);
    const row = saved().p_response;
    expect(row.report_token_hash).toBe(createHash("sha256").update(token).digest("hex"));
    expect(JSON.stringify(row)).not.toContain(token);
    expect(row.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(row.report_version).toBe("spec 1.5 · texts not loaded");
    expect(row.previous_response_id).toBeNull();
  });

  it("makes the link from the id it saves, so a later email can carry it again", async () => {
    vi.stubEnv("UNSUBSCRIBE_SECRET", "a-secret-for-the-report-links");
    const { reportUrl } = await (await post({ answers: MIA, consent: true, consentAgo })).json();
    expect(reportUrl).toBe(reportPathAgain(saved().p_response));
    vi.mocked(supabaseFetch).mockClear();
    const next = await (await post({ answers: MIA, consent: true, consentAgo })).json();
    expect(next.reportUrl).not.toBe(reportUrl);
  });

  it("keeps the details apart: email in lower case, the opt-in's terms only with a yes", async () => {
    await post({ answers: MIA, consent: true, consentAgo });
    expect(saved().p_contact).toEqual({
      email: "mia@example.com",
      name: "Mia",
      newsletter_optin: false,
      optin_terms_version: null,
    });
    expect(JSON.stringify(saved().p_response)).not.toContain("mia@example.com");
    vi.mocked(supabaseFetch).mockClear();
    await post({
      answers: MIA,
      consent: true,
      consentAgo,
      contact: { ...CONTACT, optin: true },
    });
    expect(saved().p_contact).toMatchObject({
      newsletter_optin: true,
      optin_terms_version: "libido-optin-2026-12-30.2",
    });
  });

  it("keeps the State of Desire tick with the details, with its time and the words' version", async () => {
    const res = await post({
      answers: MIA,
      consent: true,
      consentAgo,
      stateOfDesire: true,
    });
    expect(res.status).toBe(200);
    const row = saved().p_contact;
    // The words are the main survey's sheet's, so their version is too.
    expect(row.state_of_desire_opt_in_version).toBe(DESIRE_SHEET_COPY_VERSION);
    expect(Date.now() - Date.parse(row.state_of_desire_opt_in_at)).toBeLessThan(60_000);
    // Apart from the answers.
    expect(JSON.stringify(saved().p_response)).not.toContain("state_of_desire");

    // No tick, or anything but true, stamps nothing and still saves the survey.
    for (const stateOfDesire of [undefined, false, "yes"]) {
      vi.mocked(supabaseFetch).mockClear();
      const again = await post({
        answers: MIA,
        consent: true,
        consentAgo,
        stateOfDesire,
      });
      expect(again.status).toBe(200);
      expect(saved().p_contact).not.toHaveProperty("state_of_desire_opt_in_at");
      expect(saved().p_contact).not.toHaveProperty("state_of_desire_opt_in_version");
    }
  });

  it("posts one Slack line per tick, with the address to send the code to (Mark, 21 Dec, M3)", async () => {
    const ticked = { answers: MIA, consent: true, consentAgo, stateOfDesire: true };
    // By the journey bot, as the main survey's own message: it's what posts to #incoming-surveys.
    vi.mocked(postJourneyMessage).mockResolvedValueOnce({ channel: "C1", ts: "1.1" });
    await post(ticked);
    await vi.waitFor(() => expect(postJourneyMessage).toHaveBeenCalledTimes(1));
    const line = vi.mocked(postJourneyMessage).mock.calls[0]![0];
    expect(JSON.stringify(line.blocks)).toContain("mia@example.com");
    // A lock screen and a failed post's record show the text: it names the survey, not the address.
    // Its id also keeps two people's lines apart, or the webhook drops the second as a repeat.
    expect(line.text).toBe(
      `Libido Blueprint · State of Desire ticked, survey ${saved().p_response.id.slice(0, 8)}`
    );
    await new Promise((r) => setTimeout(r, 20));
    expect(notifySlack).not.toHaveBeenCalled();

    // No bot, or Slack refused it: the same line by the survey webhook.
    vi.mocked(postJourneyMessage).mockResolvedValueOnce(null);
    await post(ticked);
    await vi.waitFor(() => expect(notifySlack).toHaveBeenCalledTimes(1));
    expect(notifySlack).toHaveBeenCalledWith({
      channel: "survey",
      kind: "libido_state_of_desire",
      ...vi.mocked(postJourneyMessage).mock.calls[1]![0],
    });

    // No tick, no line.
    vi.mocked(postJourneyMessage).mockClear();
    await post({ answers: MIA, consent: true, consentAgo });
    await new Promise((r) => setTimeout(r, 20));
    expect(postJourneyMessage).not.toHaveBeenCalled();
  });

  it("leaves the code to the hourly job once that can send it, and tells it which are Mark's", async () => {
    const ticked = { answers: MIA, consent: true, consentAgo, stateOfDesire: true };
    const claims = () =>
      vi.mocked(supabaseFetch).mock.calls.filter(([url]) => String(url).includes(SENDS));
    vi.stubEnv("LIBIDO_BLUEPRINT_EMAILS", "true");
    vi.stubEnv("SES_ACCESS_KEY_ID", "id");
    vi.stubEnv("SES_SECRET_ACCESS_KEY", "key");
    vi.stubEnv("STRIPE_COUPON_STATE_OF_DESIRE", "sod_5");
    codes.on = true;
    codes.url = "https://shop.example/state-of-desire";
    // The report's own email isn't this test's: its cap per address holds it back.
    vi.mocked(checkRateLimit).mockImplementation(async (_who, { bucket }) => ({
      allowed: bucket !== "libido-blueprint-email-to",
      remaining: 1,
      resetAt: new Date(),
    }));
    await post(ticked);
    await new Promise((r) => setTimeout(r, 20));
    expect(postJourneyMessage).not.toHaveBeenCalled();

    // Any one of them missing: Mark's line, and the job's own record says the code is his to send.
    for (const missing of [
      () => (codes.on = false),
      () => ((codes.on = true), (codes.url = null)),
      () => ((codes.url = "https://shop.example"), vi.stubEnv("STRIPE_COUPON_STATE_OF_DESIRE", "")),
      () => (
        vi.stubEnv("STRIPE_COUPON_STATE_OF_DESIRE", "s"),
        vi.stubEnv("LIBIDO_BLUEPRINT_EMAILS", "")
      ),
    ]) {
      missing();
      vi.mocked(supabaseFetch).mockClear();
      vi.mocked(postJourneyMessage).mockClear();
      await post(ticked);
      await vi.waitFor(() => expect(postJourneyMessage).toHaveBeenCalledTimes(1));
      expect(JSON.parse(String(claims()[0]![1]!.body))).toMatchObject({
        email_key: "libido_state_of_desire",
        target: `libido:${saved().p_response.id}`,
      });
    }

    // Our own record can fail. The code is still promised.
    vi.mocked(supabaseFetch).mockImplementation(async (url) => {
      if (String(url).includes(SENDS)) throw new Error("down");
      return Response.json([]);
    });
    vi.mocked(postJourneyMessage).mockClear();
    await post(ticked);
    await vi.waitFor(() => expect(postJourneyMessage).toHaveBeenCalledTimes(1));
  });

  it("ties a retake to the earlier report of the same email", async () => {
    earlier = [{ response_id: "r0" }];
    await post({ answers: MIA, consent: true, consentAgo });
    expect(saved().p_response.previous_response_id).toBe("r0");
  });

  it("says so when the save fails", async () => {
    vi.mocked(supabaseFetch).mockImplementation(async (_url, init) =>
      init?.method ? new Response("no", { status: 500 }) : json([])
    );
    expect((await post({ answers: MIA, consent: true, consentAgo })).status).toBe(500);
  });
});
