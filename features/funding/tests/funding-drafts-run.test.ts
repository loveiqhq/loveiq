/**
 * Grant drafts, the parts that run: the night's step in the scout, with the model and the brain
 * passed in as stand-ins. (The rules themselves are in funding-drafts.test.ts.)
 */
import { EventEmitter } from "node:events";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { OpportunityRow } from "@features/funding/logic/types";
import { readPage } from "@features/funding/server/collect";
import { runDrafts, runScout } from "@features/funding/server/scout";
import { loadRecords, saveDraft } from "@features/funding/server/store";

const io = vi.hoisted(() => ({
  db: [] as { path: string; body: unknown }[],
  answer: (_path: string): unknown => [],
  web: new Map<string, { status?: number; body: string }>(),
  model: (_prompt: string): string => "",
  asked: [] as { prompt: string; tools: string; jarvis: string }[],
}));
vi.mock("@features/brain/server/llm", async (original) => ({
  ...(await original<typeof import("@features/brain/server/llm")>()),
  cliBinary: () => "claude",
  runClaude: async (_binary: string, args: string[], prompt: string) => {
    const after = (flag: string) => (args.includes(flag) ? args[args.indexOf(flag) + 1]! : "");
    io.asked.push({ prompt, tools: after("--tools"), jarvis: after("--mcp-config") });
    return { ok: true, text: io.model(prompt), truncated: false };
  },
}));
vi.mock("@shared/http/fetch-with-timeout", () => ({
  fetchWithTimeout: async () => {
    throw new Error("no network in tests");
  },
}));
vi.mock("@features/admin/server/supabase", () => ({
  fetchAllRows: async (path: string) => io.answer(path),
  supabaseFetch: async (path: string, init?: { body?: string }) => {
    io.db.push({ path, body: init?.body ? JSON.parse(init.body) : null });
    return new Response(JSON.stringify(io.answer(path)));
  },
}));
vi.mock("node:https", async (original) => ({
  ...(await original<typeof import("node:https")>()),
  request: (url: URL, _options: unknown, done: (res: unknown) => void) => {
    const page = io.web.get(url.toString());
    const req = Object.assign(new EventEmitter(), {
      destroy: () => {},
      end: () => {
        if (!page) return req.emit("error", new Error("ENOTFOUND"));
        const res = Object.assign(new EventEmitter(), {
          statusCode: page.status ?? 200,
          headers: {},
        });
        done(res);
        res.emit("data", Buffer.from(page.body));
        return res.emit("end");
      },
    });
    return req;
  },
}));

const NOW = new Date("2027-01-10T03:41:00Z");

const row = (over: Partial<OpportunityRow> = {}) =>
  ({
    id: "test-grant",
    name: "Test Grant",
    funder: "Example Foundation",
    category: "grant",
    deadline_at: "2027-02-01T22:59:00Z",
    deadline_kind: "fixed",
    evidence: "FUNDER'S WORDS",
    apply_url: "https://grants.example.org/apply",
    source_url: "https://grants.example.org/call",
    ajna_status: "Drafting",
    notion_page_id: "page-test-grant",
    our_deadline: null,
    active: true,
    draft: null,
    draft_published_at: null,
    ...over,
  }) as OpportunityRow;

const answers = (text: string) => async (_prompt: string) => ({
  ok: true as const,
  text,
  truncated: false,
});
const fails = (reason: "rate_limited" | "error", detail = "PRIVATE WORDS") =>
  vi.fn(async (_prompt: string) => ({ ok: false as const, reason, detail }));

/** One night with stand-ins for the model, the brain, the web and the table. */
function night(rows: OpportunityRow[], over: Partial<Parameters<typeof runDrafts>[2]> = {}) {
  const out = {
    facts: vi.fn(
      answers('{"facts": [{"fact": "1,250 people finished.", "source": "analytics/totals"}]}')
    ),
    write: vi.fn(
      answers('{"questions": [{"question": "Who are you?", "answer": "1,250 finished [F1]."}]}')
    ),
    readPage: vi.fn(async (_url: string): Promise<string | null> => "Who are you?"),
    records: vi.fn(async (_ids: readonly string[]) => [
      {
        id: "analytics/totals",
        title: "Numbers",
        url: null,
        body: "1,250 people finished.",
        period_end: "2026-12-31",
        updated_at: "2027-01-09T02:00:00Z",
      },
    ]),
    people: vi.fn(
      async () => new Map([["ana", { canonical: "Ana Test", kind: "person" as const }]])
    ),
    save: vi.fn(async (_id: string, _draft: readonly unknown[]) => {}),
    ...over,
  };
  return { io: out, run: () => runDrafts(NOW, rows, out) };
}

describe("a night of drafts", () => {
  it("writes at most two, nearest deadline first, each for its own grant", async () => {
    const { io, run } = night([
      row({ id: "march", deadline_at: "2027-03-01T22:59:00Z" }),
      row({ id: "january", deadline_at: "2027-01-20T22:59:00Z" }),
      row({ id: "february" }),
      row({ id: "has-one", draft: "[]" }),
    ]);
    expect(await run()).toEqual({ due: 3, written: 2, failed: [] });
    expect(io.save.mock.calls.map(([id]) => id).sort()).toEqual(["february", "january"]);
    expect(JSON.stringify(io.save.mock.calls[0]![1])).toContain("(Numbers, 31 Dec 2026)");
    expect(io.facts).toHaveBeenCalledTimes(1);
    expect(io.write).toHaveBeenCalledTimes(2);
  });

  it("asks no model when nobody marked a grant, and says so", async () => {
    const { io, run } = night([row({ ajna_status: "New" })]);
    expect(await run()).toEqual({ due: 0, written: 0, failed: [] });
    expect(io.facts).not.toHaveBeenCalled();
  });

  it("keeps the funder's words from the pass that can read our records", async () => {
    const { io, run } = night([row()], { readPage: vi.fn(async () => "THE CALL'S PAGE") });
    await run();
    expect(io.facts.mock.calls[0]![0]).not.toMatch(/FUNDER'S WORDS|THE CALL'S PAGE|Test Grant/);
    expect(io.write.mock.calls[0]![0]).toMatch(/FUNDER'S WORDS.*THE CALL'S PAGE/);
  });

  it("reads each of the grant's own pages once, and still writes when none can be read", async () => {
    const { io, run } = night([row({ apply_url: row().source_url })], {
      readPage: vi.fn(async () => null),
    });
    expect(await run()).toMatchObject({ written: 1 });
    expect(io.readPage.mock.calls).toEqual([["https://grants.example.org/call"]]);
    expect(JSON.stringify(io.save.mock.calls)).toContain("couldn't read the call's page");
  });

  it("one grant that fails doesn't hold back the other, and names no private word", async () => {
    const write = vi
      .fn(answers('{"questions": [{"question": "Who are you?", "answer": "A company."}]}'))
      .mockImplementationOnce(async () => {
        throw new Error("PRIVATE WORDS");
      });
    const { io, run } = night([row(), row({ id: "other" })], { write });
    expect(await run()).toEqual({ due: 2, written: 1, failed: ["the draft pass failed"] });
    expect(io.save).toHaveBeenCalledTimes(1);

    const reasons = async (over: Parameters<typeof night>[1]) =>
      (await night([row()], over).run()).failed;
    expect(await reasons({ write: fails("rate_limited") })).toEqual([
      "the draft pass: rate_limited",
    ]);
    expect(await reasons({ write: vi.fn(answers("PRIVATE WORDS")) })).toEqual([
      "the draft was not usable",
    ]);
    const save = vi.fn(async () => {
      throw new Error("PRIVATE WORDS");
    });
    expect(await reasons({ save })).toEqual(["the draft was not saved"]);
  });

  it("writes nothing without proven facts", async () => {
    const none = async (over: Parameters<typeof night>[1], why: string) => {
      const { io, run } = night([row()], over);
      expect(await run()).toEqual({ due: 1, written: 0, failed: [why] });
      expect(io.write).not.toHaveBeenCalled();
      expect(io.save).not.toHaveBeenCalled();
    };
    await none({ facts: fails("rate_limited") }, "the facts pass: rate_limited");
    await none({ facts: vi.fn(answers("PRIVATE WORDS")) }, "the facts were not usable");
    await none({ records: vi.fn(async () => []) }, "no fact could be proven");
    // Without the people list nobody can tell whether a fact names a colleague.
    await none({ people: vi.fn(async () => null) }, "the people list could not be read");
    const named = '{"facts": [{"fact": "Ana finished 1,250.", "source": "analytics/totals"}]}';
    await none({ facts: vi.fn(answers(named)) }, "no fact could be proven");
    await none({ facts: vi.fn(answers(named.replace("Ana", "Test"))) }, "no fact could be proven");
  });

  it("pays for no model while the table has no column for the draft", async () => {
    const { io, run } = night([row({ draft: undefined })]);
    expect(await run()).toMatchObject({ written: 0, failed: ["the draft columns are missing"] });
    expect(io.facts).not.toHaveBeenCalled();
  });
});

describe("reading a call's page", () => {
  const url = "https://grants.example.org/call";
  const text = "Who are you? &#8222;Kurz&#8220; bis 10&#8239;000 Euro. ".repeat(40);
  beforeEach(() => io.web.clear());
  const read = (body: string, status = 200) => {
    io.web.set(url, { status, body });
    return readPage(url);
  };

  it("gives its words, without scripts, menus' code or entities", async () => {
    const got = await read(`<html><script>steal()</script><h1>Call</h1><p>${text}</p></html>`);
    expect(got).toMatch(/^Call Who are you\? „Kurz“ bis 10\u202f000 Euro\. Who/);
    // A page built on the server is read, whatever framework it names.
    expect(await read(`<div id="__next"><p>${text}</p></div>`)).toMatch(/^Who are you/);
  });

  it("gives nothing for a page that isn't the call: refused, captcha, script-built, PDF, gone", async () => {
    expect(await read(`<p>${text}</p>`, 403)).toBeNull();
    expect(await read(`<p>${text}</p>`, 404)).toBeNull();
    expect(await read(`<title>Just a moment...</title><p>${text}</p>`)).toBeNull();
    expect(await read('<div id="root"></div><script>app()</script>')).toBeNull();
    expect(await read(`%PDF-1.7 ${text}`)).toBeNull();
    expect(await readPage("https://gone.example.org/")).toBeNull();
    expect(await readPage("http://localhost/admin")).toBeNull();
  });
});

describe("the table and the brain", () => {
  beforeEach(() => {
    io.db.length = 0;
  });

  it("saves a draft only where there is none, so nothing is ever written over", async () => {
    await saveDraft("test-grant", [{ type: "heading_2" }]);
    expect(io.db[0]).toMatchObject({
      path: "/rest/v1/funding_opportunity?id=eq.test-grant&draft=is.null&draft_published_at=is.null",
      body: { draft: '[{"type":"heading_2"}]' },
    });
  });

  it("reads exactly the records named, whatever a model put in an id", async () => {
    const found = {
      title: "Plan",
      url: null,
      body: "x",
      period_end: null,
      updated_at: "2027-01-09",
    };
    io.answer = (path) => (path.includes("task%3Aabc%232") ? [found] : []);
    expect(await loadRecords(["notion/task:abc#2", "doc/a&source=eq.gmail"])).toEqual([
      { id: "notion/task:abc#2", ...found },
    ]);
    expect(io.db.map((x) => x.path.split("&").slice(1))).toEqual([
      ["source=eq.notion", "source_id=eq.task%3Aabc%232", "limit=1"],
      ["source=eq.doc", "source_id=eq.a%26source%3Deq.gmail", "limit=1"],
    ]);
  });
});

describe("the scout's night", () => {
  const FACTS = '{"facts": [{"fact": "1,250 people finished.", "source": "analytics/totals"}]}';
  const DRAFT = '{"questions": [{"question": "Who are you?", "answer": "1,250 finished [F1]."}]}';
  const isFacts = (prompt: string) => prompt.includes('"facts"');
  const isDraft = (prompt: string) => prompt.includes('"questions"');

  beforeEach(() => {
    vi.stubEnv("LOVEIQ_MCP_TOKEN", "test-token");
    io.db.length = 0;
    io.asked.length = 0;
    io.web.clear();
    io.web.set(row().source_url!, { body: `<p>${"THE CALL'S PAGE. ".repeat(100)}</p>` });
    io.answer = (path) => {
      if (path.startsWith("/rest/v1/funding_opportunity?select")) return [row({ change_log: [] })];
      if (path.includes("brain_person"))
        return [{ canonical: "Ana Test", aliases: ["ana"], kind: "person" }];
      if (path.includes("source=eq.analytics"))
        return [
          {
            title: "Numbers",
            url: null,
            body: "1,250 people finished.",
            period_end: "2026-12-31",
            updated_at: "2027-01-09T02:00:00Z",
          },
        ];
      return [];
    };
  });
  afterEach(() => void vi.unstubAllEnvs());

  it("saves the draft; our facts never meet the web, nor the funder's words a tool", async () => {
    io.model = (p) => (isFacts(p) ? FACTS : isDraft(p) ? DRAFT : '{"findings": []}');
    expect(await runScout(NOW)).toMatchObject({
      ok: true,
      counts: { drafts: { due: 1, written: 1, failed: [] } },
    });
    expect(JSON.stringify(io.db.find((x) => x.path.includes("&draft=is.null"))?.body)).toContain(
      "1,250 finished"
    );
    const facts = io.asked.find((a) => isFacts(a.prompt))!;
    expect(facts.tools).toBe("");
    expect(facts.jarvis).toMatch(/mcp\.json$/);
    expect(facts.prompt).not.toMatch(/FUNDER'S WORDS|THE CALL'S PAGE/);
    const draft = io.asked.find((a) => isDraft(a.prompt))!;
    expect(draft.prompt).toContain("THE CALL'S PAGE");
    expect([draft.tools, draft.jarvis]).toEqual(["", ""]);
    const web = io.asked.filter((a) => a.tools.includes("Web"));
    expect(web.length).toBeGreaterThan(1);
    expect(web.some((a) => a.prompt.includes("1,250"))).toBe(false);
  });

  it("goes red when a draft fails, and still does its research", async () => {
    io.model = (p) => (isFacts(p) ? FACTS : isDraft(p) ? "PRIVATE WORDS" : '{"findings": []}');
    const night = await runScout(NOW);
    expect(night).toMatchObject({
      ok: false,
      error: "grant drafts: 0 written, 1 failed (the draft was not usable)",
      counts: { check: { added: 0 } },
    });
    expect(JSON.stringify(night)).not.toContain("PRIVATE WORDS");
  });
});
