import { execFileSync } from "node:child_process";
import { createSign } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * /api/ses/webhook: Amazon SES's events through SNS. Only SES_SNS_TOPIC_ARN's messages, signed by
 * SNS (checked here with a throwaway key and self-signed certificate standing in for SNS's), then
 * the same handling as Resend's webhook (shared/emails/events.ts) once each SES event is mapped.
 */

const { mockFetch, mockAddToSuppression, mockNoteReaderReturn, mockSlack } = vi.hoisted(() => ({
  mockFetch: vi.fn(),
  mockAddToSuppression: vi.fn(),
  mockNoteReaderReturn: vi.fn(),
  mockSlack: vi.fn(),
}));

vi.mock("@upstash/redis", () => ({ Redis: class {} }));
vi.mock("@shared/http/fetch-with-timeout", () => ({
  fetchWithTimeout: (...args: unknown[]) => mockFetch(...args),
}));
vi.mock("@shared/observability/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("@shared/observability/slack", () => ({
  notifySlack: (...args: unknown[]) => mockSlack(...args),
  maskEmail: (e: string) => e,
  escapeSlack: (s: string) => s,
}));
vi.mock("@shared/emails/suppression", () => ({
  addToSuppression: (...args: unknown[]) => mockAddToSuppression(...args),
}));
vi.mock("@features/attribution/server/return-ping", () => ({
  noteReaderReturn: (...args: unknown[]) => mockNoteReaderReturn(...args),
}));

import { POST } from "@/app/api/ses/webhook/route";
import logger from "@shared/observability/logger";
import { normaliseSesEvent, snsUrl } from "@shared/emails/sns";
import { flushAfterResponse } from "@shared/http/after-response";

const TOPIC = "arn:aws:sns:eu-central-1:674033097305:loveiq-ses-events";
/** The shape of SNS's real certificate addresses in eu-central-1. */
const CERT_URL =
  "https://sns.eu-central-1.amazonaws.com/SimpleNotificationService-6aad65c2f9911b05cd53efda11f913f9.pem";
const SUBSCRIBE_URL =
  "https://sns.eu-central-1.amazonaws.com/?Action=ConfirmSubscription&TopicArn=x&Token=abc";
const SES_ID = "0107019ab1c2d3e4-5f6a7b8c-9d0e-4f1a-8b2c-3d4e5f6a7b8c-000000";
const MAIN = "https://www.loveiq.org/report/rpt_SECRET?utm_campaign=nl_loveiq_2&utm_content=main";

let privateKey = "";
let certificate = "";
beforeAll(() => {
  const dir = mkdtempSync(join(tmpdir(), "sns-test-"));
  try {
    execFileSync(
      "openssl",
      [
        "req",
        "-x509",
        "-newkey",
        "rsa:2048",
        "-nodes",
        "-subj",
        "/CN=sns.amazonaws.com",
        "-days",
        "1",
        "-keyout",
        join(dir, "key.pem"),
        "-out",
        join(dir, "cert.pem"),
      ],
      { stdio: "ignore" }
    );
    privateKey = readFileSync(join(dir, "key.pem"), "utf8");
    certificate = readFileSync(join(dir, "cert.pem"), "utf8");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

type Fields = Record<string, string | undefined>;

/** An SNS message signed the way SNS signs: its fields as "name\nvalue\n", in SNS's order. */
function sign(fields: Fields, version: "1" | "2" = "2"): Fields {
  const order =
    fields.Type === "Notification"
      ? ["Message", "MessageId", "Subject", "Timestamp", "TopicArn", "Type"]
      : ["Message", "MessageId", "SubscribeURL", "Timestamp", "Token", "TopicArn", "Type"];
  const text = order
    .filter((k) => fields[k] !== undefined)
    .map((k) => `${k}\n${fields[k]}\n`)
    .join("");
  const Signature = createSign(version === "1" ? "RSA-SHA1" : "RSA-SHA256")
    .update(text)
    .sign(privateKey, "base64");
  return { ...fields, SignatureVersion: version, Signature };
}

let seq = 0;
/** A signed notification carrying one SES event. */
const notification = (ses: unknown, extra: Fields = {}) =>
  sign({
    Type: "Notification",
    MessageId: `sns-${++seq}`,
    TopicArn: TOPIC,
    Message: JSON.stringify(ses),
    Timestamp: "2026-12-08T09:30:01.000Z",
    SigningCertURL: CERT_URL,
    ...extra,
  });

/** An SES event as SES publishes it, sent to the reader of submission 42. */
function sesEvent(
  eventType: string,
  extra: Record<string, unknown> = {},
  tags: Record<string, string> = {}
) {
  return {
    eventType,
    mail: {
      timestamp: "2026-12-08T09:00:05.000Z",
      messageId: SES_ID,
      destination: ["Reader@Example.com"],
      tags: {
        "ses:configuration-set": ["loveiq"],
        stage: ["nl_loveiq_2"],
        sub: ["42"],
        arm: ["am"],
        ...Object.fromEntries(Object.entries(tags).map(([k, v]) => [k, [v]])),
      },
    },
    ...extra,
  };
}

async function post(body: unknown) {
  const res = await POST(
    new Request("https://www.loveiq.org/api/ses/webhook", {
      method: "POST",
      headers: { "content-type": "text/plain; charset=UTF-8" },
      body: typeof body === "string" ? body : JSON.stringify(body),
    })
  );
  await flushAfterResponse();
  return res;
}

const calls = (part: string) => mockFetch.mock.calls.filter((c) => String(c[0]).includes(part));
const bodies = (part: string) =>
  calls(part).map((c) => JSON.parse((c[1] as { body: string }).body) as Record<string, unknown>);

beforeEach(() => {
  vi.clearAllMocks();
  process.env.SES_SNS_TOPIC_ARN = TOPIC;
  process.env.SUPABASE_URL = "https://test.supabase.co";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test-key";
  mockAddToSuppression.mockResolvedValue(true);
  mockFetch.mockImplementation(async (url: string) => {
    if (url.startsWith("https://sns.")) {
      return url.endsWith(".pem")
        ? { ok: true, status: 200, text: async () => certificate }
        : { ok: true, status: 200, text: async () => "<ConfirmSubscriptionResponse/>" };
    }
    if (url.includes("/rest/v1/survey_submission?")) {
      return {
        ok: true,
        status: 200,
        json: async () => [{ app_user: { email: "reader@example.com" } }],
      };
    }
    return { ok: true, status: 201 };
  });
});

describe("ses webhook: only signed messages from our topic", () => {
  it.each(["1", "2"] as const)(
    "takes a message signed with SignatureVersion %s",
    async (version) => {
      const res = await post(
        sign({ ...notification(sesEvent("Delivery")), Signature: undefined }, version)
      );
      expect(res.status).toBe(200);
      expect(bodies("/rest/v1/resend_webhook_event")).toEqual([
        expect.objectContaining({ event_type: "email.delivered" }),
      ]);
    }
  );

  it("refuses a message changed after SNS signed it, and tells ops", async () => {
    const signed = notification(
      sesEvent("Complaint", { complaint: { complainedRecipients: [{ emailAddress: "a@b.c" }] } })
    );
    const res = await post({ ...signed, Message: JSON.stringify(sesEvent("Delivery")) });
    expect(res.status).toBe(401);
    expect(calls("/rest/v1/")).toEqual([]);
    expect(mockAddToSuppression).not.toHaveBeenCalled();
    expect(mockSlack).toHaveBeenCalledWith(expect.objectContaining({ channel: "ops" }));
  });

  const cert = "SimpleNotificationService-6aad65c2.pem";
  it.each([
    ["another host", `https://evil.example.com/${cert}`],
    ["a look-alike host", `https://sns.eu-central-1.amazonaws.com.evil.example/${cert}`],
    // An S3 bucket named "sns" answers on these, and anyone can own one.
    ["an S3 website host", `https://sns.s3-website-us-east-1.amazonaws.com/${cert}`],
    ["an S3 accelerate host", `https://sns.s3-accelerate.amazonaws.com/${cert}`],
    ["another region's SNS host", `https://sns.us-east-1.amazonaws.com/${cert}`],
    ["plain http", `http://sns.eu-central-1.amazonaws.com/${cert}`],
    ["another port", `https://sns.eu-central-1.amazonaws.com:8443/${cert}`],
    ["a path that only ends in its name", `https://sns.eu-central-1.amazonaws.com/uploads/${cert}`],
    ["another file name", "https://sns.eu-central-1.amazonaws.com/evil.pem"],
    ["a query string", `${CERT_URL}?x=1`],
    ["a fragment", `${CERT_URL}#x`],
    ["no .pem", "https://sns.eu-central-1.amazonaws.com/SimpleNotificationService-6aad65c2.txt"],
  ])("refuses a signing certificate on %s without fetching it", async (_label, certUrl) => {
    const res = await post(notification(sesEvent("Delivery"), { SigningCertURL: certUrl }));
    expect(res.status).toBe(401);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("refuses another account's topic too, without alerting ops: anyone can post its ARN", async () => {
    const other = "arn:aws:sns:eu-central-1:111122223333:loveiq-ses-events";
    const res = await post(notification(sesEvent("Delivery"), { TopicArn: other }));
    expect(res.status).toBe(403);
    expect(mockFetch).not.toHaveBeenCalled();
    expect(mockSlack).not.toHaveBeenCalled();
  });

  it("keeps one certificate per address, however it is written (case, :443)", async () => {
    const path = "/SimpleNotificationService-c0ffee0123456789.pem";
    const spelled = `https://SNS.EU-CENTRAL-1.AMAZONAWS.COM:443${path}`;
    expect(
      (await post(notification(sesEvent("Delivery"), { SigningCertURL: spelled }))).status
    ).toBe(200);
    const plain = `https://sns.eu-central-1.amazonaws.com${path}`;
    expect((await post(notification(sesEvent("Delivery"), { SigningCertURL: plain }))).status).toBe(
      200
    );
    expect(calls(".pem").map((c) => c[0])).toEqual([plain]);
  });

  it("refuses another topic's message before fetching anything", async () => {
    const res = await post(notification(sesEvent("Delivery"), { TopicArn: `${TOPIC}-other` }));
    expect(res.status).toBe(403);
    expect(mockFetch).not.toHaveBeenCalled();
    expect(mockSlack).toHaveBeenCalledWith(expect.objectContaining({ channel: "ops" }));
  });

  it("answers 503 while SES_SNS_TOPIC_ARN is unset", async () => {
    delete process.env.SES_SNS_TOPIC_ARN;
    expect((await post(notification(sesEvent("Delivery")))).status).toBe(503);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("answers 400 to a body that is no SNS message", async () => {
    expect((await post("not json")).status).toBe(400);
    expect((await post({ Type: "Notification", TopicArn: TOPIC })).status).toBe(400);
  });

  it("answers 503, for SNS to retry, when the certificate can't be fetched", async () => {
    const url =
      "https://sns.eu-central-1.amazonaws.com/SimpleNotificationService-0123456789abcdef.pem";
    mockFetch.mockImplementation(async () => ({ ok: false, status: 500 }));
    expect((await post(notification(sesEvent("Delivery"), { SigningCertURL: url }))).status).toBe(
      503
    );
    expect(calls("/rest/v1/")).toEqual([]);
  });
});

describe("ses webhook: the subscription", () => {
  const confirmation = (subscribeUrl = SUBSCRIBE_URL) =>
    sign({
      Type: "SubscriptionConfirmation",
      MessageId: "sub-1",
      Token: "abc",
      TopicArn: TOPIC,
      Message: "You have chosen to subscribe to the topic.",
      SubscribeURL: subscribeUrl,
      Timestamp: "2026-12-08T09:00:00.000Z",
      SigningCertURL: CERT_URL,
    });

  it("confirms SNS's subscription by visiting its link", async () => {
    expect((await post(confirmation())).status).toBe(200);
    expect(calls(SUBSCRIBE_URL)).toHaveLength(1);
  });

  it.each([
    ["off SNS's hosts", "https://evil.example.com/?Action=ConfirmSubscription"],
    [
      "on an S3 bucket's host",
      "https://sns.s3-website-us-east-1.amazonaws.com/?Action=ConfirmSubscription",
    ],
    [
      "on another region's SNS host",
      "https://sns.us-east-1.amazonaws.com/?Action=ConfirmSubscription",
    ],
    ["over plain http", "http://sns.eu-central-1.amazonaws.com/?Action=ConfirmSubscription"],
  ])("never visits a confirmation link %s", async (_label, link) => {
    const res = await post(confirmation(link));
    expect(res.status).toBe(400);
    expect(calls("ConfirmSubscription")).toEqual([]);
  });

  it("answers 502 when the confirmation fails", async () => {
    mockFetch.mockImplementation(async (url: string) =>
      url.endsWith(".pem")
        ? { ok: true, status: 200, text: async () => certificate }
        : { ok: false, status: 403 }
    );
    expect((await post(confirmation())).status).toBe(502);
  });
});

describe("ses webhook: each SES event, handled as Resend's", () => {
  it.each([
    ["the send's template tag", { template: "mira_sign_in" }, "mira_sign_in"],
    ["its stage, for an email sent before every send named its template", {}, "nl_loveiq_2"],
    ["none for a value no tag can hold (an address)", { template: "reader@example.com" }, null],
  ])(
    "claims each event with SES's message id and, as its template, %s",
    async (_label, tags, template) => {
      await post(notification(sesEvent("Delivery", {}, tags)));
      // Exactly these four: never the address, the link or the user agent.
      expect(bodies("/rest/v1/resend_webhook_event")).toEqual([
        {
          svix_id: expect.stringMatching(/^sns-/),
          event_type: "email.delivered",
          message_id: SES_ID,
          template,
        },
      ]);
    }
  );

  it("claims again without the two columns while the table lacks them (code before its migration)", async () => {
    const claims: Array<Record<string, unknown>> = [];
    mockFetch.mockImplementation(async (url: string, init?: { body?: string }) => {
      if (url.endsWith(".pem")) return { ok: true, status: 200, text: async () => certificate };
      if (!url.includes("resend_webhook_event")) return { ok: true, status: 201 };
      const row = JSON.parse(init!.body!) as Record<string, unknown>;
      claims.push(row);
      return "template" in row
        ? {
            ok: false,
            status: 400,
            text: async () =>
              '{"code":"PGRST204","message":"Could not find the \'message_id\' column of \'resend_webhook_event\' in the schema cache"}',
          }
        : { ok: true, status: 201 };
    });
    const paused = sesEvent("Delivery", {}, { exp: "survey-paused", arm: "b" });
    expect((await post(notification(paused))).status).toBe(200);
    expect(claims).toEqual([
      expect.objectContaining({ message_id: SES_ID, template: "nl_loveiq_2" }),
      { svix_id: expect.stringMatching(/^sns-/), event_type: "email.delivered" },
    ]);
    // The replay guard still committed, so the A/B tally still counts.
    expect(calls("/rest/v1/rpc/bump_email_experiment_event")).toHaveLength(1);
  });

  it("keeps a newsletter click as clicked and clicked_main, keyed by SES's message id", async () => {
    const click = sesEvent("Click", {
      click: {
        timestamp: "2026-12-08T09:30:00.000Z",
        link: MAIN,
        userAgent: "Mozilla/5.0 (iPhone)",
      },
    });
    expect((await post(notification(click))).status).toBe(200);
    const row = (event_type: string) => ({
      resend_id: SES_ID,
      event_type,
      stage: "nl_loveiq_2",
      survey_submission_id: 42,
      variant: "am",
      first_at: "2026-12-08T09:30:00.000Z",
    });
    expect(bodies("/rest/v1/email_message_event")).toEqual([row("clicked"), row("clicked_main")]);
    expect(mockNoteReaderReturn).toHaveBeenCalledTimes(1);
  });

  it("suppresses the address on a permanent bounce, and tells ops", async () => {
    const bounce = sesEvent("Bounce", {
      bounce: {
        bounceType: "Permanent",
        bounceSubType: "General",
        timestamp: "2026-12-08T09:01:00.000Z",
        bouncedRecipients: [{ emailAddress: "Gone@Example.com" }],
      },
    });
    bounce.mail.destination = ["Gone@Example.com"];
    expect((await post(notification(bounce))).status).toBe(200);
    expect(mockAddToSuppression).toHaveBeenCalledWith("gone@example.com", "hard_bounce", {
      ifAbsent: true,
    });
    expect(mockSlack).toHaveBeenCalledWith(expect.objectContaining({ kind: "email_bounce" }));
  });

  it("suppresses, without an ops alert, an address SES refused as already suppressed", async () => {
    const bounce = sesEvent("Bounce", {
      bounce: {
        bounceType: "Permanent",
        bounceSubType: "OnAccountSuppressionList",
        bouncedRecipients: [{ emailAddress: "old@example.com" }],
      },
    });
    bounce.mail.destination = ["old@example.com"];
    await post(notification(bounce));
    expect(mockAddToSuppression).toHaveBeenCalledWith("old@example.com", "hard_bounce", {
      ifAbsent: true,
    });
    expect(mockSlack).not.toHaveBeenCalled();
  });

  it("suppresses nothing and counts nothing for a soft bounce", async () => {
    const bounce = sesEvent("Bounce", {
      bounce: {
        bounceType: "Transient",
        bounceSubType: "MailboxFull",
        bouncedRecipients: [{ emailAddress: "full@example.com" }],
      },
    });
    expect((await post(notification(bounce))).status).toBe(200);
    expect(mockAddToSuppression).not.toHaveBeenCalled();
    expect(calls("/rest/v1/")).toEqual([]);
  });

  it("records a complaint as the reason that matters most", async () => {
    const complaint = sesEvent("Complaint", {
      complaint: {
        timestamp: "2026-12-08T10:00:00.000Z",
        complainedRecipients: [{ emailAddress: "angry@example.com" }],
      },
    });
    complaint.mail.destination = ["angry@example.com"];
    await post(notification(complaint));
    expect(mockAddToSuppression).toHaveBeenCalledWith("angry@example.com", "complaint");
    expect(mockSlack).toHaveBeenCalledWith(expect.objectContaining({ kind: "email_complaint" }));
  });

  it("treats a 'complaint' for an address already on the suppression list as a send SES refused", async () => {
    const complaint = sesEvent("Complaint", {
      complaint: {
        complaintSubType: "OnAccountSuppressionList",
        complainedRecipients: [{ emailAddress: "reader@example.com" }],
      },
    });
    await post(notification(complaint));
    expect(mockAddToSuppression).toHaveBeenCalledWith("reader@example.com", "hard_bounce", {
      ifAbsent: true,
    });
    expect(mockSlack).not.toHaveBeenCalled();
  });

  it("counts survey paused's A/B tallies, the emails AP-Analytics can name no reader for", async () => {
    const paused = {
      eventType: "Delivery",
      mail: {
        timestamp: "2026-12-08T09:00:05.000Z",
        messageId: SES_ID,
        destination: ["someone@example.com"],
        tags: { exp: ["survey-paused"], arm: ["b"], stage: ["survey_paused"] },
      },
      delivery: { timestamp: "2026-12-08T09:00:07.000Z" },
    };
    await post(notification(paused));
    expect(bodies("/rest/v1/rpc/bump_email_experiment_event")).toEqual([
      expect.objectContaining({
        p_experiment: "survey-paused",
        p_arm: "b",
        p_event_type: "delivered",
      }),
    ]);
    // No submission tag: no per-reader row, as with Resend.
    expect(calls("/rest/v1/email_message_event")).toEqual([]);
  });

  it("fills a Mira nudge's first open", async () => {
    const id = "8f14e45f-ceea-4e7a-9b1c-2d3e4f5a6b7c";
    await post(
      notification(
        sesEvent("Open", { open: { timestamp: "2026-12-08T11:00:00.000Z" } }, { mira_nudge: id })
      )
    );
    expect(calls(`/rest/v1/mira_nudge?id=eq.${id}&opened_at=is.null`)).toHaveLength(1);
  });

  it("does nothing twice for an SNS message delivered twice", async () => {
    const message = notification(sesEvent("Delivery"));
    await post(message);
    mockFetch.mockImplementation(async (url: string) =>
      url.endsWith(".pem")
        ? { ok: true, status: 200, text: async () => certificate }
        : {
            ok: url.includes("resend_webhook_event") ? false : true,
            status: url.includes("resend_webhook_event") ? 409 : 201,
          }
    );
    vi.clearAllMocks();
    const again = await post(message);
    expect(await again.json()).toEqual({ ok: true, deduped: true });
    expect(calls("/rest/v1/email_message_event")).toEqual([]);
  });
});

describe("ses webhook: what SES's events don't share with Resend's", () => {
  it("counts nothing for SES's mailbox simulator, as for Resend's test addresses", async () => {
    const simulated = sesEvent("Delivery", {}, { exp: "survey-paused" });
    simulated.mail.destination = ["success@simulator.amazonses.com"];
    await post(notification(simulated));
    expect(calls("/rest/v1/email_message_event")).toEqual([]);
    expect(calls("/rest/v1/rpc/bump_email_experiment_event")).toEqual([]);
    expect(calls("/rest/v1/survey_submission?")).toEqual([]);
    // Its claim still guards against a replay, under no template.
    expect(bodies("/rest/v1/resend_webhook_event")).toEqual([
      expect.objectContaining({ message_id: SES_ID, template: null }),
    ]);
  });

  it("names SES, not Resend, in the ops alert for a delayed delivery", async () => {
    await post(
      notification(sesEvent("DeliveryDelay", { deliveryDelay: { delayType: "MailboxFull" } }))
    );
    expect(mockSlack).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "email_delivery_delayed",
        text: expect.stringMatching(/^:hourglass_flowing_sand: SES delivery delayed/),
      })
    );
  });

  it("tells ops when the topic's subscription is removed", async () => {
    const res = await post(
      sign({
        Type: "UnsubscribeConfirmation",
        MessageId: "unsub-1",
        Token: "abc",
        TopicArn: TOPIC,
        Message: "You have unsubscribed.",
        SubscribeURL: SUBSCRIBE_URL,
        Timestamp: "2026-12-08T09:00:00.000Z",
        SigningCertURL: CERT_URL,
      })
    );
    expect(res.status).toBe(200);
    expect(calls(SUBSCRIBE_URL)).toEqual([]);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.anything(),
      expect.stringContaining("subscription removed")
    );
    expect(mockSlack).toHaveBeenCalledWith(
      expect.objectContaining({
        channel: "ops",
        text: expect.stringContaining("the SNS subscription was removed"),
      })
    );
  });

  it("answers 200 to a notification that holds no SES event", async () => {
    const res = await post(
      sign({ ...notification("x"), Message: "not json", Signature: undefined })
    );
    expect(res.status).toBe(200);
    expect(calls("/rest/v1/")).toEqual([]);
  });
});

describe("snsUrl: SNS's own host for the topic's region, exactly", () => {
  it("takes the topic region's SNS host over https", () => {
    expect(snsUrl(CERT_URL, TOPIC)?.pathname).toMatch(/^\/SimpleNotificationService-/);
  });

  it("refuses a host built from a region that is no AWS region", () => {
    const arn = "arn:aws:sns:s3-website-us-east-1:674033097305:loveiq-ses-events";
    expect(snsUrl("https://sns.s3-website-us-east-1.amazonaws.com/x.pem", arn)).toBeNull();
    expect(snsUrl(CERT_URL, "not-an-arn")).toBeNull();
  });
});

describe("normaliseSesEvent: SES's event types under Resend's names", () => {
  it.each([
    ["Send", "email.sent"],
    ["Delivery", "email.delivered"],
    ["Open", "email.opened"],
    ["Click", "email.clicked"],
    ["Complaint", "email.complained"],
    ["Reject", "email.failed"],
    ["Rendering Failure", "email.failed"],
    ["DeliveryDelay", "email.delivery_delayed"],
  ])("%s is %s", (eventType, type) => {
    expect(normaliseSesEvent(sesEvent(eventType))).toMatchObject({
      type,
      data: {
        email_id: SES_ID,
        to: ["Reader@Example.com"],
        tags: expect.arrayContaining([
          { name: "stage", value: "nl_loveiq_2" },
          { name: "sub", value: "42" },
        ]),
      },
    });
  });

  it("passes the send's template tag on, as every other tag", () => {
    expect(
      normaliseSesEvent(sesEvent("Send", {}, { template: "chapter_nudge" }))?.data.tags
    ).toContainEqual({
      name: "template",
      value: "chapter_nudge",
    });
  });

  it("names the bounced, complaining or delayed address when it is one we sent to", () => {
    const delayed = sesEvent("DeliveryDelay", {
      deliveryDelay: { delayedRecipients: [{ emailAddress: "slow@example.com" }] },
    });
    delayed.mail.destination = ["first@example.com", "Slow@Example.com"];
    expect(normaliseSesEvent(delayed)?.data.to).toEqual(["Slow@Example.com"]);
  });

  it("names the address sent to when a bounce names one we never mailed (a forward target)", () => {
    const bounce = sesEvent("Bounce", {
      bounce: {
        bounceType: "Permanent",
        bouncedRecipients: [{ emailAddress: "fwd@elsewhere.example" }],
      },
    });
    expect(normaliseSesEvent(bounce)?.data.to).toEqual(["Reader@Example.com"]);
  });

  it.each([
    ["a bounce", "Suppressed"],
    ["a bounce", "OnAccountSuppressionList"],
    ["a bounce", "OnTenantSuppressionList"],
    ["a bounce", "EmailValidationSuppressed"],
    ["a complaint", "OnAccountSuppressionList"],
    ["a complaint", "OnTenantSuppressionList"],
  ])("reads %s with subtype %s as email.suppressed", (kind, subType) => {
    const raw =
      kind === "a bounce"
        ? sesEvent("Bounce", { bounce: { bounceType: "Permanent", bounceSubType: subType } })
        : sesEvent("Complaint", { complaint: { complaintSubType: subType } });
    expect(normaliseSesEvent(raw)?.type).toBe("email.suppressed");
  });

  it("takes the event's own time, else the send's", () => {
    expect(
      normaliseSesEvent(sesEvent("Open", { open: { timestamp: "2026-12-08T11:00:00.000Z" } }))
        ?.created_at
    ).toBe("2026-12-08T11:00:00.000Z");
    expect(normaliseSesEvent(sesEvent("Send", { send: {} }))?.created_at).toBe(
      "2026-12-08T09:00:05.000Z"
    );
  });

  it.each([
    ["an unknown type", { eventType: "Subscription", mail: {} }],
    ["no mail", { eventType: "Delivery" }],
    ["an undetermined bounce", sesEvent("Bounce", { bounce: { bounceType: "Undetermined" } })],
    ["nothing", null],
  ])("has nothing to do with %s", (_label, raw) => {
    expect(normaliseSesEvent(raw)).toBeNull();
  });
});
