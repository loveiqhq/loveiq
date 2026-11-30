// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// No config mock here: this is the MVP as it ships (config.ts MVP_ONLY on).
const router = vi.hoisted(() => ({ replace: vi.fn(), refresh: vi.fn(), push: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  usePathname: () => "/mira",
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
  notFound: () => {
    throw new Error("not found");
  },
}));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("@features/mira/server/session", () => ({ getMiraAccount: vi.fn(async () => null) }));
vi.mock("@features/mira/server/store", () => ({}));

import HomePage from "@/app/mira/home/page";
import JournalPage from "@/app/mira/journal/page";
import GoalsPage from "@/app/mira/goals/page";
import AssessmentsPage from "@/app/mira/assessments/page";
import RecordingsPage from "@/app/mira/recordings/page";
import CoachesPage from "@/app/mira/coaches/page";
import SessionPage from "@/app/mira/session/page";
import { MIRA_HOME, MVP_ONLY } from "@features/mira/server/config";
import { MiraAppFrame } from "@features/mira/ui/MiraAppFrame";
import { MiraNavRoot, MiraSidebar } from "@features/mira/ui/MiraSidebar";

/** The MVP (30 Nov 2026): the chat and Settings show; the rest stays built but hidden. */
beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ ok: true, status: 200, json: async () => ({}) }) as Response)
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("MVP mode", () => {
  it("is on, and sign-in lands on the chat", () => {
    expect(MVP_ONLY).toBe(true);
    expect(MIRA_HOME).toBe("/mira");
  });

  it("shows only New chat and Settings in the sidebar", () => {
    render(
      <MiraNavRoot chats={[]} name="Robin" email="robin@example.com">
        <MiraSidebar onSupport={() => undefined} />
      </MiraNavRoot>
    );
    const menu = within(screen.getByRole("navigation", { name: "Mira" }));
    expect(menu.getAllByRole("link").map((a) => a.textContent)).toEqual(["New chat"]);
    for (const hidden of [
      "Home",
      "Daily journal",
      "Challenges & goals",
      "Assessments",
      "Voice sessions",
      "Coaches",
    ]) {
      expect(screen.queryByRole("link", { name: hidden })).toBeNull();
    }
    expect(screen.getByRole("link", { name: /Settings$/ })).toHaveAttribute(
      "href",
      "/mira/settings"
    );
  });

  it("puts both pages on the phone's bar as cells, and no More", () => {
    const { container } = render(
      <MiraAppFrame active="settings" name="Robin" email="robin@example.com">
        <p>Settings page</p>
      </MiraAppFrame>
    );
    const bar = container.querySelector<HTMLElement>("[data-mira-bar]")!;
    expect(within(bar).getAllByRole("listitem")).toHaveLength(2);
    expect(within(bar).getByRole("link", { name: "Chat" })).toBeInTheDocument();
    expect(within(bar).getByRole("link", { name: "Settings" })).toBeInTheDocument();
    expect(within(bar).queryByRole("button", { name: /^More/ })).toBeNull();
  });

  it("sends the hidden pages to the chat before anything else is read", async () => {
    for (const page of [
      HomePage,
      JournalPage,
      GoalsPage,
      AssessmentsPage,
      RecordingsPage,
      CoachesPage,
      SessionPage,
    ]) {
      // Some take props; none reads them before the redirect.
      const props = { searchParams: Promise.resolve({}), params: Promise.resolve({}) };
      await expect((page as (p: typeof props) => Promise<unknown>)(props)).rejects.toThrow(
        "redirect:/mira"
      );
    }
  });
});
