// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";

vi.mock("@features/mira/ui/api", () => ({ miraApi: vi.fn() }));

import { trackGuide } from "@features/guides/ui/track";
import { miraApi } from "@features/mira/ui/api";

afterEach(() => {
  vi.clearAllMocks();
  window.history.replaceState(null, "", "/");
});

const sent = (path: string) => {
  window.history.replaceState(null, "", path);
  trackGuide("buy_click", "landing-card");
  return vi.mocked(miraApi).mock.lastCall![1]!.body;
};

it("names the second guide on each of its pages, and leaves the first guide's events as they are", () => {
  const first = { type: "guide", name: "buy_click", detail: "landing-card" };
  for (const path of ["/mira/guide", "/mira/guide/unlock", "/guides/body-confidence"])
    expect(sent(path), path).toEqual(first);
  for (const path of ["", "/unlock", "/checkout", "/read"])
    expect(sent(`/guides/novelty-and-play${path}`), path).toEqual({
      ...first,
      guide: "novelty_play",
    });
});
