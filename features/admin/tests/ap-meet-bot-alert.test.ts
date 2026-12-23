import { describe, expect, it } from "vitest";

import { meetBotAlert, type MeetBotLive } from "@features/admin/server/ap/meet-bot";

const now = new Date("2026-12-20T14:00:00Z");
const live = (o: Partial<MeetBotLive>): MeetBotLive => ({
  state: "idle",
  meeting: null,
  detail: null,
  since: "2026-12-20T08:00:00Z",
  updated_at: "2026-12-20T13:58:00Z",
  stale: false,
  ...o,
});

describe("meetBotAlert: what #ops hears about Jarvis, from outside the Studio", () => {
  it("says nothing while it reports on time", () => {
    expect(meetBotAlert(live({}), true, now)).toBeNull();
  });

  it("says when it has gone quiet, and for how long", () => {
    const a = meetBotAlert(live({ stale: true, updated_at: "2026-12-20T13:20:00Z" }), true, now);
    expect(a?.kind).toBe("silent");
    expect(a?.text).toContain("for 40 minutes");
  });

  it("says when it is stuck, with the runner's reason", () => {
    const a = meetBotAlert(
      live({ state: "stuck", detail: "its Google sign-in is gone" }),
      true,
      now
    );
    expect(a).toEqual({
      kind: "stuck",
      text: expect.stringContaining("its Google sign-in is gone"),
    });
  });

  it("stays quiet when AP's switch has the bot off, or nothing was ever reported", () => {
    expect(meetBotAlert(live({ stale: true }), false, now)).toBeNull();
    expect(meetBotAlert(null, true, now)).toBeNull();
  });
});
