import { beforeEach, describe, expect, it, vi } from "vitest";

const flags = vi.hoisted(() => ({ on: new Set<string>(), fail: false }));
vi.mock("@shared/flags/system-flags", () => ({
  isFeatureEnabled: async (key: string, fallback: boolean) => {
    if (flags.fail) throw new Error("supabase down");
    return flags.on.has(key) ? true : fallback;
  },
}));

import { assignGatePickerArm } from "@shared/experiments/gatePriceArm";
import { gatePickerArmFor, gateRevealArmFor } from "@features/report/server/gateRevealSwitch";

const session = (i: number) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`;

beforeEach(() => {
  flags.on = new Set();
  flags.fail = false;
});

/**
 * Marcus, 7 Dec 2026: the EUR 1.99 page retires and the price test restarts inside Choose your
 * price. While report_gate_choose_price is on, every reader gets a picker, by the same halves.
 */
describe("gatePickerArmFor", () => {
  it("gives every session its picker while Choose your price is on: nobody meets the EUR 1.99 page", async () => {
    flags.on = new Set(["report_gate_choose_price"]);
    const seen = new Set<string>();
    for (let i = 0; i < 200; i += 1) {
      const arm = await gatePickerArmFor(session(i));
      expect(arm).toBe(assignGatePickerArm(session(i)));
      seen.add(String(arm));
    }
    expect([...seen].sort()).toEqual(["choose_199", "choose_399"]);
  });

  it("is null while the switch is off, so the EUR 1.99 page comes back for everyone", async () => {
    await expect(gatePickerArmFor(session(1))).resolves.toBeNull();
  });

  it("is null when the flags cannot be read", async () => {
    flags.fail = true;
    await expect(gatePickerArmFor(session(1))).resolves.toBeNull();
  });
});

describe("gateRevealArmFor", () => {
  it("stays retired while Choose your price is on, whatever the reveal's own switch says", async () => {
    flags.on = new Set(["report_gate_archetype_reveal", "report_gate_choose_price"]);
    await expect(gateRevealArmFor(session(1))).resolves.toBeNull();
  });
});
