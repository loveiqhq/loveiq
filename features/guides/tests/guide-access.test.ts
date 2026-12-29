import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@shared/flags/system-flags", () => ({ isFeatureEnabled: vi.fn() }));
vi.mock("@shared/env/is-non-prod-deploy", () => ({ isNonProdDeploy: vi.fn() }));
vi.mock("@shared/observability/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("@features/guide-purchase/server/purchase", () => ({ hasPaidGuide: vi.fn() }));

import { hasPaidGuide } from "@features/guide-purchase/server/purchase";
import { guideAccess, showSpecialists } from "@features/guides/server/access";
import { isNonProdDeploy } from "@shared/env/is-non-prod-deploy";
import { isFeatureEnabled } from "@shared/flags/system-flags";

/** Who reads the whole body confidence guide, and where its specialist lead form shows. */

const TOKEN = `gde_${"a".repeat(32)}`;

const flags = (on: Record<string, boolean>) =>
  vi.mocked(isFeatureEnabled).mockImplementation(async (key, fallback) => on[key] ?? fallback);

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(isNonProdDeploy).mockReturnValue(false);
  vi.mocked(hasPaidGuide).mockResolvedValue(false);
});

describe("guideAccess", () => {
  it("opens the whole guide in production while guide_paywall is off, its default with no row", async () => {
    flags({});
    expect(await guideAccess({ guide: "body_confidence", token: null, preview: false })).toBe(
      "full"
    );
    expect(isFeatureEnabled).toHaveBeenCalledWith("guide_paywall", false);
    expect(hasPaidGuide).not.toHaveBeenCalled();
  });

  it("sells it on local, preview and staging builds, and in production once guide_paywall is on", async () => {
    vi.mocked(isNonProdDeploy).mockReturnValue(true);
    flags({});
    expect(await guideAccess({ guide: "body_confidence", token: null, preview: false })).toBe(
      "locked"
    );
    vi.mocked(isNonProdDeploy).mockReturnValue(false);
    flags({ guide_paywall: true });
    expect(await guideAccess({ guide: "body_confidence", token: null, preview: false })).toBe(
      "locked"
    );
  });

  it("opens it for a paid purchase, and not for one that isn't paid", async () => {
    flags({ guide_paywall: true });
    vi.mocked(hasPaidGuide).mockResolvedValue(true);
    expect(await guideAccess({ guide: "body_confidence", token: TOKEN, preview: false })).toBe(
      "full"
    );
    expect(hasPaidGuide).toHaveBeenCalledWith(TOKEN, "body_confidence");
    vi.mocked(hasPaidGuide).mockResolvedValue(false);
    expect(await guideAccess({ guide: "body_confidence", token: TOKEN, preview: false })).toBe(
      "locked"
    );
  });

  it("asks whether this guide was bought, not just any", async () => {
    flags({ guide_paywall: true });
    vi.mocked(hasPaidGuide).mockImplementation(async (_token, guide) => guide === "novelty_play");
    expect(await guideAccess({ guide: "novelty_play", token: TOKEN, preview: false })).toBe("full");
    expect(await guideAccess({ guide: "body_confidence", token: TOKEN, preview: false })).toBe(
      "locked"
    );
  });

  it("never looks up a cookie that isn't a purchase token, so a forged one opens nothing", async () => {
    flags({ guide_paywall: true });
    vi.mocked(hasPaidGuide).mockRejectedValue(new Error("must not be asked"));
    for (const token of [
      "",
      "gde_short",
      `gde_${"a".repeat(31)}!`,
      `xyz_${"a".repeat(32)}`,
      `${TOKEN}' OR '1'='1`,
    ]) {
      expect(await guideAccess({ guide: "body_confidence", token, preview: false }), token).toBe(
        "locked"
      );
    }
    expect(hasPaidGuide).not.toHaveBeenCalled();
  });

  it("opens it when the lookup fails, as the switch fails open: an outage locks no buyer out", async () => {
    flags({ guide_paywall: true });
    vi.mocked(hasPaidGuide).mockRejectedValue(new Error("guide_purchase_lookup_failed"));
    expect(await guideAccess({ guide: "body_confidence", token: TOKEN, preview: false })).toBe(
      "full"
    );
  });

  it("shows the whole guide for review with ?preview=1, but never in production", async () => {
    vi.mocked(isNonProdDeploy).mockReturnValue(true);
    flags({});
    expect(await guideAccess({ guide: "body_confidence", token: null, preview: true })).toBe(
      "full"
    );
    vi.mocked(isNonProdDeploy).mockReturnValue(false);
    flags({ guide_paywall: true });
    expect(await guideAccess({ guide: "body_confidence", token: null, preview: true })).toBe(
      "locked"
    );
  });
});

describe("showSpecialists", () => {
  it("shows the lead form on local, preview and staging builds", async () => {
    vi.mocked(isNonProdDeploy).mockReturnValue(true);
    flags({});
    expect(await showSpecialists()).toBe(true);
  });

  it("hides it in production until guide_specialists is switched on", async () => {
    flags({});
    expect(await showSpecialists()).toBe(false);
    expect(isFeatureEnabled).toHaveBeenCalledWith("guide_specialists", false);
    flags({ guide_specialists: true });
    expect(await showSpecialists()).toBe(true);
  });
});
