/**
 * The meeting bot's line to the brain: JSON-RPC to /api/mcp with the shared
 * LOVEIQ_MCP_TOKEN, the credential the brain's unattended jobs use.
 *
 * Search covers the same sources as the team's Jarvis, email and WhatsApp included
 * (Eman, 15 Dec 2026). Results are cut to short snippets: a full search returns 5,000 to 20,000 characters, and every character
 * the model reads delays the spoken answer.
 */
export interface BrainSource {
  n: number;
  kind: string;
  title: string;
  id: string;
  date?: string;
  url?: string;
  body: string;
  /** The question it was found for. */
  about?: string;
}

export function parseSources(text: string): BrainSource[] {
  const out: BrainSource[] = [];
  for (const m of text.matchAll(/<<<SOURCE (\d+)>>>\n([\s\S]*?)<<<END SOURCE \1>>>/g)) {
    const [head = "", ...rest] = m[2]!.split("\n");
    const fields: Record<string, string> = {};
    let i = 0;
    for (; i < rest.length && rest[i]!.trim() !== ""; i++) {
      const f = /^(\w+): (.*)$/.exec(rest[i]!);
      if (f) fields[f[1]!] = f[2]!.trim();
    }
    const h = /^\[\d+\] \(([^)]*)\) (.*)$/.exec(head.trim());
    out.push({
      n: Number(m[1]),
      kind: h?.[1] ?? "",
      title: h?.[2] ?? head.trim(),
      id: fields.id ?? "",
      date: fields.date,
      url: fields.url,
      body: rest.slice(i).join(" ").replace(/\s+/g, " ").trim(),
    });
  }
  return out;
}

/** Words a question is asked with, not about. */
const ASKING =
  /^(?:what|when|where|which|while|does|have|with|from|this|that|about|there|were|will|would|could|should|been|jarvis|loveiq)$/;

/**
 * As much of a record as fits, from the stretch that holds most of the question's words: what was asked
 * often stands after a record's first lines (2 Jan 2027: "when did the newsletter go live?" got the table
 * of its README, not the date below it).
 */
function passage(body: string, max: number, about = ""): string {
  if (body.length <= max) return body;
  const words = [...new Set(about.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? [])]
    .filter((w) => !ASKING.test(w))
    // without its ending: "running" finds "runs", "decided" finds "decision"
    .map((w) => w.slice(0, Math.max(4, w.length - 3)));
  const low = body.toLowerCase();
  const places = words.map((w) =>
    [...low.matchAll(new RegExp(`(?<![\\p{L}\\p{N}])${w}`, "gu"))].map((m) => m.index)
  );
  const look = (from: number) => {
    const at = places.flatMap((ps) => ps.find((p) => p >= from && p < from + max) ?? []);
    return { from, n: at.length, reach: Math.max(0, ...at.map((p) => p - from)) };
  };
  const top = look(0);
  // from where a sentence or a table's cell begins: most of the words, and those soonest
  const best = [...body.matchAll(/[.!?:|•] /g)]
    .map((m) => look(m.index + 2))
    .reduce((a, b) => (b.n > a.n || (b.n === a.n && b.reach < a.reach) ? b : a), top);
  const { from } = top.n === best.n && top.reach < max / 2 ? top : best;
  const part = body.slice(from, from + max);
  return (from ? "…" : "") + (from + max < body.length ? part.replace(/\s\S*$/, "") + "…" : part);
}

/** One short line per source, for the model's prompt; with links when the answer is written. */
export function snippetsForPrompt(sources: BrainSource[], maxBody = 300, withUrls = false): string {
  return sources
    .map((s) => {
      // the dashboard's numbers whole: cut to 300 like a search hit, its finished surveys and paid
      // rate never reached the model, which then said it had no count (20 Dec)
      // and what customers said whole too (20 Dec: cut to 300, it had the count but not the words),
      // and the team's roster, whose roles come after a long introduction (22 Dec),
      // and the brain's sheet of what is due: next week comes after this one (2 Jan 2027)
      const whole = /^(?:numbers|feedback|people|plan)$/.test(s.kind);
      const body = passage(s.body, whole ? Math.max(maxBody, 2_600) : maxBody, s.about);
      return `[${s.n}] ${s.kind}${s.date ? ", " + s.date : ""}: ${s.title.slice(0, 90)}. ${body} (id ${s.id})${withUrls && s.url ? " url " + s.url : ""}`;
    })
    .join("\n");
}

export interface BrainClient {
  call(name: string, args: Record<string, unknown>): Promise<string>;
  search(
    query: string,
    opts?: {
      limit?: number;
      sources?: string[];
      since?: string;
      /** Indexed fields, matched exactly: a Notion record's database or status. */
      meta?: Record<string, string>;
    }
  ): Promise<BrainSource[]>;
}

/** A signed call to the brain. A test's is marked, or its made-up questions count as the team's. */
export const brainHeaders = (token: string, test = false): Record<string, string> => ({
  authorization: `Bearer ${token}`,
  ...(test ? { "x-loveiq-mcp-client": "battery" } : {}),
});

export function createBrainClient(o: {
  url: string;
  token: string;
  test?: boolean;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  /** Records never to use, by id: wrong ones that are still in the brain. */
  ignore?: readonly string[];
}): BrainClient {
  const fetchImpl = o.fetchImpl ?? fetch;
  let id = 0;
  async function call(name: string, args: Record<string, unknown>): Promise<string> {
    if (name === "fetch_document" && o.ignore?.includes(String(args.id).split("#")[0]!)) return "";
    const res = await fetchImpl(o.url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
        ...brainHeaders(o.token, o.test),
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: ++id,
        method: "tools/call",
        params: { name, arguments: args },
      }),
      signal: AbortSignal.timeout(o.timeoutMs ?? 10_000),
    });
    if (!res.ok) throw new Error(`brain ${name}: HTTP ${res.status}`);
    const json = (await res.json()) as {
      result?: { isError?: boolean; content?: { text?: string }[] };
      error?: { message?: string };
    };
    const text = json.result?.content?.map((c) => c.text ?? "").join("\n") ?? "";
    if (json.error || json.result?.isError)
      throw new Error(`brain ${name}: ${json.error?.message ?? text.slice(0, 200)}`);
    return text;
  }
  return {
    call,
    async search(query, opts = {}) {
      const args: Record<string, unknown> = { query, limit: opts.limit ?? 4 };
      if (opts.sources) args.sources = opts.sources;
      if (opts.since) args.since = opts.since;
      if (opts.meta) args.meta = opts.meta;
      return parseSources(await call("search_company_context", args))
        .filter((s) => !o.ignore?.includes(s.id.split("#")[0]!))
        .map((s) => ({ ...s, about: query }));
    },
  };
}
