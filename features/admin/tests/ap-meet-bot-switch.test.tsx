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
