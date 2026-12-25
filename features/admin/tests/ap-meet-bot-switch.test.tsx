// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import ApMeetBot from "@features/admin/ui/ap/ApMeetBot";
import { meetBotKpis } from "@features/meet/server/calls";

/** AP › Meet bot, through the screen only: the API is a stand-in for fetch. */
vi.mock("@shared/http/csrf-client", () => ({ getCsrfToken: () => "csrf-1" }));

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("AP Meet bot page: what the bot is doing right now (17 Dec)", () => {
  const page = (live: unknown) =>
    vi.fn(async (url: string) =>
      String(url).startsWith("/api/admin/ap/meet-bot")
        ? json({ days: 30, switchOn: true, kpis: meetBotKpis([]), calls: [], live })
        : new Response(null, { status: 404 })
    );
  const at = "2026-12-17T09:01:00Z";

  it("shows that it is stuck, and why", async () => {
    vi.stubGlobal(
      "fetch",
      page({
        state: "stuck",
        meeting: "LoveIQ Sync",
        detail: "not let in",
        since: at,
        updated_at: at,
        stale: false,
      })
    );
    render(<ApMeetBot />);
    expect(await screen.findByText("Stuck")).toBeTruthy();
    expect(screen.getByText(/LoveIQ Sync · not let in/)).toBeTruthy();
  });

  it("says so when it has not heard from the bot", async () => {
    vi.stubGlobal(
      "fetch",
      page({
        state: "in_call",
        meeting: "LoveIQ Sync",
        detail: null,
        since: at,
        updated_at: at,
        stale: true,
      })
    );
    render(<ApMeetBot />);
    expect(await screen.findByText("No signal")).toBeTruthy();
  });
});

describe("AP Meet bot page: the off switch", () => {
  it("turns the bot off with the request the flags API accepts (16 Dec: it sent POST, a 405)", async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (String(url).startsWith("/api/admin/ap/meet-bot"))
        return json({ days: 30, switchOn: true, kpis: meetBotKpis([]), calls: [] });
      if (String(url) === "/api/admin/system-flags" && init?.method === "PATCH")
        return json({ ok: true });
      return new Response(null, { status: 405 });
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<ApMeetBot />);
    fireEvent.click(await screen.findByRole("button", { name: "On" }));
    expect(await screen.findByRole("button", { name: "Off" })).toBeTruthy();
    const call = fetchMock.mock.calls.find(([u]) => u === "/api/admin/system-flags");
    expect(call?.[1]?.method).toBe("PATCH");
    expect(JSON.parse(String(call?.[1]?.body))).toEqual({ key: "meet_bot", enabled: false });
  });
});

/** Eman, 24 Dec 2026: he is out and at his phone, and Jarvis has to leave a call he isn't in. */
describe("AP Meet bot page: leave now", () => {
  const at = "2026-12-24T09:01:00Z";
  const page = (state: string, stale = false) => {
    const live = { state, meeting: "LoveIQ Sync", detail: null, since: at, updated_at: at, stale };
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) =>
      String(url).startsWith("/api/admin/ap/meet-bot")
        ? json({ days: 30, switchOn: true, kpis: meetBotKpis([]), calls: [], live })
        : json({ ok: true }, init?.method === "PATCH" ? 200 : 405)
    );
    vi.stubGlobal("fetch", fetchMock);
    render(<ApMeetBot />);
    return fetchMock;
  };

  it("asks him to leave without touching the switch", async () => {
    const fetchMock = page("in_call");
    fireEvent.click(await screen.findByRole("button", { name: "Leave now" }));
    expect(await screen.findByRole("button", { name: "Leaving…" })).toBeTruthy();
    const call = fetchMock.mock.calls.find(([u]) => u === "/api/admin/system-flags");
    expect(JSON.parse(String(call?.[1]?.body))).toEqual({ key: "meet_bot" });
    expect(screen.getByRole("button", { name: "On" })).toBeTruthy();
  });

  it("offers it only while he is in a call or joining one", async () => {
    for (const [state, stale, offered] of [
      ["joining", false, true],
      ["idle", false, false],
      ["in_call", true, false],
    ] as const) {
      page(state, stale);
      await screen.findByText("Joins calls");
      expect(!!screen.queryByRole("button", { name: "Leave now" }), state).toBe(offered);
      cleanup();
    }
  });
});
