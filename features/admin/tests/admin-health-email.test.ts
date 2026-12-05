import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The admin health page's email row (features/admin/server/health.ts) names the provider that
 * sends: Resend while EMAIL_PROVIDER is unset, as before; Amazon SES, with its keys and its events
 * topic, when it is "ses".
 */
vi.mock("@shared/observability/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("@features/admin/server/supabase", () => ({
  supabaseFetch: vi.fn().mockRejectedValue(new Error("offline")),
  countRows: vi.fn().mockResolvedValue(0),
}));

import { buildHealthStatusSnapshot } from "@features/admin/server/health";

const emailRow = async () =>
  (await buildHealthStatusSnapshot()).services.find((s) => s.name.endsWith("(Email)"));

beforeEach(() => {
  delete process.env.EMAIL_PROVIDER;
  process.env.RESEND_API_KEY = "re_test";
  process.env.SES_ACCESS_KEY_ID = "AKIATEST";
  process.env.SES_SECRET_ACCESS_KEY = "test-secret";
  process.env.SES_SNS_TOPIC_ARN = "arn:aws:sns:eu-central-1:000000000000:loveiq-ses-events";
});

describe("admin health: the email provider", () => {
  it("shows Resend while EMAIL_PROVIDER is unset", async () => {
    expect(await emailRow()).toMatchObject({ name: "Resend (Email)", status: "healthy" });
  });

  it("shows Amazon SES with EMAIL_PROVIDER=ses, degraded without its events topic", async () => {
    process.env.EMAIL_PROVIDER = "ses";
    expect(await emailRow()).toMatchObject({ name: "Amazon SES (Email)", status: "healthy" });
    delete process.env.SES_SNS_TOPIC_ARN;
    expect(await emailRow()).toMatchObject({ name: "Amazon SES (Email)", status: "degraded" });
  });
});
