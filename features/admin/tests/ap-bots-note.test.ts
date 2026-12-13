import { describe, expect, it } from "vitest";

import { fields as assessment } from "@features/admin/ui/ap/fields/assessment";
import { fields as focus } from "@features/admin/ui/ap/fields/focus";
import { fields as landing } from "@features/admin/ui/ap/fields/landing";
import { fields as traffic } from "@features/admin/ui/ap/fields/traffic";
import {
  BOTS_WIDENED_FROM,
  REAL_PAGE_LOADS_FROM,
  REAL_PAGE_LOADS_NOTE,
} from "@shared/http/bot-user-agent";

/**
 * From BOTS_WIDENED_FROM four more tools are robots, not visitors (shared/http/bot-user-agent.ts):
 * Google's URL inspection and research crawlers, Lighthouse and Claude-User. Visitor counts drop
 * a little from that day, in the middle of the landing test, so the ⓘ text names the day: the
 * drop is not read as people leaving.
 */
describe("AP-Analytics names the day four more tools stopped counting as visitors", () => {
  const note = `From ${BOTS_WIDENED_FROM} four more tools count as robots, not visitors`;

  it("under the Traffic page's visitors, and every figure that divides by them", () => {
    expect(traffic["traffic.visitors"]?.caveat).toContain(note);
    expect(traffic["traffic.submitCvr"]?.caveat).toContain(note);
  });

  it("under the landing test's visits", () => {
    expect(landing["landing.visits"]?.caveat).toContain(note);
  });
});

/**
 * From REAL_PAGE_LOADS_FROM a visit is a real page load only (proxy.ts, shouldCountVisit): about
 * half of the visits counted in the 30 days to 11 Dec 2026 were scanners, file fetches and
 * scripts. Visitors drop from that day, so every card that explains them names it.
 */
describe("AP-Analytics names the day visits began to count only real page loads", () => {
  it("dates the line and says what no longer counts, and what was taken out before it", () => {
    expect(REAL_PAGE_LOADS_FROM).toBe("13 Dec 2026");
    expect(REAL_PAGE_LOADS_NOTE).toContain("From 13 Dec 2026 only real page loads count as visits");
    expect(REAL_PAGE_LOADS_NOTE).toMatch(
      /Scanners, file fetches and fetches that claim to come from our redirect domains/
    );
    expect(REAL_PAGE_LOADS_NOTE).toContain(
      "Earlier visits that claim one of those domains are left out too."
    );
  });

  it("under the Visitors of the Dashboard, the A dashboard, Traffic and Landing", () => {
    expect(focus["focus.fc-visitors"]?.caveat).toContain(REAL_PAGE_LOADS_NOTE);
    expect(assessment["assessment.visits"]?.caveat).toContain(REAL_PAGE_LOADS_NOTE);
    expect(traffic["traffic.visitors"]?.caveat).toContain(REAL_PAGE_LOADS_NOTE);
    expect(traffic["traffic.submitCvr"]?.caveat).toContain(REAL_PAGE_LOADS_NOTE);
    expect(landing["landing.visits"]?.caveat).toContain(REAL_PAGE_LOADS_NOTE);
  });
});
