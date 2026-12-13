// @vitest-environment jsdom
/**
 * The filter bar's state lives in the URL, which changes a server round trip after a write. Round
 * 4 (13 Dec 2026): Device then Source 50 ms apart kept only Source, and a custom From followed by
 * a To lost the From. A change made before the last one lands builds on that one.
 */
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const nav = vi.hoisted(() => ({ replace: vi.fn(), search: "" }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: nav.replace }),
  usePathname: () => "/admin/ap/assessment-a/report",
  useSearchParams: () => new URLSearchParams(nav.search),
}));

import { useApFilters } from "@features/admin/ui/ap/useApFilters";

/** The parameters of the address the last change asked for. */
const written = () =>
  Object.fromEntries(
    new URL(nav.replace.mock.calls.at(-1)![0] as string, "https://x").searchParams
  );

beforeEach(() => {
  nav.replace.mockReset();
  nav.search = "";
});

describe("two filter changes in a row", () => {
  it("keeps the first when the second comes before the address has changed", () => {
    const { result } = renderHook(() => useApFilters());
    act(() => result.current.update({ device: "phone" }));
    act(() => result.current.update({ source: "email" }));
    expect(written()).toEqual({ device: "phone", source: "email" });
  });

  it("keeps a custom From when the To follows it at once", () => {
    const { result } = renderHook(() => useApFilters());
    act(() => result.current.update({ from: "2026-11-01" }));
    act(() => result.current.update({ to: "2026-11-20" }));
    expect(written()).toEqual({ period: "custom", from: "2026-11-01", to: "2026-11-20" });
  });

  it("builds on the address again once it has moved, whoever moved it", () => {
    const { result, rerender } = renderHook(() => useApFilters());
    act(() => result.current.update({ device: "phone" }));
    nav.search = "source=email";
    rerender();
    act(() => result.current.update({ tier: "tier_1" }));
    expect(written()).toEqual({ source: "email", tier: "tier_1" });
  });
});
