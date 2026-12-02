// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import ApCoachStudio from "@features/admin/ui/ap/ApCoachStudio";
import type { StudioState } from "@features/admin/server/ap/mira-studio";
import { bundledCoachConfig } from "@features/mira/coach-config/defaults";

/**
 * AP › Mira › Coach studio, through the screen only: the studio API is a stand-in for fetch,
 * and what staff see and what the screen posts is all that is checked.
 */
vi.mock("@shared/http/csrf-client", () => ({ getCsrfToken: () => "csrf-1" }));

const DRAFT_SAVED = "2026-12-01T10:05:00.000Z";
const state = (over: Partial<StudioState> = {}): StudioState => ({
  coaches: [
    {
      coach: "mira",
      name: "Mira",
      challenge: "Intimacy",
      live: true,
      inApp: true,
      draft: true,
    },
  ],
  coach: "mira",
  config: bundledCoachConfig(),
  source: "draft",
  draft: { version: 2, savedAt: DRAFT_SAVED, savedBy: "ed@loveiq.org" },
  published: {
    version: 1,
    publishedAt: "2026-12-01T09:00:00.000Z",
    publishedBy: "ana@loveiq.org",
    note: "First live settings",
  },
  versions: [
    { version: 2, status: "draft", savedAt: DRAFT_SAVED, savedBy: "ed@loveiq.org" },
    {
      version: 1,
      status: "published",
      savedAt: "2026-12-01T08:50:00.000Z",
      savedBy: "ana@loveiq.org",
      publishedAt: "2026-12-01T09:00:00.000Z",
      publishedBy: "ana@loveiq.org",
      note: "First live settings",
    },
  ] as StudioState["versions"],
  ...over,
});

type Call = { url: string; method: string; body: Record<string, unknown> | null };
let calls: Call[];
let postReply: (body: Record<string, unknown>) => { status: number; json: unknown };
const json = (status: number, body: unknown) =>
  ({ ok: status < 400, status, json: async () => body }) as Response;

beforeEach(() => {
  calls = [];
  postReply = () => ({ status: 200, json: {} });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
      const method = init?.method ?? "GET";
      const body = init?.body ? (JSON.parse(init.body) as Record<string, unknown>) : null;
      calls.push({ url, method, body });
      if (method === "GET") return json(200, state());
      const r = postReply(body!);
      return json(r.status, r.json);
    })
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const posts = () => calls.filter((c) => c.method === "POST");
const open = async () => {
  render(<ApCoachStudio />);
  await screen.findByRole("heading", { level: 1 });
};
// The section's title follows the coach's name, so find it by its shape.
const nameField = () =>
  within(screen.getByRole("region", { name: /^Who .+ is$/ })).getByLabelText("Name");
const editName = (value: string) => fireEvent.change(nameField(), { target: { value } });

describe("AP › Mira › Coach studio screen", () => {
  it("shows the draft on top and the published version in Versions", async () => {
    await open();
    expect(screen.getByText("Draft", { selector: "span" })).toBeInTheDocument();
    expect(screen.getByText(/Draft of version 2 · saved .* by ed@loveiq\.org/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Versions" }));
    const drawer = screen.getByRole("dialog", { name: "Versions" });
    expect(drawer).toHaveTextContent("Version 1 Live");
    expect(drawer).toHaveTextContent("by ana@loveiq.org");
    expect(drawer).toHaveTextContent("First live settings");
    expect(drawer).toHaveTextContent("Version 2 Draft");
  });

  it("saves an edit as the draft, sending the draft's saved time", async () => {
    postReply = () => ({ status: 200, json: { version: 2, savedAt: "2026-12-01T10:10:00.000Z" } });
    await open();
    expect(screen.getByRole("button", { name: "Save draft" })).toBeDisabled();
    editName("Mira Two");
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await screen.findByRole("status");
    expect(screen.getByRole("status")).toHaveTextContent("Saved as the draft of version 2.");
    const [save] = posts();
    expect(save.body).toMatchObject({
      action: "save",
      coach: "mira",
      expectedSavedAt: DRAFT_SAVED,
    });
    expect((save.body!.config as { identity: { name: string } }).identity.name).toBe("Mira Two");
  });

  it("tells staff when someone saved meanwhile, and keeps their edit on screen", async () => {
    postReply = () => ({
      status: 409,
      json: {
        error:
          "Someone saved or published this coach since you opened it. Reload to see their changes first.",
      },
    });
    await open();
    editName("Mira Two");
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /Someone saved or published this coach/
    );
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
    expect(nameField()).toHaveValue("Mira Two");
  });

  it("asks before publishing, and posts only once staff confirm", async () => {
    postReply = () => ({ status: 200, json: { version: 2 } });
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Publish" }));
    const dialog = screen.getByRole("dialog", { name: "Publish Mira?" });
    expect(posts()).toHaveLength(0);
    fireEvent.click(within(dialog).getByRole("button", { name: "Not now" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(posts()).toHaveLength(0);

    fireEvent.click(screen.getByRole("button", { name: "Publish" }));
    fireEvent.change(screen.getByLabelText("What changed (optional)"), {
      target: { value: " Softer opening " },
    });
    fireEvent.click(
      within(screen.getByRole("dialog", { name: "Publish Mira?" })).getByRole("button", {
        name: "Publish",
      })
    );
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent("Published as version 2.")
    );
    expect(posts()).toHaveLength(1);
    expect(posts()[0].body).toMatchObject({
      action: "publish",
      coach: "mira",
      note: "Softer opening",
      expectedSavedAt: DRAFT_SAVED,
    });
  });

  it("restores an older version by posting that version's number", async () => {
    postReply = () => ({ status: 200, json: { version: 3 } });
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Versions" }));
    const drawer = screen.getByRole("dialog", { name: "Versions" });
    // The draft has no restore button; the live version has.
    expect(within(drawer).getAllByRole("button", { name: "Restore as draft" })).toHaveLength(1);
    fireEvent.click(within(drawer).getByRole("button", { name: "Restore as draft" }));
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent("Version 1 is back as the draft.")
    );
    expect(posts()[0].body).toMatchObject({
      action: "restore",
      coach: "mira",
      version: 1,
      expectedSavedAt: DRAFT_SAVED,
    });
  });
});
