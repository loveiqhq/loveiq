import { afterEach, expect, it, vi } from "vitest";

const mockFetch = vi.fn();
vi.mock("@shared/http/fetch-with-timeout", () => ({
  fetchWithTimeout: (url: string) => mockFetch(url),
}));

import { getStripeCheckoutCustomerEmail } from "@features/checkout/server/stripeCheckout";

afterEach(() => {
  vi.unstubAllEnvs();
});

/**
 * The checkout routes ask `resolveSubmissionAccessContext` for the report too. When only that one
 * fell back to the session, a request with a made-up token and its own session got a report but no
 * email, and a 5xx, which rings the on-call phone.
 */
it("falls back to the session when the token is unknown, as the access lookup does", async () => {
  vi.stubEnv("SUPABASE_URL", "https://test.supabase.co");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "test-service-key");
  mockFetch.mockImplementation(async (url: string) => {
    if (url.includes("/report_access_token?")) return { ok: true, json: async () => [] };
    if (url.includes("?session_id=eq.")) return { ok: true, json: async () => [{ id: 42 }] };
    return { ok: true, json: async () => [{ app_user: { email: "ana@example.com" } }] };
  });
  expect(
    await getStripeCheckoutCustomerEmail({
      reportSessionId: "550e8400-e29b-41d4-a716-446655440222",
      reportToken: "rpt_ABCDEFGHIJKLMNOPQRST",
    })
  ).toBe("ana@example.com");
});
