import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * shared/emails/mailer.ts: Resend while EMAIL_PROVIDER is unset, exactly as before; Amazon SES when
 * it is "ses", taking Resend's payload and answering in Resend's result shape, with SES's errors in
 * the terms the callers already handle (429: nothing sent, try later).
 */

const { mockResendCtor, mockResendSend, mockSesSend, mockSesCtor } = vi.hoisted(() => ({
  mockResendCtor: vi.fn(),
  mockResendSend: vi.fn(),
  mockSesSend: vi.fn(),
  mockSesCtor: vi.fn(),
}));

vi.mock("resend", () => ({
  Resend: class {
    emails = { send: mockResendSend };
    constructor(key?: string) {
      mockResendCtor(key);
    }
  },
}));

// The real SendEmailCommand and exception classes; only the client's network call is faked.
vi.mock("@aws-sdk/client-sesv2", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@aws-sdk/client-sesv2")>()),
  SESv2Client: class {
    constructor(config: unknown) {
      mockSesCtor(config);
    }
    send = mockSesSend;
  },
}));

import {
  AccountSuspendedException,
  BadRequestException,
  ConflictException,
  LimitExceededException,
  MailFromDomainNotVerifiedException,
  MessageRejected,
  NotFoundException,
  SendingPausedException,
  TooManyRequestsException,
  type SendEmailCommandInput,
} from "@aws-sdk/client-sesv2";
import { emailProvider, getMailer } from "@shared/emails/mailer";
import { sendKitEmail } from "@features/email-journeys/server/send";

const payload = {
  from: "LoveIQ <hello@loveiq.org>",
  to: "reader@example.com",
  replyTo: "hello@loveiq.org",
  subject: "Your report is ready ✨",
  html: "<p>Hi</p>",
  text: "Hi",
  headers: {
    "List-Unsubscribe": "<https://www.loveiq.org/api/unsubscribe?token=t>",
    "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    "X-LoveIQ-Stage": "report_ready",
  },
  tags: [
    { name: "stage", value: "report_ready" },
    { name: "sub", value: "42" },
    { name: "exp", value: "survey complete/v2" },
    { name: "empty", value: "" },
  ],
};

/** The command the SES client was last asked to send. */
const sentInput = () =>
  (mockSesSend.mock.calls.at(-1)![0] as { input: SendEmailCommandInput }).input;
const meta = (httpStatusCode: number) => ({ $metadata: { httpStatusCode } });

beforeEach(() => {
  vi.clearAllMocks();
  delete process.env.EMAIL_PROVIDER;
  delete process.env.SES_REGION;
  delete process.env.SES_CONFIGURATION_SET;
  process.env.RESEND_API_KEY = "re_test";
  process.env.SES_ACCESS_KEY_ID = "AKIATEST";
  process.env.SES_SECRET_ACCESS_KEY = "test-secret";
  mockSesSend.mockResolvedValue({ MessageId: "0107019a-ses-id-000000" });
});

describe("getMailer with EMAIL_PROVIDER unset: Resend, untouched", () => {
  it.each([undefined, "", "resend", "anything-else"])("EMAIL_PROVIDER=%s is Resend", (v) => {
    if (v !== undefined) process.env.EMAIL_PROVIDER = v;
    expect(emailProvider()).toBe("resend");
  });

  it("hands the payload and options to Resend as they are, and its answer back as it is", async () => {
    const answer = { data: { id: "re_1" }, error: null, headers: null };
    mockResendSend.mockResolvedValue(answer);
    const options = { idempotencyKey: "mira-nudge-1" };
    expect(await getMailer().emails.send(payload, options)).toBe(answer);
    expect(mockResendCtor).toHaveBeenCalledWith("re_test");
    expect(mockResendSend).toHaveBeenCalledWith(payload, options);
    expect(mockSesSend).not.toHaveBeenCalled();
  });
});

describe("getMailer with EMAIL_PROVIDER=ses", () => {
  beforeEach(() => {
    process.env.EMAIL_PROVIDER = "ses";
  });

  it("sends through SES with the same fields, and answers with SES's message id", async () => {
    const result = await getMailer().emails.send(payload);
    expect(result).toEqual({ data: { id: "0107019a-ses-id-000000" }, error: null, headers: null });
    expect(mockResendCtor).not.toHaveBeenCalled();
    expect(mockSesCtor).toHaveBeenCalledWith(
      expect.objectContaining({
        region: "eu-central-1",
        credentials: { accessKeyId: "AKIATEST", secretAccessKey: "test-secret" },
        maxAttempts: 1,
      })
    );
    expect(sentInput()).toEqual({
      FromEmailAddress: "LoveIQ <hello@loveiq.org>",
      Destination: { ToAddresses: ["reader@example.com"] },
      ReplyToAddresses: ["hello@loveiq.org"],
      Content: {
        Simple: {
          Subject: { Data: "Your report is ready ✨", Charset: "UTF-8" },
          Body: {
            Html: { Data: "<p>Hi</p>", Charset: "UTF-8" },
            Text: { Data: "Hi", Charset: "UTF-8" },
          },
          Headers: [
            { Name: "List-Unsubscribe", Value: "<https://www.loveiq.org/api/unsubscribe?token=t>" },
            { Name: "List-Unsubscribe-Post", Value: "List-Unsubscribe=One-Click" },
            { Name: "X-LoveIQ-Stage", Value: "report_ready" },
          ],
        },
      },
      // Letters, digits, _ and - only; a tag left empty is dropped.
      EmailTags: [
        { Name: "stage", Value: "report_ready" },
        { Name: "sub", Value: "42" },
        { Name: "exp", Value: "survey_complete_v2" },
      ],
      ConfigurationSetName: "loveiq",
    });
  });

  it("takes the region and configuration set from the environment", async () => {
    process.env.SES_REGION = "eu-west-1";
    process.env.SES_CONFIGURATION_SET = "loveiq-staging";
    await getMailer().emails.send(payload);
    expect(mockSesCtor).toHaveBeenCalledWith(expect.objectContaining({ region: "eu-west-1" }));
    expect(sentInput().ConfigurationSetName).toBe("loveiq-staging");
  });

  it("sends every recipient list and an attachment by its bytes (a string is base64, as Resend reads it)", async () => {
    const ics = "BEGIN:VCALENDAR\r\nEND:VCALENDAR";
    await getMailer().emails.send({
      ...payload,
      to: ["a@example.com", "b@example.com"],
      cc: "c@example.com",
      bcc: ["d@example.com"],
      attachments: [
        {
          filename: "invite.ics",
          content: Buffer.from(ics).toString("base64"),
          contentType: "text/calendar; charset=utf-8; method=REQUEST",
        },
      ],
    });
    const input = sentInput();
    expect(input.Destination).toEqual({
      ToAddresses: ["a@example.com", "b@example.com"],
      CcAddresses: ["c@example.com"],
      BccAddresses: ["d@example.com"],
    });
    const [attachment] = input.Content!.Simple!.Attachments!;
    expect(attachment).toMatchObject({
      FileName: "invite.ics",
      ContentType: "text/calendar; charset=utf-8; method=REQUEST",
      ContentDisposition: "ATTACHMENT",
    });
    expect(Buffer.from(attachment!.RawContent!).toString()).toBe(ics);
  });

  it("sends a text-only email without an HTML part", async () => {
    await getMailer().emails.send({
      from: payload.from,
      to: "ops@example.com",
      subject: "Alert",
      text: "Budget used",
    });
    expect(sentInput().Content!.Simple!.Body).toEqual({
      Text: { Data: "Budget used", Charset: "UTF-8" },
    });
    expect(sentInput().EmailTags).toBeUndefined();
  });

  it("refuses what it can't send as asked, and sends nothing", async () => {
    const result = await getMailer().emails.send({
      ...payload,
      scheduledAt: "2026-12-24T09:00:00Z",
    });
    expect(result.error).toMatchObject({ name: "validation_error", statusCode: 422 });
    expect(mockSesSend).not.toHaveBeenCalled();
  });

  it("answers missing_api_key without its keys, as a 429 (nothing went, try later), and builds no client", async () => {
    delete process.env.SES_SECRET_ACCESS_KEY;
    const result = await getMailer().emails.send(payload);
    expect(result).toMatchObject({
      data: null,
      error: { name: "missing_api_key", statusCode: 429 },
    });
    expect(mockSesCtor).not.toHaveBeenCalled();
  });

  it.each([
    [
      "TooManyRequestsException",
      new TooManyRequestsException({ message: "slow down", ...meta(429) }),
      429,
      "rate_limit_exceeded",
    ],
    [
      "LimitExceededException (the daily quota)",
      new LimitExceededException({ message: "quota", ...meta(400) }),
      429,
      "rate_limit_exceeded",
    ],
    [
      "MessageRejected",
      new MessageRejected({ message: "rejected", ...meta(400) }),
      400,
      "validation_error",
    ],
    [
      "BadRequestException",
      new BadRequestException({ message: "bad", ...meta(400) }),
      400,
      "validation_error",
    ],
    // The account or its setup, not this email: nothing went, and a later try can succeed.
    [
      "an unverified MAIL FROM domain",
      new MailFromDomainNotVerifiedException({ message: "no", ...meta(400) }),
      429,
      "application_error",
    ],
    [
      "a paused account",
      new SendingPausedException({ message: "paused", ...meta(400) }),
      429,
      "application_error",
    ],
    [
      "a suspended account",
      new AccountSuspendedException({ message: "suspended", ...meta(400) }),
      429,
      "application_error",
    ],
    [
      "a missing configuration set",
      new NotFoundException({ message: "no config set", ...meta(404) }),
      429,
      "application_error",
    ],
    [
      "denied access",
      Object.assign(new Error("AccessDeniedException"), {
        name: "AccessDeniedException",
        ...meta(403),
      }),
      429,
      "application_error",
    ],
    [
      "unknown keys",
      Object.assign(new Error("UnrecognizedClientException"), {
        name: "UnrecognizedClientException",
        ...meta(403),
      }),
      429,
      "application_error",
    ],
    [
      "a wrong secret",
      Object.assign(new Error("SignatureDoesNotMatch"), {
        name: "SignatureDoesNotMatch",
        ...meta(403),
      }),
      429,
      "application_error",
    ],
    [
      "any other 403",
      Object.assign(new Error("SomethingNew"), { name: "SomethingNew", ...meta(403) }),
      429,
      "application_error",
    ],
    [
      "no keys found by the SDK",
      Object.assign(new Error("CredentialsProviderError"), { name: "CredentialsProviderError" }),
      429,
      "application_error",
    ],
    [
      "any other client error",
      new ConflictException({ message: "conflict", ...meta(409) }),
      500,
      "application_error",
    ],
    [
      "a 503",
      Object.assign(new Error("unavailable"), {
        name: "ServiceUnavailable",
        $fault: "server",
        ...meta(503),
      }),
      503,
      "application_error",
    ],
    [
      "no answer at all",
      Object.assign(new Error("socket hang up"), { name: "TimeoutError" }),
      500,
      "application_error",
    ],
  ])("maps %s to %i", async (_label, err, statusCode, name) => {
    mockSesSend.mockRejectedValue(err);
    const result = await getMailer().emails.send(payload);
    expect(result.data).toBeNull();
    expect(result.error).toMatchObject({ name, statusCode });
    expect(result.error!.message).toMatch(/^SES /);
  });

  it("lets claimAndSend free the claim on SES throttling or a broken setup, and keep it on a refusal", async () => {
    const spec = {
      to: "reader@example.com",
      stage: "report_ready",
      email: { subject: "s", html: "<p>h</p>", text: "t" },
    } as Parameters<typeof sendKitEmail>[1];
    mockSesSend.mockRejectedValueOnce(
      new TooManyRequestsException({ message: "slow down", ...meta(429) })
    );
    expect(await sendKitEmail(getMailer(), spec)).toMatchObject({ sent: false, retry: true });
    mockSesSend.mockRejectedValueOnce(
      new SendingPausedException({ message: "paused", ...meta(400) })
    );
    expect(await sendKitEmail(getMailer(), spec)).toMatchObject({ sent: false, retry: true });
    mockSesSend.mockRejectedValueOnce(new MessageRejected({ message: "rejected", ...meta(400) }));
    expect(await sendKitEmail(getMailer(), spec)).toMatchObject({ sent: false, retry: false });
    expect(await sendKitEmail(getMailer(), spec)).toEqual({
      sent: true,
      resendId: "0107019a-ses-id-000000",
    });
  });
});
