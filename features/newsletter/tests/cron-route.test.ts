import { beforeEach, describe, expect, it, vi } from "vitest";

/** GET /api/cron/newsletter: what the run's record says about email 4's one-off send. */

vi.mock("@shared/observability/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock("@shared/http/is-prod-cron-host", () => ({ isProdCronHost: () => true }));
vi.mock("@features/email-journeys/server/send", () => ({
  getResend: () => ({ emails: { send: vi.fn() } }),
}));

let result: Record<string, unknown> = {};
vi.mock("@features/newsletter/server/run", () => ({ runNewsletter: vi.fn(async () => result) }));

const recorded: Array<{ status: string; message?: string }> = [];
vi.mock("@shared/observability/slack-alert-dedup", () => ({
  startCronTimer: () => async () => {},
  recordCronRun: async (_name: string, _startedAt: number, status: string, message?: string) => {
    recorded.push({ status, message });
  },
}));

import { GET } from "@/app/api/cron/newsletter/route";

const SECRET = "test-cron-secret";
const req = () =>
  new Request("https://www.loveiq.org/api/cron/newsletter", {
    headers: { authorization: `Bearer ${SECRET}` },
  });
const runWith = (oneOff: { sent: number; failed: number; error: boolean; retried?: number }) => ({
  enrolled: { optin: 0, backlog: 0 },
  sent: 0,
  failed: 0,
  held: 0,
  skipped: 0,
  oneOff,
  stoppedEarly: false,
});

beforeEach(() => {
  process.env.CRON_SECRET = SECRET;
  recorded.length = 0;
});

describe("/api/cron/newsletter: email 4's one-off send in the run's record", () => {
  it("counts its sends", async () => {
    result = runWith({ sent: 12, failed: 1, error: false });
    expect((await GET(req())).status).toBe(200);
    expect(recorded).toEqual([
      { status: "success", message: expect.stringContaining("email 4 once: sent 12, failed 1") },
    ]);
  });

  it("records an error, not a quiet zero, when the send stopped on one", async () => {
    result = runWith({ sent: 0, failed: 0, error: true });
    await GET(req());
    expect(recorded).toEqual([
      { status: "error", message: expect.stringContaining("email 4 once: stopped by an error") },
    ]);
  });

  it("says how many sends were put off, and records an error when none went", async () => {
    result = runWith({ sent: 0, failed: 0, error: false, retried: 4 });
    await GET(req());
    expect(recorded).toEqual([
      {
        status: "error",
        message: expect.stringContaining(
          "email 4 once: sent 0, failed 0, 4 put off to the next run"
        ),
      },
    ]);
  });
});
