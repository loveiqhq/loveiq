import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * /survey reads Survey 2.0's switch on the server (survey2ForVisit) and hands the answer to the
 * page, which shows the new guide and gives a fresh run the 2.0 screens from the same boolean.
 */
const { mockHeaders, mockSurvey2, mockDetails, mockRewards, mockGatePrice, mockGuideForAll } =
  vi.hoisted(() => ({
    mockHeaders: vi.fn(),
    mockSurvey2: vi.fn(),
    mockDetails: vi.fn(),
    mockRewards: vi.fn(),
    mockGatePrice: vi.fn(),
    mockGuideForAll: vi.fn(),
  }));
vi.mock("next/headers", () => ({ headers: () => mockHeaders() }));
vi.mock("@shared/observability/recordVisit", () => ({ recordSurveyPageView: vi.fn() }));
vi.mock("@features/survey/ui/SurveyPage", () => ({ default: () => null }));
vi.mock("@features/pay-to-start/server/entitlement", () => ({ findEntitlementByToken: vi.fn() }));
vi.mock("@features/survey/server/sheetSwitches", () => ({
  surveySheetsForVisit: async () => [],
  gatePriceTestForVisit: (price: unknown) => mockGatePrice(price),
}));
vi.mock("@features/survey/server/survey2Switch", () => ({
  survey2ForVisit: (order: unknown) => mockSurvey2(order),
  detailsQuestionsForVisit: (details: unknown) => mockDetails(details),
  microRewardsForVisit: (rewards: unknown) => mockRewards(rewards),
}));
vi.mock("@features/survey/server/guideSwitch", () => ({
  guideForAllVisit: (guide: unknown) => mockGuideForAll(guide),
}));

import Page from "@/app/survey/page";

type PageElement = {
  props: {
    survey2: unknown;
    details: unknown;
    rewards: unknown;
    gatePrice: unknown;
    guideForAll: unknown;
  };
};

beforeEach(() => {
  vi.clearAllMocks();
  mockHeaders.mockResolvedValue(new Headers());
  mockGatePrice.mockResolvedValue(false);
  mockGuideForAll.mockResolvedValue(false);
  mockDetails.mockResolvedValue(null);
  mockRewards.mockResolvedValue(null);
});

describe("/survey and Survey 2.0's switch", () => {
  it("tells the page when the switch gives this visit Survey 2.0", async () => {
    mockSurvey2.mockResolvedValue(true);
    const element = (await Page({
      searchParams: Promise.resolve({ order: "survey2" }),
    })) as PageElement;
    expect(mockSurvey2).toHaveBeenCalledWith("survey2");
    expect(element.props.survey2).toBe(true);
  });

  it("gives today's survey when it doesn't", async () => {
    mockSurvey2.mockResolvedValue(false);
    const element = (await Page()) as PageElement;
    expect(element.props.survey2).toBe(false);
  });
});

// The EUR 1.99 page's price test reads its own switch beside it (gatePriceTestForVisit), so the
// engine keeps the halfway sheet and the report map from the half that chooses its price.
describe("/survey and the price test's switch", () => {
  it("hands the page the price test's answer, next to Survey 2.0's", async () => {
    mockSurvey2.mockResolvedValue(false);
    mockGatePrice.mockResolvedValue(true);
    const element = (await Page({
      searchParams: Promise.resolve({ price: "1" }),
    })) as PageElement;
    expect(mockGatePrice).toHaveBeenCalledWith("1");
    expect(element.props.gatePrice).toBe(true);
    expect(element.props.survey2).toBe(false);
  });
});

// The short guide for every run reads its own switch beside Survey 2.0's (guideForAllVisit): the
// page shows the guide from it and keeps each run's own consent and questions from `survey2`.
describe("/survey and the short guide's switch", () => {
  it("tells the page when every run gets the short guide", async () => {
    mockSurvey2.mockResolvedValue(false);
    mockGuideForAll.mockResolvedValue(true);
    const element = (await Page({
      searchParams: Promise.resolve({ guide: "all" }),
    })) as PageElement;
    expect(mockGuideForAll).toHaveBeenCalledWith("all");
    expect(element.props.guideForAll).toBe(true);
    expect(element.props.survey2).toBe(false);
  });

  it("leaves the guide to Survey 2.0's runs when it doesn't", async () => {
    mockSurvey2.mockResolvedValue(true);
    const element = (await Page()) as PageElement;
    expect(mockGuideForAll).toHaveBeenCalledWith(undefined);
    expect(element.props.guideForAll).toBe(false);
    expect(element.props.survey2).toBe(true);
  });
});

// The test of Survey 2.0's last questions reads its own switch beside Survey 2.0's
// (detailsQuestionsForVisit): "test" while it is on, a preview's version off production.
describe("/survey and the switch of Survey 2.0's last questions", () => {
  it("hands the page its answer", async () => {
    mockSurvey2.mockResolvedValue(true);
    mockDetails.mockResolvedValue("b");
    const element = (await Page({
      searchParams: Promise.resolve({ order: "survey2", details: "b" }),
    })) as PageElement;
    expect(mockDetails).toHaveBeenCalledWith("b");
    expect(element.props.details).toBe("b");
  });

  it("hands the page no version while it is off", async () => {
    mockSurvey2.mockResolvedValue(true);
    const element = (await Page()) as PageElement;
    expect(element.props.details).toBeNull();
  });
});

// The micro-rewards test reads its own switch beside the others (microRewardsForVisit): "test"
// while it is on, a preview's half off production.
describe("/survey and the micro-rewards switch", () => {
  it("hands the page its answer", async () => {
    mockSurvey2.mockResolvedValue(true);
    mockRewards.mockResolvedValue("on");
    const element = (await Page({
      searchParams: Promise.resolve({ order: "survey2", rewards: "on" }),
    })) as PageElement;
    expect(mockRewards).toHaveBeenCalledWith("on");
    expect(element.props.rewards).toBe("on");
  });

  it("hands the page no half while it is off", async () => {
    mockSurvey2.mockResolvedValue(true);
    const element = (await Page()) as PageElement;
    expect(mockRewards).toHaveBeenCalledWith(undefined);
    expect(element.props.rewards).toBeNull();
  });
});
