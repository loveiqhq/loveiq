// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";

import {
  rememberChapterAfterGate,
  takeChapterAfterGate,
} from "@features/report/ui/chapterAfterGate";

beforeEach(() => sessionStorage.clear());

// A newsletter email's chapter link that met the EUR 1.99 gate: the chapter waits while the
// reader unlocks (a new page load with ?unlocked=initial drops ?chapter=), then opens once.
describe("the chapter a newsletter email linked to, kept across the EUR 1.99 gate", () => {
  it("gives the chapter back once, for the same report only", () => {
    rememberChapterAfterGate("/report/rpt_a", "pedals");
    expect(takeChapterAfterGate("/report/rpt_b")).toBeNull();
    expect(takeChapterAfterGate("/report/rpt_a")).toBe("pedals");
    expect(takeChapterAfterGate("/report/rpt_a")).toBeNull();
  });

  it("keeps nothing that is not a chapter id", () => {
    rememberChapterAfterGate("/report/rpt_a", "<script>");
    rememberChapterAfterGate("/report/rpt_a", "");
    expect(takeChapterAfterGate("/report/rpt_a")).toBeNull();
    sessionStorage.setItem("loveiq-chapter-after-gate:/report/rpt_a", "../x");
    expect(takeChapterAfterGate("/report/rpt_a")).toBeNull();
  });
});
