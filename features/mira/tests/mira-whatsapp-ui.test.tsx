// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WHATSAPP_CONSENT_VERSION } from "@features/mira/server/config";
import { WhatsAppSettings } from "@features/mira/ui/WhatsAppSettings";

const CHAT = "https://wa.me/15556525004";
/** The server's answers, by method; `since` is when it says WhatsApp was connected. */
let since: string | null = null;
let reauth = false;
const calls: Array<{ method: string; body: unknown }> = [];
beforeEach(() => {
  since = null;
  reauth = false;
  calls.length = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: RequestInit) => {
      const method = init.method ?? "GET";
      calls.push({ method, body: init.body ? JSON.parse(String(init.body)) : undefined });
      if (method === "GET") return Response.json({ connectedSince: since, chatUrl: CHAT });
      if (method === "DELETE") return Response.json({ success: true });
      if (reauth) return Response.json({ error: "x", reauth: true }, { status: 403 });
      return Response.json({ url: `${CHAT}?text=code`, expiresAt: "2027-01-01T12:15:00Z" });
    })
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Settings' WhatsApp section", () => {
  it("asks for the tick before it makes a link", async () => {
    render(<WhatsAppSettings />);
    const button = await screen.findByRole("button", { name: "Connect WhatsApp" });
    fireEvent.click(button);
    expect(calls.map((c) => c.method)).toEqual(["GET"]);

    fireEvent.click(
      screen.getByRole("checkbox", { name: /goes through WhatsApp, a service of Meta/ })
    );
    fireEvent.click(button);
    const open = await screen.findByRole("link", { name: "Open WhatsApp" });
    expect(open).toHaveAttribute("href", `${CHAT}?text=code`);
    expect(open).toHaveAttribute("rel", "noopener noreferrer");
    expect(calls.at(-1)).toEqual({
      method: "POST",
      body: { consentVersion: WHATSAPP_CONSENT_VERSION },
    });
  });

  it("shows it is connected when the person comes back from WhatsApp", async () => {
    render(<WhatsAppSettings />);
    fireEvent.click(await screen.findByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Connect WhatsApp" }));
    await screen.findByText(/send the message that’s waiting there/);
    since = "2027-01-01T12:01:00Z";
    act(() => void window.dispatchEvent(new Event("focus")));
    expect(await screen.findByText(/Connected since 1 Jan/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open WhatsApp" })).toHaveAttribute("href", CHAT);
  });

  it("offers to sign in again when the sign-in is too old", async () => {
    reauth = true;
    render(<WhatsAppSettings />);
    fireEvent.click(await screen.findByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Connect WhatsApp" }));
    expect(await screen.findByText(/please sign in again to connect WhatsApp/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sign in again" })).toBeInTheDocument();
  });

  it("asks once before disconnecting, then says it did", async () => {
    since = "2027-01-01T12:01:00Z";
    render(<WhatsAppSettings />);
    fireEvent.click(await screen.findByRole("button", { name: "Disconnect WhatsApp" }));
    expect(calls.map((c) => c.method)).toEqual(["GET"]);
    fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent("WhatsApp is disconnected.")
    );
    expect(calls.at(-1)!.method).toBe("DELETE");
    expect(screen.getByRole("button", { name: "Connect WhatsApp" })).toBeInTheDocument();
  });
});
