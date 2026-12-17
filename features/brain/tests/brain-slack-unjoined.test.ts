import { describe, expect, it, vi } from "vitest";

vi.mock("@shared/observability/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import { unjoinedPublicChannels } from "@features/brain/server/ingest/slack";

describe("unjoinedPublicChannels: the public channels the ingest joins", () => {
  it("picks public channels the bot is not in, and nothing it is in, private, archived or denylisted", () => {
    const picked = unjoinedPublicChannels([
        { id: "C1", name: "new-assessments", is_member: false },
        { id: "C2", name: "all-loveiq", is_member: true },
        { id: "C3", name: "assesment-handover", is_member: false, is_private: true },
        { id: "C4", name: "old-launch", is_member: false, is_archived: true },
        { id: "C5", name: "expert-talks", is_member: false },
        { id: "C6", name: "mpdm-a--b", is_member: false, is_mpim: true },
        { id: "C7", name: "brain-breaks", is_member: false },
      ]);
    expect(picked.map((c) => c.name)).toEqual(["new-assessments"]);
  });
});
