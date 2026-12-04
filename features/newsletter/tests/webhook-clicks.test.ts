import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The Resend webhook's newsletter clicks (app/api/resend/webhook/route.ts, recordMessageEvent):
 * a click on a newsletter email is kept once as "clicked" and once by the kind of link,
 * "clicked_main" or "clicked_other" (AP-Analytics' two CTRs). A click on its preferences or
 * unsubscribe link is someone leaving: nothing is kept and no "came back" ping goes. Every other
 * email keeps its one "clicked" row, as before.
 */

const { mockFetch, mockVerify, mockAddToSuppression, mockNoteReaderReturn } = vi.hoisted(() => ({
  mockFetch: vi.fn(),
  mockVerify: vi.fn(),
  mockAddToSuppression: vi.fn(),
  mockNoteReaderReturn: vi.fn(),
}));

vi.mock("svix", () => ({
  Webhook: class {
    verify(...args: unknown[]) {
      return mockVerify(...args);
    }
  },
}));
vi.mock("@upstash/redis", () => ({ Redis: class {} }));
vi.mock("@shared/http/fetch-with-timeout", () => ({
  fetchWithTimeout: (...args: unknown[]) => mockFetch(...args),
}));
vi.mock("@shared/observability/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("@shared/observability/slack", () => ({
  notifySlack: vi.fn(),
  maskEmail: (e: string) => e,
  escapeSlack: (s: string) => s,
}));
vi.mock("@shared/emails/suppression", () => ({
  addToSuppression: (...args: unknown[]) => mockAddToSuppression(...args),
}));
vi.mock("@features/attribution/server/return-ping", () => ({
  noteReaderReturn: (...args: unknown[]) => mockNoteReaderReturn(...args),
}));

import { POST } from "@/app/api/resend/webhook/route";
import { flushAfterResponse } from "@shared/http/after-response";

const EMAIL_ID = "4ef9a417-02e9-4d39-ad75-9611e0fcc33c";
const SITE = "https://www.loveiq.org";
const MAIN = `${SITE}/report/rpt_SECRET?from=email&utm_source=email&utm_medium=newsletter&utm_campaign=nl_loveiq_2&utm_content=main`;
const BOOK =
  "https://www.amazon.com/dp/1982165316?utm_source=email&utm_medium=newsletter&utm_campaign=nl_loveiq_3&utm_content=book_come_as_you_are";

function request() {
  return new Request(`${SITE}/api/resend/webhook`, {
    method: "POST",
    headers: {
      "svix-id": `msg_${Math.random().toString(36).slice(2)}`,
      "svix-timestamp": "1",
      "svix-signature": "v1,x",
    },
    body: "{}",
  });
}

/** A click on an email of the given stage, sent to its submission's own reader. */
const click = (link: unknown, stage = "nl_loveiq_2", type = "email.clicked") => ({
  type,
  created_at: "2026-12-08T09:30:00.000Z",
  data: {
    email_id: EMAIL_ID,
    created_at: "2026-12-08T09:00:05.000Z",
    to: ["reader@example.com"],
    tags: [
      { name: "stage", value: stage },
      { name: "sub", value: "42" },
      { name: "arm", value: "am" },
    ],
    ...(link === undefined ? {} : { click: { link, userAgent: "Mozilla/5.0 (iPhone)" } }),
  },
});

/** The rows the webhook kept for the email, in order. */
const kept = () =>
  mockFetch.mock.calls
    .filter((c) => String(c[0]).endsWith("/rest/v1/email_message_event"))
    .map((c) => JSON.parse((c[1] as { body: string }).body) as Record<string, unknown>);
const lookedUp = () =>
  mockFetch.mock.calls.some((c) => String(c[0]).includes("/rest/v1/survey_submission?"));

async function deliver(payload: unknown) {
  mockVerify.mockReturnValue(payload);
  const res = await POST(request());
  await flushAfterResponse();
  return res;
}

beforeEach(() => {
  vi.clearAllMocks();
  process.env.RESEND_WEBHOOK_SECRET = "whsec_test";
  process.env.SUPABASE_URL = "https://test.supabase.co";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test-key";
  mockAddToSuppression.mockResolvedValue(true);
  // The reader lookup answers the submission's owner; every write succeeds.
  mockFetch.mockImplementation(async (url: string) =>
    String(url).includes("/rest/v1/survey_submission?")
      ? {
          ok: true,
          status: 200,
          headers: new Headers(),
          json: async () => [{ app_user: { email: "reader@example.com" } }],
        }
      : { ok: true, status: 201, headers: new Headers() }
  );
});

const row = (eventType: string) => ({
  resend_id: EMAIL_ID,
  event_type: eventType,
  stage: "nl_loveiq_2",
  survey_submission_id: 42,
  variant: "am",
  first_at: "2026-12-08T09:30:00.000Z",
});

describe("resend webhook: a newsletter email's clicks", () => {
  it("keeps a click on the main call to action as clicked and clicked_main, and hears the reader come back", async () => {
    expect((await deliver(click(MAIN))).status).toBe(200);
    expect(kept()).toEqual([row("clicked"), row("clicked_main")]);
    expect(mockNoteReaderReturn).toHaveBeenCalledTimes(1);
    expect(mockNoteReaderReturn.mock.calls[0]![0]).toMatchObject({
      submissionId: 42,
      via: "nl_loveiq_2",
    });
  });

  it("keeps a click on any other link as clicked and clicked_other", async () => {
    await deliver(click(BOOK));
    await deliver(click(`${SITE}/report/rpt_SECRET?utm_content=book`));
    expect(kept()).toEqual([
      row("clicked"),
      row("clicked_other"),
      row("clicked"),
      row("clicked_other"),
    ]);
    expect(mockNoteReaderReturn).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["the preferences page", `${SITE}/api/email-preferences/open?t=abc.def&from=topics`],
    ["the footer's unsubscribe", `${SITE}/api/email-preferences/open?t=abc.def`],
    ["the one-click unsubscribe", `${SITE}/api/unsubscribe?token=abc&src=nl_loveiq_2`],
    ["the email address", "mailto:hello@loveiq.org"],
  ])("keeps nothing for a click on %s, and pings no return", async (_label, link) => {
    expect((await deliver(click(link))).status).toBe(200);
    expect(kept()).toEqual([]);
    expect(lookedUp()).toBe(false);
    expect(mockNoteReaderReturn).not.toHaveBeenCalled();
  });

  it("still keeps one clicked row when Resend sent no link it can read", async () => {
    await deliver(click(undefined));
    await deliver(click("not a link"));
    expect(kept()).toEqual([row("clicked"), row("clicked")]);
  });

  it("keeps a newsletter email's other events once, as before", async () => {
    await deliver(click(MAIN, "nl_loveiq_2", "email.opened"));
    expect(kept()).toEqual([row("opened")]);
  });
});

describe("resend webhook: every other email's clicks, unchanged", () => {
  it("keeps one clicked row, even for a link tagged as a main call to action", async () => {
    await deliver(click(MAIN, "72h_no_unlock"));
    expect(kept()).toEqual([{ ...row("clicked"), stage: "72h_no_unlock" }]);
    expect(mockNoteReaderReturn).toHaveBeenCalledTimes(1);
  });

  it("keeps a click on its preferences-looking link too: only the newsletter's are someone leaving", async () => {
    await deliver(click(`${SITE}/email-preferences?t=abc.def`, "report_ready"));
    expect(kept()).toEqual([{ ...row("clicked"), stage: "report_ready" }]);
  });
});
