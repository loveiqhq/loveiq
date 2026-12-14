// @vitest-environment jsdom
import { readFileSync } from "node:fs";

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

/** Version 1 once Mira went back to the settings in code. */
const ARCHIVED_1 = { ...state().versions[1]!, status: "archived" as const };
const FREEZE =
  "Publishing freezes her instructions as they are now, so later changes in our code, like prices, won’t reach her until someone goes back to the settings in code.";

type Call = { url: string; method: string; body: Record<string, unknown> | null };
let calls: Call[];
let getReply: () => StudioState;
let postReply: (body: Record<string, unknown>) => { status: number; json: unknown };
const json = (status: number, body: unknown) =>
  ({ ok: status < 400, status, json: async () => body }) as Response;

beforeEach(() => {
  calls = [];
  getReply = () => state();
  postReply = () => ({ status: 200, json: {} });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
      const method = init?.method ?? "GET";
      const body = init?.body ? (JSON.parse(init.body) as Record<string, unknown>) : null;
      calls.push({ url, method, body });
      if (method === "GET") return json(200, getReply());
      const r = postReply(body!);
      return json(r.status, r.json);
    })
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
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
  it("shows only what the app reads: no switches or fields that change nothing (12 Dec 2026)", async () => {
    await open();
    for (const name of [/^Use assessment results$/, /^Remember our conversations$/, /^Required: /])
      expect(screen.queryAllByRole("switch", { name })).toHaveLength(0);
    const who = screen.getByRole("region", { name: /^Who .+ is$/ });
    expect(within(who).queryByLabelText("Area")).toBeNull();
    expect(within(who).queryByLabelText("Promise on the coach card")).toBeNull();
    expect(within(who).queryByText("Languages")).toBeNull();
    // Each person's own choices decide what Mira may use; the studio says so.
    expect(
      screen.getByText(/Each person chooses in Settings; nothing here changes it\./)
    ).toHaveTextContent("only if they tick it at sign-up");
    // A new coach is a name and a challenge, nothing more.
    postReply = () => ({ status: 200, json: { version: 1 } });
    fireEvent.click(screen.getByRole("button", { name: "+ New coach" }));
    const dialog = screen.getByRole("dialog", { name: "New coach" });
    expect(within(dialog).queryByLabelText("Area")).toBeNull();
    fireEvent.change(within(dialog).getByLabelText("Name"), { target: { value: "Nora" } });
    fireEvent.change(within(dialog).getByLabelText("Challenge"), { target: { value: "Shame" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Set up coach" }));
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(posts()[0].body).toEqual({
      action: "new-coach",
      coach: "nora",
      name: "Nora",
      challenge: "Shame",
    });
  });

  it("says what is true of where data goes, the cards' words and what a test costs", async () => {
    await open();
    expect(screen.getByLabelText("Where data is processed")).toHaveDisplayValue(
      "Stored in the USA (Anthropic)"
    );
    expect(screen.getByText(/USA, Europe, Asia or Australia/)).toBeInTheDocument();
    expect(screen.queryByText(/open decision|EU and US/)).toBeNull();
    // Nudges are on for every new account (switched off, not on), and none go while the server's
    // daily send is off.
    expect(screen.getByText(/to everyone who hasn't switched nudges off/)).toBeInTheDocument();
    expect(screen.queryByText(/only to people who switched nudges on/)).toBeNull();
    expect(
      screen.getByText(/None go out while the server's daily send is off/)
    ).toBeInTheDocument();
    expect(screen.getByText("words on active cards")).toBeInTheDocument();
    expect(screen.queryByText("words Mira reads")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Test in chat" }));
    const drawer = screen.getByRole("dialog", { name: /^Test / });
    expect(drawer).toHaveTextContent(
      "Nothing here is kept, but each reply counts toward Mira’s monthly AI budget."
    );
    expect(drawer).not.toHaveTextContent(/counted/);
  });

  it("calls a coach outside the app not set up, or ready, never Mira's settings or live", async () => {
    const jonas = bundledCoachConfig();
    jonas.identity = { ...jonas.identity, name: "Jonas", challenge: "Libido challenges" };
    const coaches = [
      ...state().coaches,
      {
        coach: "jonas",
        name: "Jonas",
        challenge: "Libido challenges",
        live: false,
        inApp: false,
        draft: false,
      },
    ];
    const base = { coaches, coach: "jonas", config: jonas, versions: [] };
    getReply = () => state({ ...base, source: "code", draft: null, published: null });
    await open();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "Jonas · Libido challenges"
    );
    expect(screen.getByText("Not set up", { selector: "header span" })).toBeInTheDocument();
    expect(
      screen.getByText("Not set up yet: starts from Mira’s live settings")
    ).toBeInTheDocument();
    expect(screen.queryByText(/Mira uses the settings in code/)).toBeNull();
    cleanup();

    getReply = () =>
      state({
        ...base,
        source: "published",
        draft: null,
        published: {
          version: 1,
          publishedAt: DRAFT_SAVED,
          publishedBy: "ed@loveiq.org",
          note: null,
        },
      });
    await open();
    expect(screen.getByText("Ready", { selector: "header span" })).toBeInTheDocument();
    expect(screen.queryByText("Live", { selector: "header span" })).toBeNull();
  });

  it("asks before a link leaves unsaved changes, and dialogs close on Escape", async () => {
    await open();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const link = document.body.appendChild(document.createElement("a"));
    link.href = "/admin/ap";
    const prevented: boolean[] = [];
    link.addEventListener("click", (e) => {
      prevented.push(e.defaultPrevented);
      e.preventDefault(); // jsdom can't navigate
    });

    // The publish dialog takes the focus, and Escape closes it.
    fireEvent.click(screen.getByRole("button", { name: "Publish" }));
    expect(screen.getByLabelText("What changed (optional)")).toHaveFocus();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();

    fireEvent.click(link);
    expect(confirm).not.toHaveBeenCalled();
    editName("Mira Two");
    fireEvent.click(link);
    expect(confirm).toHaveBeenCalledWith(
      "Leave the coach studio? Your unsaved changes will be lost."
    );
    confirm.mockReturnValue(true);
    fireEvent.click(link);
    // The studio's own section links never ask.
    fireEvent.click(screen.getByRole("link", { name: "Legal" }));
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(prevented).toEqual([false, true, false]);
    link.remove();
  });

  it("shows a sentence field whole: fitted to its words as they change, a question on one line", async () => {
    // jsdom lays nothing out: a field's words stand in for its height, 20px a line of 30 characters.
    const height = (words: string) => 20 * Math.max(1, Math.ceil(words.length / 30)) + 2 + "px";
    Object.defineProperty(HTMLTextAreaElement.prototype, "scrollHeight", {
      configurable: true,
      get(this: HTMLTextAreaElement) {
        return parseInt(height(this.value), 10) - 2;
      },
    });
    let question: HTMLElement;
    try {
      await open();
      question = screen.getAllByLabelText("Question")[0]!;
      expect(question.tagName).toBe("TEXTAREA");
      expect(question.style.height).toBe(height("May I ask your age?"));
      const positioning = bundledCoachConfig().legal[0]!.do;
      expect(screen.getByLabelText("Do, Positioning").style.height).toBe(height(positioning));
      // New words, a line break typed in: one line of words, fitted again.
      fireEvent.change(question, {
        target: { value: "May I ask\nyour age, and how long this has been on your mind?" },
      });
      expect(question).toHaveValue("May I ask your age, and how long this has been on your mind?");
      expect(question.style.height).toBe(
        height("May I ask your age, and how long this has been on your mind?")
      );
    } finally {
      delete (HTMLTextAreaElement.prototype as { scrollHeight?: number }).scrollHeight;
    }

    postReply = () => ({ status: 200, json: { version: 2, savedAt: DRAFT_SAVED } });
    fireEvent.change(question, { target: { value: "May I ask\nyour age?" } });
    fireEvent.change(screen.getByLabelText("Answers for age"), {
      target: { value: "18–24\n25–34 · 35+" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(posts()).toHaveLength(1));
    const [age] = (posts()[0].body!.config as { questions: Array<Record<string, unknown>> })
      .questions;
    expect(age).toMatchObject({
      question: "May I ask your age?",
      options: ["18–24", "25–34", "35+"],
    });
  });
  it("says publishing freezes Mira's instructions, and keeps the last version when there is one (14 Dec 2026)", async () => {
    getReply = () => state({ published: null, versions: state().versions.slice(0, 1) });
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Publish" }));
    const first = screen.getByRole("dialog", { name: "Publish Mira?" });
    expect(first).toHaveTextContent(FREEZE);
    // The studio can go back to the settings in code now (Versions).
    expect(first).not.toHaveTextContent(/can’t go back|holds nothing earlier|ready to restore/);
    cleanup();
    getReply = () => state();
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Publish" }));
    const next = screen.getByRole("dialog", { name: "Publish Mira?" });
    expect(next).toHaveTextContent(FREEZE);
    expect(next).toHaveTextContent("The last version stays in Versions, ready to restore.");
  });

  it("says which settings Mira uses now: a version and its date, or the settings in code (14 Dec 2026)", async () => {
    await open();
    expect(
      screen.getByText(
        /^Draft of version 2 · saved .* by ed@loveiq\.org · Mira uses: Version 1 \(published 1 Dec, 09:00\)$/
      )
    ).toBeInTheDocument();
    cleanup();
    getReply = () =>
      state({ source: "code", draft: null, published: null, versions: [ARCHIVED_1] });
    await open();
    expect(screen.getByText("Settings in code", { selector: "header span" })).toBeInTheDocument();
    expect(screen.getByText("Mira uses: Settings in code")).toBeInTheDocument();
    cleanup();
    getReply = () => state({ source: "published", draft: null });
    await open();
    expect(screen.getByText("Live", { selector: "header span" })).toBeInTheDocument();
    expect(screen.getByText("Mira uses: Version 1 (published 1 Dec, 09:00)")).toBeInTheDocument();
  });

  it("goes back to the settings in code from Versions, only after asking (14 Dec 2026)", async () => {
    postReply = () => ({ status: 200, json: { ok: true, version: 1 } });
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Versions" }));
    const drawer = screen.getByRole("dialog", { name: "Versions" });
    expect(drawer).toHaveTextContent(
      "Mira uses version 1 as it was published, so changes in our code, like prices, don’t reach her."
    );
    fireEvent.click(within(drawer).getByRole("button", { name: "Back to settings in code" }));
    const ask = screen.getByRole("dialog", { name: "Back to the settings in code?" });
    expect(ask).toHaveTextContent(
      "From her next reply, Mira goes back to the instructions in our code, everywhere within a minute. Version 1 stays in Versions, so you can restore it later."
    );
    expect(screen.queryByRole("dialog", { name: "Versions" })).toBeNull();
    fireEvent.click(within(ask).getByRole("button", { name: "Not now" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(posts()).toHaveLength(0);

    fireEvent.click(screen.getByRole("button", { name: "Versions" }));
    fireEvent.click(screen.getByRole("button", { name: "Back to settings in code" }));
    getReply = () =>
      state({ source: "draft", published: null, versions: [state().versions[0]!, ARCHIVED_1] });
    fireEvent.click(
      within(screen.getByRole("dialog", { name: "Back to the settings in code?" })).getByRole(
        "button",
        { name: "Back to settings in code" }
      )
    );
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent(
        "Mira is back on the settings in code from her next reply, everywhere within a minute. Version 1 stays in Versions, ready to restore."
      )
    );
    expect(posts().map((p) => p.body)).toEqual([
      { action: "back-to-code", coach: "mira", version: 1 },
    ]);
    expect(screen.getByText(/· Mira uses: Settings in code$/)).toBeInTheDocument();
    // Nothing is published now: Versions offers no way back.
    fireEvent.click(screen.getByRole("button", { name: "Versions" }));
    expect(screen.queryByRole("button", { name: "Back to settings in code" })).toBeNull();
  });

  it("tells staff when the screen is out of date, asking once (14 Dec 2026)", async () => {
    const error =
      "Someone changed which version Mira uses since you opened the studio. Reload to see it first.";
    postReply = () => ({ status: 409, json: { error } });
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Versions" }));
    fireEvent.click(screen.getByRole("button", { name: "Back to settings in code" }));
    fireEvent.click(
      within(screen.getByRole("dialog", { name: "Back to the settings in code?" })).getByRole(
        "button",
        { name: "Back to settings in code" }
      )
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(error);
    expect(posts()).toHaveLength(1);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("offers the way back only while Mira uses a version, and never over unsaved changes (14 Dec 2026)", async () => {
    getReply = () => state({ published: null, versions: [state().versions[0]!, ARCHIVED_1] });
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Versions" }));
    expect(screen.queryByRole("button", { name: "Back to settings in code" })).toBeNull();
    cleanup();

    // A coach outside the app has no settings in code of its own to go back to.
    const nora = { coach: "nora", name: "Nora", challenge: "Shame", inApp: false };
    getReply = () =>
      state({ coach: "nora", coaches: [{ ...nora, live: true, draft: true }], source: "draft" });
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Versions" }));
    expect(screen.getByRole("dialog", { name: "Versions" })).toHaveTextContent("Version 1 Live");
    expect(screen.queryByRole("button", { name: "Back to settings in code" })).toBeNull();
    cleanup();

    getReply = () => state();
    await open();
    editName("Mira Two");
    fireEvent.click(screen.getByRole("button", { name: "Versions" }));
    fireEvent.click(screen.getByRole("button", { name: "Back to settings in code" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Save your changes first, or reload to drop them."
    );
    expect(nameField()).toHaveValue("Mira Two");
    expect(posts()).toHaveLength(0);
  });

  it("names a refused setting by its section and label, never its path in the settings (13 Dec 2026)", async () => {
    postReply = () => ({
      status: 400,
      json: {
        error: "Some settings aren't valid.",
        fields: [
          "config.identity.name",
          "config.safety.rules.0.action",
          "config.safety.do.2",
          "config.legal.1.area",
          "config.instructions.sections.6.body",
          "config.nudges.types.0.title",
        ],
      },
    });
    await open();
    editName("Mira Two");
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      "Check: Who Mira Two is › Name; " +
        "Safety › Stop or hand over › “Signs of an eating disorder” › Then Mira; " +
        "Safety › Do › item 3; " +
        "Legal › “Claims” › Area; " +
        "Safety › What Mira reads › Safety rails; " +
        "Nudge emails › Nudge types › “Follow up on the agreement” › Type name"
    );
    expect(alert).not.toHaveTextContent("config.");
  });

  it("leaves out rows “+ Add” started and nobody filled in, so they can't block a save (13 Dec 2026)", async () => {
    postReply = () => ({ status: 200, json: { version: 2, savedAt: DRAFT_SAVED } });
    const cfg = bundledCoachConfig();
    await open();
    const safety = screen.getByRole("region", { name: "Safety and boundaries" });
    // Do and Don't, then a stop rule, then a legal row: four empty rows.
    for (const add of within(safety).getAllByRole("button", { name: "+ Add" }))
      fireEvent.click(add);
    fireEvent.click(within(safety).getByRole("button", { name: "+ Add a rule" }));
    fireEvent.click(screen.getByRole("button", { name: "+ Add rule" }));
    // One of them filled in: that one is kept.
    fireEvent.change(screen.getByLabelText("Do " + (cfg.safety.do.length + 1)), {
      target: { value: "Say what you can't help with" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(posts()).toHaveLength(1));
    const sent = posts()[0]!.body!.config as typeof cfg;
    expect(sent.safety.do).toEqual([...cfg.safety.do, "Say what you can't help with"]);
    expect(sent.safety.dont).toEqual(cfg.safety.dont);
    expect(sent.safety.rules).toEqual(cfg.safety.rules);
    expect(sent.legal).toEqual(cfg.legal);
  });

  it("keeps the section menu one row high, under AP's bar on phones, and lands jumps below both (13 Dec 2026)", async () => {
    await open();
    // jsdom lays nothing out, so this holds the rules a browser measured (390px: the menu hid
    // under the 61px bar and a jump's heading under both).
    const nav = screen.getByRole("navigation", { name: "Coach settings" });
    expect(nav).toHaveClass("sticky", "top-[var(--ap-bar,0px)]");
    expect(within(nav).getByRole("list")).toHaveClass("overflow-x-auto");
    expect(within(nav).getByRole("list")).not.toHaveClass("flex-wrap");
    expect(screen.getByRole("region", { name: "Safety and boundaries" })).toHaveClass(
      "scroll-mt-[calc(var(--ap-bar,0px)_+_3rem)]",
      "pt-12"
    );
    // The bar sets the height it is drawn at, and 0 where the sidebar shows instead.
    const shell = readFileSync("features/admin/ui/ap/ApShell.tsx", "utf8");
    expect(shell).toContain("[--ap-bar:calc(3.75rem_+_1px)] lg:flex lg:[--ap-bar:0px]");
    expect(shell).toMatch(/className="sticky top-0 z-30 flex h-\[var\(--ap-bar\)\][^"]*lg:hidden"/);
  });
});
