import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@shared/observability/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

const mockRecordCronRun = vi.fn();
vi.mock("@shared/observability/slack-alert-dedup", () => ({
  verifyCronAuth: (req: Request) => req.headers.get("authorization") === "Bearer s",
  recordCronRun: (...a: unknown[]) => mockRecordCronRun(...a),
}));

const mockProdHost = vi.fn(() => true);
vi.mock("@shared/http/is-prod-cron-host", () => ({ isProdCronHost: () => mockProdHost() }));

const mockRuns = vi.fn();
vi.mock("@features/admin/server/dropoff-report", async (orig) => ({
  ...(await orig<typeof import("@features/admin/server/dropoff-report")>()),
  fetchDropoffRuns: (...a: unknown[]) => mockRuns(...a),
}));

const mockReadRows = vi.fn();
const mockApply = vi.fn();
vi.mock("@features/admin/server/dropoff-notion", async (orig) => ({
  ...(await orig<typeof import("@features/admin/server/dropoff-notion")>()),
  readDropoffRows: (...a: unknown[]) => mockReadRows(...a),
  applySync: (...a: unknown[]) => mockApply(...a),
}));

const mockPng = vi.fn();
vi.mock("@features/brain/server/chart", () => ({ chartPng: (...a: unknown[]) => mockPng(...a) }));

const mockUpload = vi.fn();
const mockImage = vi.fn();
const mockCallout = vi.fn();
const mockDeadline = vi.fn();
vi.mock("@features/brain/server/act/notion", () => ({
  uploadNotionPng: (...a: unknown[]) => mockUpload(...a),
  upsertMarkedImage: (...a: unknown[]) => mockImage(...a),
  upsertMarkedCallout: (...a: unknown[]) => mockCallout(...a),
  withNotionDeadline: (deadline: number, work: () => Promise<unknown>) => {
    mockDeadline(deadline);
    return work();
  },
}));

import { CHART_MARKER, GET } from "@/app/api/cron/kpi-dropoff/route";
import { DROPOFF_DATA_DATABASE_ID, type SyncPlan } from "@features/admin/server/dropoff-notion";
import {
  addDays,
  askedQuestions,
  DROPOFF_KPI_PAGE_ID,
  SURVEY_2_WEEK,
  type DropoffWeeklyPayload,
} from "@features/admin/server/dropoff-weekly";
import { SURVEY_2_ARM } from "@shared/experiments/questionOrderArm";
import { verifyImagePayload } from "@shared/url/signed-image-url";

const call = (auth = "Bearer s") =>
  GET(new Request("https://loveiq.org/api/cron/kpi-dropoff", { headers: { authorization: auth } }));

const someone = {
  sessionId: "00000000-0000-4000-8000-000000000001",
  startedAt: Date.parse("2026-09-22T10:00:00Z"),
  reached: ["00001", "00000"],
  leftAt: "00000",
  source: "google_ads" as const,
  device: null,
};

/** Begun after Survey 2.0's switch-on, in its order: nobody was asked it before. */
const inSurvey2 = {
  ...someone,
  startedAt: Date.parse("2026-11-28T18:00:00Z"),
  reached: ["10003", "11003"],
  leftAt: "11003",
};

describe("GET /api/cron/kpi-dropoff", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-12T08:30:00Z")); // a Monday: three complete weeks
    process.env.NEXT_PUBLIC_SITE_URL = "https://www.loveiq.org";
    process.env.STRATEGY_DIGEST_SIGNING_SECRET = "a-test-secret-of-some-length";
    process.env.NOTION_KPI_TOKEN = "ntn_kpi_test";
    mockRecordCronRun.mockReset();
    mockDeadline.mockReset();
    mockProdHost.mockReturnValue(true);
    mockRuns.mockReset().mockResolvedValue(Array.from({ length: 30 }, () => someone));
    mockPng.mockReset().mockResolvedValue(Buffer.from("PNGDATA").toString("base64"));
    mockUpload.mockReset().mockResolvedValue("upload-1");
    mockImage.mockReset().mockResolvedValue("updated");
    mockCallout.mockReset().mockResolvedValue("updated");
    mockReadRows.mockReset().mockResolvedValue([]);
    mockApply.mockReset().mockImplementation(async (_db: string, plan: SyncPlan) => ({
      created: plan.create.length,
      updated: plan.update.length,
      archived: plan.archive.length,
      pending: 0,
      failed: 0,
      firstError: null,
    }));
  });

  it("refuses without the cron bearer, and does nothing off production", async () => {
    expect((await call("Bearer nope")).status).toBe(401);
    mockProdHost.mockReturnValue(false);
    expect(await (await call()).json()).toMatchObject({ skipped: true });
    expect(mockRuns).not.toHaveBeenCalled();
    expect(mockCallout).not.toHaveBeenCalled();
    expect(mockApply).not.toHaveBeenCalled();
  });

  it("reads every complete week and the tests since launch, then writes all three parts", async () => {
    const res = await call();
    expect(res.status).toBe(200);
    // Three weeks plus the tests' window from the first launch to today (Berlin).
    expect(mockRuns).toHaveBeenCalledTimes(4);
    const windows = mockRuns.mock.calls.map(([s, u]) => [
      (s as Date).toISOString(),
      (u as Date).toISOString(),
    ]);
    expect(windows).toContainEqual(["2026-10-06T18:18:00.000Z", "2026-10-11T22:00:00.000Z"]);
    expect(windows).toContainEqual(["2026-09-20T22:00:00.000Z", "2026-09-27T22:00:00.000Z"]);

    const [pageId, callout] = mockCallout.mock.calls[0] as [
      string,
      { marker: string; lines: Array<Array<{ text: string }>> },
    ];
    expect(pageId).toBe(DROPOFF_KPI_PAGE_ID);
    expect(callout.marker).toBe(CHART_MARKER);
    expect(
      callout.lines
        .flat()
        .map((s) => s.text)
        .join("")
    ).toContain(CHART_MARKER);

    const chartUrl = new URL(String(mockPng.mock.calls[0]![0]));
    // This server, never the site's address: CloudFront refuses one over 8,192 characters.
    expect(chartUrl.origin + chartUrl.pathname).toBe(
      "http://127.0.0.1:3000/api/admin/digest-image/dropout-weekly"
    );
    expect(mockUpload.mock.calls[0]![1]).toBe("dropoff-per-question-2026-10-12.png");
    const image = mockImage.mock.calls[0]![1] as {
      marker: string;
      caption: string;
      fileUploadId: string;
    };
    expect(image).toMatchObject({ marker: CHART_MARKER, fileUploadId: "upload-1" });
    expect(image.caption).toContain(CHART_MARKER); // or tomorrow's run cannot find it again

    expect(mockReadRows).toHaveBeenCalledWith(DROPOFF_DATA_DATABASE_ID, "2026-09-21", {
      token: "ntn_kpi_test",
      isOutOfTime: expect.any(Function),
    });
    const [db, plan, , token] = mockApply.mock.calls[0] as [string, SyncPlan, unknown, string];
    expect(db).toBe(DROPOFF_DATA_DATABASE_ID);
    // Every Notion write goes through the KPI connection, never the brain's.
    expect(token).toBe("ntn_kpi_test");
    expect((mockCallout.mock.calls[0]![1] as { token: string }).token).toBe("ntn_kpi_test");
    expect(mockUpload.mock.calls[0]![2]).toBe("ntn_kpi_test");
    expect((mockImage.mock.calls[0]![1] as { token: string }).token).toBe("ntn_kpi_test");
    expect(plan.create.length).toBeGreaterThan(0);
    expect(plan.create.every((r) => r.week >= "2026-09-21")).toBe(true);

    const [name, , status, detail] = mockRecordCronRun.mock.calls[0] as [
      string,
      number,
      string,
      string,
    ];
    expect([name, status]).toEqual(["kpi-dropoff", "success"]);
    // All three parts write under one Notion deadline, 270 s after the start.
    expect(mockDeadline.mock.calls).toEqual(
      Array(3).fill([Date.parse("2026-10-12T08:30:00Z") + 270_000])
    );
    expect(detail).toMatch(
      /^summary=updated picture=updated weeks=3 rows=\d+ created=\d+ updated=0 archived=0$/
    );
  });

  it("keeps Survey 2.0's runs out of the classic rows, and says so", async () => {
    mockRuns.mockResolvedValue([
      ...Array.from({ length: 30 }, () => someone),
      ...Array.from({ length: 10 }, () => inSurvey2),
    ]);
    expect((await call()).status).toBe(200);
    const [, plan] = mockApply.mock.calls[0] as [string, SyncPlan];
    // 10003 is the classic order's 8th question too: 2.0's runs would have filled its row.
    expect(plan.create.some((r) => r.qId === "10003" || r.qId === "11003")).toBe(false);
    const name = plan.create.find((r) => r.qId === "00001" && r.segment === "All traffic");
    expect(name?.reached).toBe(30);
    const callout = mockCallout.mock.calls[0]![1] as { lines: Array<Array<{ text: string }>> };
    expect(
      callout.lines
        .flat()
        .map((s) => s.text)
        .join("")
    ).toContain("Survey 2.0 is left out of this page: 30 people in these weeks.");
  });

  it("counts Survey 2.0 from the week it became everyone's survey, the classic survey before", async () => {
    vi.setSystemTime(new Date(`${addDays(SURVEY_2_WEEK, 8)}T08:30:00Z`)); // the Tuesday after
    mockRuns.mockResolvedValue([
      ...Array.from({ length: 30 }, () => someone),
      ...Array.from({ length: 10 }, () => inSurvey2),
    ]);
    expect((await call()).status).toBe(200);
    const [, plan] = mockApply.mock.calls[0] as [string, SyncPlan];
    const row = (week: string, qId: string) =>
      plan.create.find((r) => r.week === week && r.qId === qId && r.segment === "All traffic");
    const before = addDays(SURVEY_2_WEEK, -7);
    expect(row(before, "00001")?.reached).toBe(30);
    expect(row(before, "10003")).toBeUndefined();
    expect(row(SURVEY_2_WEEK, "10003")).toMatchObject({ n: 1, reached: 10 });
    expect(row(SURVEY_2_WEEK, "00001")).toBeUndefined();

    // The picture: Survey 2.0's questions, in its own order and words.
    const chartUrl = new URL(String(mockPng.mock.calls[0]![0]));
    const payload = await verifyImagePayload<DropoffWeeklyPayload>(
      chartUrl.searchParams.get("d")!,
      chartUrl.searchParams.get("s")!
    );
    expect(payload?.rows.map((r) => r.q)).toEqual(
      askedQuestions(46, SURVEY_2_ARM).map((q) => q.name)
    );

    // Shown: seven weeks of the classic survey, then Survey 2.0's own week and its week in
    // progress. The mock gives every week the same 40, so each leaves out the other version's:
    // 7 x 10 of Survey 2.0's and 2 x 30 of the classic survey's.
    const text = (mockCallout.mock.calls[0]![1] as { lines: Array<Array<{ text: string }>> }).lines
      .flat()
      .map((s) => s.text)
      .join("");
    expect(text).toContain(`Survey 2.0 from the week of `);
    expect(text).toContain(
      "Left out of the table: 130 people who had the other version in their week."
    );
    expect(text).not.toContain("Survey 2.0 is left out of this page");
  });

  it("writes nothing without its own Notion connection", async () => {
    delete process.env.NOTION_KPI_TOKEN;
    expect((await call()).status).toBe(500);
    expect(mockRuns).not.toHaveBeenCalled();
    expect(mockCallout).not.toHaveBeenCalled();
    expect(mockApply).not.toHaveBeenCalled();
    expect(mockRecordCronRun.mock.calls[0]![3]).toBe("NOTION_KPI_TOKEN is unset");
  });

  it("reads four weeks before the eight it shows, and writes only the eight", async () => {
    vi.setSystemTime(new Date("2026-12-21T08:30:00Z")); // a Monday: thirteen complete weeks
    // Survey 2.0's runs too: the week it became everyone's survey (14 Dec) counts only them.
    mockRuns.mockResolvedValue([
      ...Array.from({ length: 30 }, () => someone),
      ...Array.from({ length: 10 }, () => inSurvey2),
    ]);
    expect((await call()).status).toBe(200);
    // Twelve complete weeks and the tests' window; 21 Sep is too old even for the usual.
    expect(mockRuns).toHaveBeenCalledTimes(13);
    const [, plan] = mockApply.mock.calls[0] as [string, SyncPlan];
    const weeks = [...new Set(plan.create.map((r) => r.week))].sort();
    expect(weeks).toHaveLength(8);
    expect(weeks[0]).toBe("2026-10-26");
    expect(mockReadRows.mock.calls[0]![1]).toBe("2026-10-26");
    // The oldest week shown has its four weeks before it for the usual level.
    expect(
      plan.create.find((r) => r.week === "2026-10-26" && r.qId === "00000")?.usual
    ).not.toBeNull();
  });

  it("writes nothing when any week cannot be read", async () => {
    mockRuns.mockRejectedValueOnce(new Error("get_survey_dropoff_runs 500"));
    expect((await call()).status).toBe(500);
    expect(mockCallout).not.toHaveBeenCalled();
    expect(mockUpload).not.toHaveBeenCalled();
    expect(mockApply).not.toHaveBeenCalled();
    expect(mockRecordCronRun).toHaveBeenCalledWith(
      "kpi-dropoff",
      expect.any(Number),
      "error",
      "get_survey_dropoff_runs 500"
    );
  });

  it("keeps writing the other parts when one fails, and records the run as an error", async () => {
    mockPng.mockResolvedValue(null);
    expect((await call()).status).toBe(500);
    expect(mockUpload).not.toHaveBeenCalled();
    expect(mockCallout).toHaveBeenCalled();
    expect(mockApply).toHaveBeenCalled();
    const [, , status, detail] = mockRecordCronRun.mock.calls[0] as [
      string,
      number,
      string,
      string,
    ];
    expect(status).toBe("error");
    expect(detail).toContain("picture=failed");
    expect(detail).toContain("picture: the chart did not render");
  });

  it("leaves yesterday's picture when the summary used up the time", async () => {
    mockCallout.mockImplementation(async () => {
      vi.setSystemTime(Date.now() + 171_000);
      return "updated";
    });
    expect((await call()).status).toBe(500);
    expect(mockPng).not.toHaveBeenCalled();
    expect(mockUpload).not.toHaveBeenCalled();
    expect(mockRecordCronRun.mock.calls[0]![3]).toContain(
      "picture: out of time, left for tomorrow"
    );
  });

  it("records rows left for tomorrow or failed writes as an error", async () => {
    mockApply.mockResolvedValueOnce({
      created: 10,
      updated: 0,
      archived: 0,
      pending: 5,
      failed: 0,
      firstError: null,
    });
    expect((await call()).status).toBe(500);
    expect(mockRecordCronRun.mock.calls[0]![3]).toContain("rows: 5 writes left for tomorrow");
    mockRecordCronRun.mockReset();
    mockApply.mockResolvedValueOnce({
      created: 0,
      updated: 0,
      archived: 0,
      pending: 0,
      failed: 2,
      firstError: "validation_error",
    });
    expect((await call()).status).toBe(500);
    expect(mockRecordCronRun.mock.calls[0]![3]).toContain(
      "rows: 2 writes failed: validation_error"
    );
  });
});
