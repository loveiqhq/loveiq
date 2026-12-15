import { describe, expect, it, vi } from "vitest";
import { buildBrief } from "@features/meet/server/brief";

describe("meet brief: what Claude reads before the call", () => {
  it("brings the monthly numbers, the open next steps and the records on the topic", async () => {
    const brain = {
      call: vi.fn(async (name: string) =>
        name === "get_business_numbers"
          ? "- 2026-12: 17 sales, €79.59"
          : "Mark: send the deck by Friday"
      ),
      search: vi.fn(async () => [
        {
          n: 1,
          kind: "decision",
          title: "Pricing 3.0",
          id: "decision/d1",
          date: "2026-10-06",
          body: "A3/B3 from 6 October.",
        },
      ]),
    };
    const brief = await buildBrief(brain, "2026-12-15", "pricing");
    expect(brain.call).toHaveBeenCalledWith("get_business_numbers", {
      since: "2026-10-01",
      until: "2026-12-15",
      group_by: ["month"],
    });
    expect(brain.call).toHaveBeenCalledWith("meeting_promises", { since: "2026-12-01" });
    expect(brain.search).toHaveBeenCalledWith("pricing", { limit: 5 });
    expect(brief).toContain("17 sales, €79.59");
    expect(brief).toContain("send the deck by Friday");
    expect(brief).toContain("Pricing 3.0");
  });

  it("keeps going when one part fails, and stays short", async () => {
    const brain = {
      call: vi.fn(async (name: string) => {
        if (name === "meeting_promises") throw new Error("down");
        return "x".repeat(10_000);
      }),
      search: vi.fn(async () => []),
    };
    const brief = await buildBrief(brain, "2026-12-15");
    expect(brief).toContain("DASHBOARD");
    expect(brief.length).toBeLessThan(2_000);
  });
});
