import { describe, expect, it } from "vitest";

import { fields as landing } from "@features/admin/ui/ap/fields/landing";
import { fields as traffic } from "@features/admin/ui/ap/fields/traffic";
import { BOTS_WIDENED_FROM } from "@shared/http/bot-user-agent";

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
