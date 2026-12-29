// The admin export/erasure tool (F-01) covers the Libido Blueprint (DPIA §8): a person's surveys
// are found by the email on their details, exported whole, and erased by deleting the details and
// requests and emptying the survey row, whose payments stay for accounting.
import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ fetch: vi.fn(), all: vi.fn() }));
vi.mock("@features/admin/server/supabase", () => ({
  supabaseFetch: db.fetch,
  fetchAllRows: db.all,
}));
vi.mock("@features/mira/server/store", () => ({ deleteAccount: vi.fn() }));
vi.mock("@shared/observability/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { deleteDataSubject, exportDataSubject } from "@features/admin/server/data-subject";
import { reportLink, reportStepsId } from "@features/libido-blueprint/server/store";

const R1 = "11111111-2222-4333-8444-555555555555";
const R2 = "66666666-7777-4888-9999-aaaaaaaaaaaa";
const IDS = `in.(${R1},${R2})`;
const CONTACTS = [
  { response_id: R1, email: "mia@example.com", name: "Mia", state_of_desire_opt_in_at: null },
  { response_id: R2, email: "mia@example.com", name: "Mia", state_of_desire_opt_in_at: null },
];
const TICKED = "2026-12-21T15:30:00+00:00";
vi.stubEnv("UNSUBSCRIBE_SECRET", "a-secret-for-the-report-links");
/** Their reports' steps, found from the ids alone: the count keeps no link and no address. */
const STEPS = `visitor_id=in.(${reportStepsId(R1)},${reportStepsId(R2)})`;
/** Which of our emails went to them about these reports, and to another buyer of one. */
const SENDS = `target=in.(libido:${R1},libido:${R1}-payer,libido:${R2},libido:${R2}-payer)`;
const ok = (rows: unknown, count = 0) =>
  new Response(JSON.stringify(rows), {
    status: 200,
    headers: { "content-range": `*/${count}` },
  });

let contactsOk: boolean;
/** The surveys that ever asked for a therapist, or null when that can't be read. */
let asked: string[] | null;
let contacts: Array<
  Omit<(typeof CONTACTS)[number], "state_of_desire_opt_in_at"> & {
    state_of_desire_opt_in_at: string | null;
    libido_blueprint_response?: { report_token_hash: string | null };
  }
>;
const calls = () =>
  db.fetch.mock.calls.map(([path, init]) => ({
    method: (init?.method as string | undefined) ?? "GET",
    path: path as string,
    body: init?.body ? JSON.parse(init.body as string) : undefined,
  }));

beforeEach(() => {
  vi.clearAllMocks();
  contactsOk = true;
  contacts = CONTACTS;
  asked = [];
  db.fetch.mockImplementation(async (path: string, init?: { method?: string }) => {
    const method = init?.method ?? "GET";
    if (path.startsWith("/rest/v1/libido_blueprint_contact?email=eq.mia%40example.com")) {
      if (!contactsOk) return new Response("{}", { status: 500 });
      return ok(contacts);
    }
    if (path.includes("&kind=eq.therapist")) {
      return asked
        ? ok(asked.map((response_id) => ({ response_id })))
        : new Response("{}", { status: 500 });
    }
    if (path.startsWith("/rest/v1/libido_blueprint_") && method === "GET") {
      return ok([{ from: path.split("?")[0] }]);
    }
    if (path.startsWith("/rest/v1/libido_blueprint_") && method !== "GET") return ok(null, 2);
    return ok([]);
  });
  db.all.mockImplementation(async () => []);
});

describe("DSAR export covers the Libido Blueprint (Art. 15)", () => {
  it("exports every survey's details, answers and report, requests, payments and steps", async () => {
    const result = await exportDataSubject("mia@example.com");
    expect(result.ok).toBe(true);
    expect(result.exportData?.libido_blueprint_contact).toEqual(CONTACTS);
    for (const table of [
      "libido_blueprint_response",
      "libido_blueprint_request",
      "libido_blueprint_payment",
      "libido_blueprint_step",
    ]) {
      expect(result.exportData?.[table], table).toEqual([{ from: `/rest/v1/${table}` }]);
    }
    const paths = calls().map((c) => c.path);
    expect(paths).toContain(`/rest/v1/libido_blueprint_response?id=${IDS}&select=*`);
    expect(paths).toContain(`/rest/v1/libido_blueprint_request?response_id=${IDS}&select=*`);
    expect(paths).toContain(`/rest/v1/libido_blueprint_payment?response_id=${IDS}&select=*`);
    expect(paths).toContain(`/rest/v1/libido_blueprint_step?${STEPS}&select=*`);
    expect(paths).toContain(`/rest/v1/email_journey_send?${SENDS}&select=*`);
  });

  it("says so when the details can't be read, instead of exporting nothing", async () => {
    contactsOk = false;
    const result = await exportDataSubject("mia@example.com");
    expect(result.ok).toBe(false);
    expect(result.warnings.join(" ")).toMatch(/libido_blueprint_contact/);
  });
});

describe("a report whose link was made with another secret", () => {
  it.each([
    ["export", exportDataSubject],
    ["erasure", deleteDataSubject],
  ])("has steps nobody can find again, and the %s says so", async (_which, request) => {
    const warned = async (...hashes: (string | null)[]) => {
      contacts = CONTACTS.map((c, i) => ({
        ...c,
        libido_blueprint_response: { report_token_hash: hashes[i] ?? null },
      }));
      const { ok: complete, warnings } = await request("mia@example.com");
      expect(complete).toBe(true);
      return warnings.filter((w) => w.startsWith("libido_blueprint_step:"));
    };
    // Theirs, and one erased before: nothing to say.
    expect(await warned(reportLink(R1).hash, null)).toEqual([]);
    expect(await warned(reportLink(R1).hash, "made-with-an-older-secret")).toEqual([
      expect.stringContaining("1 report"),
    ]);
  });
});

describe("DSAR erasure covers the Libido Blueprint (Art. 17)", () => {
  it("deletes the details, requests and steps, empties each survey and its link, and keeps the payments", async () => {
    const result = await deleteDataSubject("mia@example.com");
    expect(result.ok).toBe(true);
    const writes = calls().filter((c) => c.method !== "GET");
    expect(writes).toContainEqual(
      expect.objectContaining({
        method: "DELETE",
        path: `/rest/v1/libido_blueprint_request?response_id=${IDS}`,
      })
    );
    expect(writes).toContainEqual(
      expect.objectContaining({
        method: "DELETE",
        path: `/rest/v1/libido_blueprint_contact?response_id=${IDS}`,
      })
    );
    expect(writes).toContainEqual(
      expect.objectContaining({ method: "DELETE", path: `/rest/v1/libido_blueprint_step?${STEPS}` })
    );
    expect(writes).toContainEqual(
      expect.objectContaining({ method: "DELETE", path: `/rest/v1/email_journey_send?${SENDS}` })
    );
    // The details are how a second run finds the rest, so they go last.
    expect(writes.findIndex((c) => c.path.includes("libido_blueprint_contact"))).toBeGreaterThan(
      writes.findIndex((c) => c.path.includes("email_journey_send?target"))
    );
    expect(writes).toContainEqual({
      method: "PATCH",
      path: `/rest/v1/libido_blueprint_response?id=${IDS}`,
      body: {
        answers: {},
        result: {},
        ai: null,
        report_token_hash: null,
        previous_response_id: null,
        utm_source: null,
        utm_medium: null,
        utm_campaign: null,
      },
    });
    // Payments stay, for accounting, pointing at a survey row with nothing personal left in it.
    expect(writes.some((c) => c.path.startsWith("/rest/v1/libido_blueprint_payment"))).toBe(false);
    expect(result.rowsAffected.libido_blueprint_response_emptied).toBe(2);
  });

  it("names the person in PostHog, with their recordings and tapped answers, for a delete by hand", async () => {
    const { warnings } = await deleteDataSubject("mia@example.com");
    expect(warnings.filter((w) => w.startsWith("PostHog"))).toEqual([
      "PostHog: delete this address's person by hand, if there is one, with the events and recordings. Its copies of these tables follow by themselves only if they are set to full refresh: an incremental one keeps the answers",
    ]);
    contacts = [];
    expect((await deleteDataSubject("mia@example.com")).warnings.join(" ")).not.toMatch(/PostHog/);
  });

  it("names the State of Desire line in Slack, which holds the address, only where one was posted", async () => {
    expect((await deleteDataSubject("mia@example.com")).warnings.join(" ")).not.toMatch(
      /State of Desire/
    );
    contacts = [CONTACTS[0]!, { ...CONTACTS[1]!, state_of_desire_opt_in_at: TICKED }];
    const result = await deleteDataSubject("mia@example.com");
    expect(result.ok).toBe(true);
    expect(result.warnings.join(" ")).toMatch(/survey channel.*State of Desire.*by hand/);
    // The warning goes to staff's screen and the audit log: never the address itself.
    expect(result.warnings.join(" ")).not.toContain("mia@example.com");
  });

  it("names the #expert-talks post of a therapist request, which holds the name and address", async () => {
    const posts = async () =>
      (await deleteDataSubject("mia@example.com")).warnings.filter((w) =>
        w.startsWith("#expert-talks")
      );
    expect(await posts()).toEqual([]);
    asked = [R2];
    expect(await posts()).toEqual([
      "#expert-talks: delete the therapist request of Libido Blueprint survey 66666666 by hand",
    ]);
    // Read before the requests go: they are what tells a survey that asked.
    const paths = calls().map((c) => `${c.method} ${c.path}`);
    expect(paths.findLastIndex((p) => p.includes("&kind=eq.therapist"))).toBeLessThan(
      paths.findLastIndex((p) => p.startsWith("DELETE /rest/v1/libido_blueprint_request"))
    );
    asked = null;
    expect(await posts()).toEqual([
      "#expert-talks: couldn't check for a post; search the channel for Libido Blueprint survey 11111111, 66666666",
    ]);
  });

  it("erases nothing, and says so, when the details can't be read", async () => {
    contactsOk = false;
    const result = await deleteDataSubject("mia@example.com");
    expect(result.ok).toBe(false);
    expect(
      calls().some((c) => c.method !== "GET" && c.path.startsWith("/rest/v1/libido_blueprint_"))
    ).toBe(false);
  });
});
