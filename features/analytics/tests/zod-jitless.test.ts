// @vitest-environment jsdom
/**
 * zod 4 probes `new Function` as it builds its first object schema, to compile a faster parse. The
 * site's CSP has no 'unsafe-eval', so Firefox logged the probe as a blocked eval on AP's Survey and
 * Coach studio (round 4, 13 Dec 2026). instrumentation-client.ts, the browser's first module, sets
 * zod jitless: no probe, no compiled parse, and the same answers from every schema.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("posthog-js", () => ({
  default: { init: vi.fn(), register: vi.fn(), unregister: vi.fn(), capture: vi.fn() },
}));

beforeEach(() => {
  vi.resetModules();
});

describe("zod in the browser", () => {
  it("is set jitless by the client's first module", async () => {
    await import("@/instrumentation-client");
    const { config } = await import("zod");
    expect(config().jitless).toBe(true);
  });

  it("accepts and rejects exactly what the compiled parse does", async () => {
    const { bundledCoachConfig } = await import("@features/mira/coach-config/defaults");
    // zod keeps its settings on globalThis: the schema below is built with the compiled parse.
    (await import("zod")).config({ jitless: false });
    const compiled = (await import("@features/mira/coach-config/schema")).CoachConfigSchema;
    vi.resetModules();
    (await import("zod")).config({ jitless: true });
    const plain = (await import("@features/mira/coach-config/schema")).CoachConfigSchema;

    const good = bundledCoachConfig() as unknown as Record<string, unknown>;
    const inputs: unknown[] = [good, null, {}, "settings", { ...good, unknown: 1 }];
    for (const k of Object.keys(good)) {
      const { [k]: _gone, ...without } = good;
      inputs.push(without, { ...good, [k]: null }, { ...good, [k]: 42 }, { ...good, [k]: "x" });
    }
    for (const input of inputs) {
      const a = compiled.safeParse(input);
      const b = plain.safeParse(input);
      expect(b.success).toBe(a.success);
      expect(JSON.stringify(b.success ? b.data : b.error.issues)).toBe(
        JSON.stringify(a.success ? a.data : a.error.issues)
      );
    }
    expect(inputs.filter((i) => compiled.safeParse(i).success).length).toBeGreaterThan(0);
    expect(inputs.filter((i) => !compiled.safeParse(i).success).length).toBeGreaterThan(10);
  });
});
