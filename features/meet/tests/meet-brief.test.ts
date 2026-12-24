import { describe, expect, it, vi } from "vitest";
import {
  parseCommitments,
  buildBrief,
  ledgerFromFollowUps,
  openFromLedger,
} from "@features/meet/server/brief";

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

describe("meet brief: open promises from the meeting notes", () => {
  it("reads each owner's next steps and skips the done ones", () => {
    const text = [
      "Next steps from meetings since 2026-12-08.",
      "",
      "Alex Example (2):",
      "- 2026-12-14 Weekly sync: Check the wizard test: in the test repository today. (https://docs.google.com/document/d/x/edit) → not on the board",
      "- 2026-12-12 Design sync: Send the logo files. (https://docs.google.com/document/d/y/edit) → done",
    ].join("\n");
    expect(parseCommitments(text)).toEqual([
      {
        key: "Alex Example|2026-12-14|Check the wizard test: in the test repository today.",
        owner: "Alex Example",
        day: "2026-12-14",
        meeting: "Weekly sync",
        text: "Check the wizard test: in the test repository today.",
        status: "not on the board",
      },
    ]);
  });

  it("keeps where each one stands on the board, and skips the board's done ones", () => {
    const text = [
      "Alex Example (2):",
      '- 2026-12-16 Master File sync: Review the landing page: in the master file. (https://docs.google.com/document/d/z/edit) → board: "Landing Page 3.0" (Hana-WIP) https://app.notion.com/p/abc',
      '- 2026-12-15 Weekly sync: Ship the fix: today. (https://docs.google.com/document/d/w/edit) → board: "The fix" (Done) https://app.notion.com/p/def',
    ].join("\n");
    // the board's other finished states too (review, 19 Dec)
    expect(
      parseCommitments(
        [
          "Alex Example (2):",
          '- 2026-12-14 Weekly sync: Ship it: today. (https://x/a) → board: "Ship it" (Done, due 2026-12-01) https://app.notion.com/p/a',
          '- 2026-12-13 Weekly sync: Post it: today. (https://x/b) → board: "Post it" (Published) https://app.notion.com/p/b',
        ].join("\n")
      )
    ).toEqual([]);
    expect(parseCommitments(text).map((c) => c.status)).toEqual([
      'board: "Landing Page 3.0" (Hana-WIP) https://app.notion.com/p/abc',
    ]);
  });
});

describe("Jarvis's own ledger of team-call to-dos (20 Dec)", () => {
  const FOLLOW =
    "## Mark\n- Send the price email by Friday\nDraft: Hi Mark, …\n\n## Fatih\n- Finish the banner\nDraft: …";

  it("reads the to-dos out of the follow-up drafts", () => {
    expect(ledgerFromFollowUps(FOLLOW, "2026-12-18", "LoveIQ Sync")).toEqual([
      {
        day: "2026-12-18",
        meeting: "LoveIQ Sync",
        owner: "Mark",
        task: "Send the price email by Friday",
      },
      { day: "2026-12-18", meeting: "LoveIQ Sync", owner: "Fatih", task: "Finish the banner" },
    ]);
  });

  it("gives the last two weeks back as open promises", () => {
    const lines = [
      JSON.stringify({
        day: "2026-12-18",
        meeting: "LoveIQ Sync",
        owner: "Mark",
        task: "Send the price email",
      }),
      JSON.stringify({ day: "2026-11-30", meeting: "Old call", owner: "Mark", task: "Too old" }),
      "not json",
    ];
    expect(openFromLedger(lines, "2026-12-20").map((c) => c.text)).toEqual([
      "Send the price email",
    ]);
  });
});
