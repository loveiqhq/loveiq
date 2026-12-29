import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@shared/http/csrf", () => ({ verifyCsrfToken: vi.fn().mockResolvedValue(true) }));
vi.mock("@shared/http/ratelimit", () => ({
  checkRateLimit: vi.fn(),
  getClientIp: vi.fn().mockReturnValue("127.0.0.1"),
}));
vi.mock("@shared/observability/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("@features/mira/server/session", () => ({ getMiraAccount: vi.fn() }));
vi.mock("@features/mira/server/anon", () => ({
  anonId: vi.fn().mockResolvedValue("anon_test_123456789"),
}));
vi.mock("@features/mira/server/store", () => ({ logMiraEvent: vi.fn(), rateMessage: vi.fn() }));
vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({ get: () => undefined, set: vi.fn() })),
}));
vi.mock("@features/mira/server/minor", async (real) => ({
  ...(await real<typeof import("@features/mira/server/minor")>()),
  isMinor: vi.fn(),
}));

import { POST } from "@/app/api/mira/event/route";
import { GUIDE_EVENTS, type GuideEvent } from "@features/guides/events";
import { guideEventProps } from "@features/guides/server/events";
import { isMinor } from "@features/mira/server/minor";
import { getMiraAccount } from "@features/mira/server/session";
import { logMiraEvent } from "@features/mira/server/store";
import { checkRateLimit } from "@shared/http/ratelimit";

/**
 * The body confidence guide's events (/mira/guide, Mark's board MVP v2): what the page may send
 * to POST /api/mira/event, and what reaches mira_event. Ids and numbers only: a message typed to
 * Mira, a city or an email never leaves the page.
 */

const LEA = { id: "6f2c4a1e-1111-4222-8333-944455556666", email: "lea@example.com" };
const post = (body: unknown) =>
  POST(
    new Request("http://localhost/api/mira/event", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    })
  );

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getMiraAccount).mockResolvedValue(LEA);
  vi.mocked(isMinor).mockResolvedValue(false);
  vi.mocked(checkRateLimit).mockResolvedValue({ allowed: true, remaining: 9, resetAt: new Date() });
});

describe("guideEventProps", () => {
  it("turns each event's detail into ids and numbers", () => {
    expect(guideEventProps("practice_opened", "3")).toEqual({ practice: 3 });
    expect(guideEventProps("practice_step_ticked", "7-4")).toEqual({ practice: 7, step: 4 });
    expect(guideEventProps("practice_rated", "2-up")).toEqual({ practice: 2, rating: 1 });
    expect(guideEventProps("practice_rated", "2-down")).toEqual({ practice: 2, rating: -1 });
    expect(guideEventProps("practice_research_opened", "1")).toEqual({ practice: 1 });
    expect(guideEventProps("theory_part_opened", "4")).toEqual({ part: 4 });
    // Mira's card: a suggestion by its place among the board's six, or one of hers by its kind.
    expect(guideEventProps("mira_chip", "1")).toEqual({ chip: 1 });
    expect(guideEventProps("mira_chip", "6")).toEqual({ chip: 6 });
    expect(guideEventProps("mira_chip", "followup")).toEqual({ chip: "followup" });
    expect(guideEventProps("mira_chip", "intake")).toEqual({ chip: "intake" });
    // A typed message is counted bare: anything about it would say what the words were about.
    expect(guideEventProps("mira_message")).toEqual({});
    expect(guideEventProps("resource_tab", "research")).toEqual({ tab: "research" });
    expect(guideEventProps("resource_click", "top3-1")).toEqual({ list: "top3", item: 1 });
    expect(guideEventProps("resource_click", "books-10")).toEqual({ list: "books", item: 10 });
    expect(guideEventProps("resource_click", "people-8")).toEqual({ list: "people", item: 8 });
    expect(guideEventProps("rated", "5")).toEqual({ stars: 5 });
    expect(guideEventProps("shared", "whatsapp")).toEqual({ via: "whatsapp" });
    expect(guideEventProps("shared", "copy")).toEqual({ via: "copy" });
    // The way in and the way to paying (11 Dec 2026).
    expect(guideEventProps("landing_view")).toEqual({});
    expect(guideEventProps("opened")).toEqual({});
    expect(guideEventProps("unlock_view", "none")).toEqual({ notice: "none" });
    expect(guideEventProps("unlock_view", "cancelled")).toEqual({ notice: "cancelled" });
    expect(guideEventProps("buy_click", "landing-link")).toEqual({ place: "landing-link" });
    expect(guideEventProps("buy_click", "unlock-sticky")).toEqual({ place: "unlock-sticky" });
    expect(guideEventProps("buy_click", "libido-report")).toEqual({ place: "libido-report" });
    expect(guideEventProps("checkout_failed", "timeout")).toEqual({ reason: "timeout" });
    expect(guideEventProps("checkout_status", "paid")).toEqual({ state: "paid" });
  });

  it("keeps the board's lead-survey events, tagged with its variant", () => {
    const v = { variant: "v2-lead" };
    expect(guideEventProps("specialist_section_view")).toEqual(v);
    expect(guideEventProps("match_start", "ready=asap")).toEqual({
      question: "ready",
      value: "asap",
      ...v,
    });
    expect(guideEventProps("match_step", "budget=80-150")).toEqual({
      question: "budget",
      value: "80-150",
      ...v,
    });
    expect(guideEventProps("match_step", "city")).toEqual({ question: "city", ...v });
    expect(guideEventProps("match_step", "email")).toEqual({ question: "email", ...v });
    expect(guideEventProps("match_step", "consent")).toEqual({ question: "consent", ...v });
    expect(guideEventProps("match_step", "city-continue")).toEqual({
      question: "city",
      step: "continue",
      ...v,
    });
    expect(guideEventProps("match_step", "back")).toEqual({ step: "back", ...v });
    expect(guideEventProps("match_step", "restart")).toEqual({ step: "restart", ...v });
    expect(guideEventProps("match_submit")).toEqual(v);
  });

  it("refuses anything else: numbers out of range, unknown ids, words, a detail where none belongs", () => {
    const refused: Array<[GuideEvent, string | undefined]> = [
      ["practice_opened", "8"],
      ["practice_opened", "0"],
      ["practice_opened", undefined],
      ["practice_step_ticked", "3"],
      ["practice_step_ticked", "3-0"],
      ["practice_step_ticked", "3-6"],
      ["practice_rated", "3-meh"],
      ["theory_part_opened", "5"],
      ["mira_chip", "hello"],
      ["mira_chip", "0"],
      ["mira_chip", "7"],
      ["mira_chip", "dare2"],
      ["mira_message", "I feel watched"],
      ["mira_message", "fallback"],
      ["mira_message", "safety"],
      ["resource_tab", "web"],
      ["resource_click", "books-0"],
      ["resource_click", "books-11"],
      ["resource_click", "top3-4"],
      ["rated", "6"],
      ["shared", "sms"],
      ["specialist_section_view", "x"],
      ["match_start", "ready=tomorrow"],
      ["match_step", "Berlin"],
      ["match_step", "email=lea@example.com"],
      ["match_submit", "lea@example.com"],
      ["landing_view", "x"],
      ["opened", "1"],
      ["unlock_view", undefined],
      ["unlock_view", "maybe"],
      ["buy_click", "hero"],
      ["checkout_failed", "Card declined"],
      ["checkout_status", "lea@example.com"],
    ];
    for (const [name, detail] of refused)
      expect(guideEventProps(name, detail), `${name} ${detail}`).toBeNull();
  });
});

describe("the novelty and play guide's events", () => {
  const props = (name: GuideEvent, detail?: string) =>
    guideEventProps(name, detail, "novelty_play");

  it("say which guide they're about, and are checked against its own lists", () => {
    const g = { guide: "novelty_play" };
    expect(props("opened")).toEqual(g);
    expect(props("practice_opened", "6")).toEqual({ practice: 6, ...g });
    expect(props("practice_step_ticked", "6-5")).toEqual({ practice: 6, step: 5, ...g });
    expect(props("theory_part_opened", "5")).toEqual({ part: 5, ...g });
    expect(props("resource_click", "books-9")).toEqual({ list: "books", item: 9, ...g });
    expect(props("match_step", "help=routine")).toEqual({
      question: "help",
      value: "routine",
      variant: "v2-lead",
      ...g,
    });
    // Quick win 2: the part of the routine and the idea on show.
    expect(props("quick_win", "4-2")).toEqual({ part: 4, idea: 2, ...g });
  });

  it("refuse what only the first guide has, and the first guide what only this one has", () => {
    const refused: Array<[GuideEvent, string | undefined]> = [
      ["practice_opened", "7"],
      ["theory_part_opened", "6"],
      ["resource_click", "books-10"],
      ["match_step", "help=body"],
      ["mira_chip", "1"],
      ["mira_message", undefined],
      ["quick_win", "6-1"],
      ["quick_win", "1-4"],
      ["quick_win", "When"],
    ];
    for (const [name, detail] of refused) expect(props(name, detail), `${name}`).toBeNull();
    expect(guideEventProps("quick_win", "1-1")).toBeNull();
  });
});

describe("POST /api/mira/event { type: 'guide' }", () => {
  it("logs the event as guide_<name> with its props, for the account or the browser", async () => {
    const res = await post({ type: "guide", name: "practice_step_ticked", detail: "2-3" });
    expect(res.status).toBe(200);
    expect(logMiraEvent).toHaveBeenCalledWith(
      "guide_practice_step_ticked",
      { userId: LEA.id },
      { practice: 2, step: 3 }
    );

    vi.mocked(getMiraAccount).mockResolvedValue(null);
    await post({ type: "guide", name: "match_submit" });
    expect(logMiraEvent).toHaveBeenLastCalledWith(
      "guide_match_submit",
      { anonId: "anon_test_123456789" },
      { variant: "v2-lead" }
    );

    await post({ type: "guide", name: "mira_message" });
    expect(logMiraEvent).toHaveBeenLastCalledWith(
      "guide_mira_message",
      { anonId: "anon_test_123456789" },
      {}
    );
  });

  it("refuses words and unknown events, and logs nothing", async () => {
    expect(
      (await post({ type: "guide", name: "mira_message", detail: "I hate my body" })).status
    ).toBe(400);
    expect((await post({ type: "guide", name: "unlocked" })).status).toBe(400);
    expect((await post({ type: "guide", name: "match_step", detail: "x".repeat(40) })).status).toBe(
      400
    );
    expect(logMiraEvent).not.toHaveBeenCalled();
  });

  it("stores the guide the page names, and refuses one we don't sell", async () => {
    const event = { type: "guide", name: "practice_opened", detail: "2" };
    expect((await post({ ...event, guide: "novelty_play" })).status).toBe(200);
    expect(logMiraEvent).toHaveBeenLastCalledWith(
      "guide_practice_opened",
      { userId: LEA.id },
      { practice: 2, guide: "novelty_play" }
    );
    expect((await post({ ...event, guide: "erotic_tennis" })).status).toBe(400);
    expect(logMiraEvent).toHaveBeenCalledTimes(1);
  });

  it("logs nothing for someone Mira stopped as under 18", async () => {
    vi.mocked(isMinor).mockResolvedValue(true);
    expect((await post({ type: "guide", name: "practice_opened", detail: "1" })).status).toBe(403);
    expect(logMiraEvent).not.toHaveBeenCalled();
  });

  it("names every event the guide sends", () => {
    expect(GUIDE_EVENTS).toHaveLength(new Set(GUIDE_EVENTS).size);
    for (const name of GUIDE_EVENTS) expect(name).toMatch(/^[a-z0-9_]+$/);
  });
});
