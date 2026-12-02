import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@shared/flags/system-flags", () => ({ isFeatureEnabled: vi.fn() }));
vi.mock("@shared/env/is-non-prod-deploy", () => ({ isNonProdDeploy: vi.fn() }));

import { canReadGuide, showSpecialists } from "@features/guides/server/access";
import { isNonProdDeploy } from "@shared/env/is-non-prod-deploy";
import { isFeatureEnabled } from "@shared/flags/system-flags";

/** Who may read the body confidence guide, and where its specialist lead form shows. */

const flags = (on: Record<string, boolean>) =>
  vi.mocked(isFeatureEnabled).mockImplementation(async (key, fallback) => on[key] ?? fallback);

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(isNonProdDeploy).mockReturnValue(false);
});

describe("canReadGuide", () => {
  it("opens the guide to everyone while guide_paywall is off, its default with no row", async () => {
    flags({});
    expect(await canReadGuide()).toBe(true);
    expect(isFeatureEnabled).toHaveBeenCalledWith("guide_paywall", false);
  });

  it("closes it once guide_paywall is on (the checkout comes with the paywall piece)", async () => {
    flags({ guide_paywall: true });
    expect(await canReadGuide()).toBe(false);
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
