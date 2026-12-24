import { beforeEach, describe, expect, it, vi } from "vitest";

const mockSupabaseFetch = vi.fn();
vi.mock("@features/admin/server/supabase", () => ({
  supabaseFetch: (...a: unknown[]) => mockSupabaseFetch(...(a as [])),
}));
const mockFetch = vi.fn();
vi.mock("@shared/http/fetch-with-timeout", () => ({
  fetchWithTimeout: (...a: unknown[]) => mockFetch(...(a as [])),
}));
const mockDelegated = vi.fn();
vi.mock("@shared/http/google-oauth", () => ({
  DRIVE_SCOPE: "drive.readonly",
  getDelegatedToken: (...a: unknown[]) => mockDelegated(...(a as [])),
}));
vi.mock("@shared/observability/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import {
  commentAsks,
  googleStatus,
  googleThreads,
  liveDeps,
  makePersonOf,
  parseGoogleAsks,
  renderAsks,
  GOOGLE_LOOKUPS,
  type AskDeps,
  type CommentAsk,
} from "@features/brain/server/comment-asks";

const personOf = makePersonOf(
  new Map([
    ["sk@loveiq.org", "Sanjin Kacevac"],
    ["mb@loveiq.org", "Marcus Börner"],
    ["marcus börner", "Marcus Börner"],
  ]),
  ["Mark Oldenburg", "Sanjin Kacevac", "Marcus Börner", "Eman Cickusic", "Fatih Hadzic"]
);

describe("makePersonOf", () => {
  it("uses the registry first, then a first name only one person has, and otherwise the name as given", () => {
    expect(personOf("sk@loveiq.org")).toBe("Sanjin Kacevac");
    expect(personOf("Mark")).toBe("Mark Oldenburg");
    expect(personOf("Fatih Hadžić")).toBe("Fatih Hadzic");
    const twoMarks = makePersonOf(new Map(), ["Mark Oldenburg", "Mark Twain"]);
    expect(twoMarks("Mark")).toBe("Mark");
    expect(personOf("Admin")).toBe("Admin");
  });
});

const ASSIGNED = [
  "Email: Applied_Psychomet... - @eman.cickusic@loveiq.org , can you c...",
  "Between: Marcus Börner (Google Docs), ec@loveiq.org",
  "",
  "Marcus Börner (Google Docs) (2026-09-07): Marcus Börner (mb@loveiq.org) assigned you an action item in the following",
  "document",
  "Applied_Psychometrics_Chief_of_Staff_Internship",
  "(https://docs.google.com/document/d/1NBpXjcP-JlKw0yGstyiiBfGo0HH0obQKKt0yLaoeKeU/edit?disco=AAACGuhz_Cc&usp=comment_email_document&ts=6a9e594b&usp_dm=false&tab=t.0)",
  "",
  "1 comment",
  "",
  ".",
  "Marcus Börner",
  "| hr@loveiq.org",
  "@eman.cickusic@loveiq.org , can you create this email and add the team as a",
  "group :)",
  "_Assigned to you_",
  "",
  "Open",
  "(https://docs.google.com/document/d/1NBpXjcP-JlKw0yGstyiiBfGo0HH0obQKKt0yLaoeKeU/edit?disco=AAACGuhz_Cc&usp=todo_email_discussion)",
].join("\n");

const MENTIONED = [
  "Mark Oldenburg (Google Docs) (2026-09-22): Mark Oldenburg (mo@loveiq.org) mentioned you in a comment in the following",
  "document",
  "Spark_Seeker_How_to_improve",
  "(https://docs.google.com/document/d/1OLgsKf8KEWNGT6Ox-dDv1TEPPU_mw0eEvJ0eBulqDRI/edit?disco=AAACHc4wfD4&usp=comment_email_document)",
  "[Shared externally]",
  "",
  "1 comment",
  "",
  ".",
  "Mark Oldenburg",
  "| Notice the moment the state changes. Instead of judging desire globally",
  "as high or",
  "@sk@loveiq.org",
  "We need to have line breaks after the bold text.",
  "",
  "Open",
  "(https://docs.google.com/document/d/1OLgsKf8KEWNGT6Ox-dDv1TEPPU_mw0eEvJ0eBulqDRI/edit?disco=AAACHc4wfD4)",
].join("\n");

describe("parseGoogleAsks", () => {
  it("reads an assigned action item and a mention, with the document and the comment's id", () => {
    expect(parseGoogleAsks(`${ASSIGNED}\n\n${MENTIONED}`, "ec@loveiq.org")).toEqual([
      expect.objectContaining({
        recipient: "ec@loveiq.org",
        asker: "Marcus Börner",
        app: "Google Docs",
        kind: "action item",
        file: "Applied_Psychometrics_Chief_of_Staff_Internship",
        fileId: "1NBpXjcP-JlKw0yGstyiiBfGo0HH0obQKKt0yLaoeKeU",
        commentId: "AAACGuhz_Cc",
        day: "2026-09-07",
        text: "@eman.cickusic@loveiq.org , can you create this email and add the team as a group :)",
      }),
      expect.objectContaining({
        asker: "Mark Oldenburg",
        kind: "mention",
        file: "Spark_Seeker_How_to_improve",
        commentId: "AAACHc4wfD4",
        text: "@sk@loveiq.org We need to have line breaks after the bold text.",
      }),
    ]);
  });

  it("skips a notification whose link carries no comment id", () => {
    expect(parseGoogleAsks(ASSIGNED.replace(/disco=AAACGuhz_Cc&/g, ""), "ec@loveiq.org")).toEqual(
      []
    );
  });
});

describe("googleStatus", () => {
  it("reads deleted, resolved, answered by the person asked (after the ask), and open", () => {
    const at = "2026-09-20T10:00:00Z";
    expect(googleStatus({ deleted: true, resolved: false })).toEqual({ status: "gone" });
    expect(googleStatus({ resolved: true })).toEqual({ status: "resolved" });
    expect(
      googleStatus({
        createdTime: at,
        replies: [{ author: { me: true }, createdTime: "2026-09-21T08:00:00Z" }],
      })
    ).toEqual({ status: "answered", answeredOn: "2026-09-21" });
    expect(
      googleStatus({
        createdTime: at,
        replies: [
          { author: { me: false }, createdTime: "2026-09-21T08:00:00Z" },
          { author: { me: true }, createdTime: "2026-09-19T08:00:00Z" },
        ],
      })
    ).toEqual({ status: "open" });
  });
});

const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body });

describe("the corpus reads", () => {
  beforeEach(() => mockSupabaseFetch.mockReset());

  it("fails whole past the paging ceiling, since a partial read must not pass for the whole", async () => {
    const page = Array.from({ length: 1000 }, (_, i) => ({ source_id: `thread:${i}`, body: "" }));
    mockSupabaseFetch.mockResolvedValue(ok(page));
    expect(await googleThreads("2026-09-01")).toBeNull();
  });

  it("joins a thread's parts in order, and reports an unreadable corpus as null", async () => {
    mockSupabaseFetch.mockResolvedValueOnce(
      ok([
        { source_id: "thread:a#2", body: "second", meta: { mailbox: "sk@loveiq.org" } },
        { source_id: "thread:a", body: "first", meta: { mailbox: "sk@loveiq.org" } },
      ])
    );
    expect(await googleThreads("2026-09-01")).toEqual([
      { mailbox: "sk@loveiq.org", text: "first\n\nsecond" },
    ]);
    expect(String(mockSupabaseFetch.mock.calls[0]![0])).toContain(
      `&fts=fts(english).${encodeURIComponent("(assigned & action & item) | (mentioned & comment)")}`
    );
    // An ask is made of a person; the hiring inbox is nobody's, and anyone can write to it.
    expect(String(mockSupabaseFetch.mock.calls[0]![0])).toContain(
      '&meta->>mailbox=not.in.("hr@loveiq.org")'
    );
    mockSupabaseFetch.mockResolvedValueOnce({ ok: false, status: 503, json: async () => ({}) });
    expect(await googleThreads("2026-09-01")).toBeNull();
  });
});

describe("commentAsks", () => {
  const deps = (over: Partial<AskDeps> = {}): AskDeps => ({
    googleThreads: async () => [{ mailbox: "ec@loveiq.org", text: ASSIGNED }],
    googleComment: async () => ({
      resolved: false,
      content: "@eman can you create this email",
      createdTime: "2026-09-07T10:00:00Z",
    }),
    people: async () => ({
      aliases: new Map([
        ["ec@loveiq.org", "Eman Cickusic"],
        ["sk@loveiq.org", "Sanjin Kacevac"],
      ]),
      canonicals: ["Mark Oldenburg", "Sanjin Kacevac", "Eman Cickusic", "Marcus Börner"],
    }),
    ...over,
  });

  it("lists each ask with its text from Drive, and no gaps when all was read", async () => {
    const r = await commentAsks("2026-09-01", deps());
    expect(r.gaps).toEqual([]);
    expect(r.asks.map((a) => [a.app, a.person, a.asker, a.status])).toEqual([
      ["Google Docs", "Eman Cickusic", "Marcus Börner", "open"],
    ]);
    expect(r.asks[0]!.text).toBe("@eman can you create this email");
  });

  it("says what it could not read instead of showing less", async () => {
    const r = await commentAsks("2026-09-01", deps({ googleThreads: async () => null }));
    expect(r.asks).toEqual([]);
    expect(r.gaps.join(" ")).toContain("Google comment emails could not be read");
  });

  it("keeps the email's own text when Drive cannot be read", async () => {
    const r = await commentAsks("2026-09-01", deps({ googleComment: async () => null }));
    expect(r.asks[0]!.text).toBe(
      "@eman.cickusic@loveiq.org , can you create this email and add the team as a group :)"
    );
    // A reply's email has no line starting with "@"; Google's sharing banner is not the ask.
    const reply = MENTIONED.replace("@sk@loveiq.org\n", "");
    const r2 = await commentAsks(
      "2026-09-01",
      deps({
        googleThreads: async () => [{ mailbox: "sk@loveiq.org", text: reply }],
        googleComment: async () => null,
      })
    );
    expect(r2.asks[0]!.text).not.toContain("Shared externally");
  });

  it("leaves out a Google ask to oneself", async () => {
    const self = ASSIGNED.replace(
      "Marcus Börner (mb@loveiq.org)",
      "Eman Cickusic (ec@loveiq.org)"
    ).replace("Marcus Börner (Google Docs) (", "Eman Cickusic (Google Docs) (");
    const r = await commentAsks(
      "2026-09-01",
      deps({ googleThreads: async () => [{ mailbox: "ec@loveiq.org", text: self }] })
    );
    expect(r.asks).toEqual([]);
  });

  it("marks a Google ask it could not check as unknown, never open, and checks each comment once per person", async () => {
    const twice = { mailbox: "ec@loveiq.org", text: `${ASSIGNED}\n\n${ASSIGNED}` };
    const google = vi.fn(async () => null);
    const r = await commentAsks(
      "2026-09-01",
      deps({ googleThreads: async () => [twice], googleComment: google })
    );
    expect(google).toHaveBeenCalledTimes(1);
    expect(r.asks.map((a) => a.status)).toEqual(["unknown"]);
  });

  it("checks at most the cap live and says so", async () => {
    const many = Array.from({ length: GOOGLE_LOOKUPS + 2 }, (_, i) => ({
      mailbox: "ec@loveiq.org",
      text: ASSIGNED.replace(/AAACGuhz_Cc/g, `C${i}`),
    }));
    const google = vi.fn(async () => ({ resolved: true }));
    const r = await commentAsks(
      "2026-09-01",
      deps({ googleThreads: async () => many, googleComment: google })
    );
    expect(google).toHaveBeenCalledTimes(GOOGLE_LOOKUPS);
    expect(r.asks.filter((a) => a.status === "unknown")).toHaveLength(2);
    expect(r.gaps.join(" ")).toContain(
      `Only the newest ${GOOGLE_LOOKUPS} of ${GOOGLE_LOOKUPS + 2}`
    );
  });

  it("checks the newest first, so the cap leaves out the oldest", async () => {
    const day = (i: number) => `2026-09-${String(10 + (i % 15)).padStart(2, "0")}`;
    const many = Array.from({ length: GOOGLE_LOOKUPS + 2 }, (_, i) => ({
      mailbox: "ec@loveiq.org",
      text: ASSIGNED.replace(/AAACGuhz_Cc/g, `C${i}`).replace("(2026-09-07)", `(${day(i)})`),
    }));
    const r = await commentAsks(
      "2026-09-01",
      deps({ googleThreads: async () => many, googleComment: async () => ({ resolved: true }) })
    );
    const unknown = r.asks.filter((a) => a.status === "unknown").map((a) => a.day);
    const checked = r.asks.filter((a) => a.status === "resolved").map((a) => a.day);
    expect(unknown).toHaveLength(2);
    expect(unknown.every((d) => checked.every((c) => d <= c))).toBe(true);
  });

  it("drops a Google ask older than the period even inside a recent thread", async () => {
    const r = await commentAsks("2026-09-10", deps());
    expect(r.asks).toEqual([]);
  });
});

describe("renderAsks", () => {
  const ask = (over: Partial<CommentAsk>): CommentAsk => ({
    person: "Sanjin Kacevac",
    asker: "Mark Oldenburg",
    app: "Google Docs",
    kind: "mention",
    file: "Report 3.0",
    text: "@Sanjin review",
    day: "2026-09-20",
    link: "https://docs.google.com/document/d/K/edit?disco=1",
    status: "open",
    ...over,
  });
  const result = {
    gaps: [],
    asks: [
      ask({ status: "answered", answeredOn: "2026-09-22", day: "2026-09-19" }),
      ask({}),
      ask({ status: "resolved" }),
      ask({
        person: "Marcus Börner",
        status: "unknown",
        app: "Google Sheets",
        kind: "action item",
      }),
    ],
  };

  it("groups by person, open first, and leaves resolved out with a count", () => {
    const out = renderAsks(result, null, false);
    expect(out).toMatch(
      /^Sanjin Kacevac: 1 open of 2 shown\n- 2026-09-20 Google Docs · Report 3.0 · Mark Oldenburg: "@Sanjin review" → open/
    );
    expect(out).toContain("→ answered by them on 2026-09-22, not resolved");
    expect(out).toContain("Marcus Börner: 0 open of 1 shown");
    expect(out).toContain("(action item)");
    expect(out).toContain("status unknown (the source could not be checked)");
    expect(out).toContain("Resolved or deleted, left out: 1.");
  });

  it("filters to a person by full name or first name, and lists resolved on request", () => {
    expect(renderAsks(result, "Marcus", false)).not.toContain("Sanjin Kacevac:");
    expect(renderAsks(result, "marcus börner", false)).toContain(
      "Marcus Börner: 0 open of 1 shown"
    );
    expect(renderAsks(result, "Sanjin Kacevac", true)).toContain("→ resolved");
  });

  it("matches a full name exactly, so one Marcus is not another", () => {
    const r = {
      gaps: [],
      asks: [ask({ person: "Marcus Börner" }), ask({ person: "Marcus Weber", text: "other" })],
    };
    const out = renderAsks(r, "Marcus Börner", false);
    expect(out).toContain("Marcus Börner: 1 open of 1 shown");
    expect(out).not.toContain("Marcus Weber");
    expect(renderAsks(r, "marcus", false)).toContain("Marcus Weber");
  });

  it("leaves a deleted comment out unless resolved ones are asked for", () => {
    const r = { gaps: [], asks: [ask({}), ask({ status: "gone", text: "deleted one" })] };
    const out = renderAsks(r, null, false);
    expect(out).not.toContain("deleted one");
    expect(out).toContain("Resolved or deleted, left out: 1.");
    expect(renderAsks(r, null, true)).toContain("deleted one");
  });

  it("says when nothing is open, or nothing was asked, and appends what was not read", () => {
    expect(renderAsks({ gaps: [], asks: [ask({ status: "resolved" })] }, null, false)).toBe(
      "Nothing open: the one ask in this period is resolved or deleted."
    );
    // In a list, what was not read comes first: a size ceiling cuts the end.
    expect(renderAsks({ gaps: ["X could not be read."], asks: [ask({})] }, null, false)).toMatch(
      /^Not read: X could not be read\.\n\n/
    );
    expect(renderAsks({ gaps: ["X could not be read."], asks: [] }, "Mark", false)).toBe(
      "No asks in Google comments for Mark in this period.\n\nNot read: X could not be read."
    );
  });
});

describe("liveDeps", () => {
  beforeEach(() => {
    mockFetch.mockReset();
    mockDelegated.mockReset();
  });

  it("reads a Google comment as the person asked, one token per person, and null on failure", async () => {
    mockDelegated.mockResolvedValue("gtok");
    mockFetch.mockResolvedValue(ok({ resolved: true }));
    const d = liveDeps("oidc-1");
    const a = parseGoogleAsks(ASSIGNED, "ec@loveiq.org")[0]!;
    expect(await d.googleComment(a)).toEqual({ resolved: true });
    await d.googleComment({ ...a, commentId: "OTHER" });
    expect(mockDelegated).toHaveBeenCalledTimes(1);
    expect(mockDelegated.mock.calls[0]).toEqual([
      "ec@loveiq.org",
      "drive.readonly",
      expect.any(Number),
      "oidc-1",
    ]);
    expect(String(mockFetch.mock.calls[0]![0])).toContain(
      "/files/1NBpXjcP-JlKw0yGstyiiBfGo0HH0obQKKt0yLaoeKeU/comments/AAACGuhz_Cc?fields="
    );
    mockFetch.mockResolvedValueOnce({ ok: false, status: 404, json: async () => ({}) });
    expect(await d.googleComment(a)).toBeNull();
    mockDelegated.mockResolvedValue(null);
    expect(await liveDeps(null).googleComment(a)).toBeNull();
  });
});
