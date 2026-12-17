import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Consent to the newsletter (server/consent.ts): each person's latest answer to 16015 decides,
 * read newest first and paged past PostgREST's 1,000-row cap, so a person with many answers
 * never hides the others' latest ones.
 */

type Answer = { user_id: number; marketing_opt_in: boolean };
const h = vi.hoisted(() => ({ rows: [] as Answer[], paths: [] as string[] }));
vi.mock("@features/admin/server/supabase", () => ({
  supabaseFetch: async (path: string) => {
    h.paths.push(path);
    const p = new URL(`https://db.test${path}`).searchParams;
    const ids = p
      .get("user_id")!
      .replace(/^in\.\(|\)$/g, "")
      .split(",")
      .map(Number);
    const offset = Number(p.get("offset") ?? "0");
    const limit = Number(p.get("limit"));
    const page = h.rows.filter((r) => ids.includes(r.user_id)).slice(offset, offset + limit);
    return new Response(JSON.stringify(page), { status: 200 });
  },
}));

import { stillYes } from "../server/consent";

beforeEach(() => {
  h.rows = [];
  h.paths = [];
});

describe("stillYes", () => {
  it("goes by each person's newest answer, past a page the first person fills", async () => {
    // Newest first, as the read orders them: a thousand answers of person 1, then person 2's
    // newest (yes) on the second page, then person 2's older no.
    h.rows = [
      ...Array.from({ length: 1000 }, () => ({ user_id: 1, marketing_opt_in: true })),
      { user_id: 2, marketing_opt_in: true },
      { user_id: 2, marketing_opt_in: false },
      { user_id: 3, marketing_opt_in: false },
    ];
    expect([...(await stillYes([1, 2, 3]))].sort()).toEqual([1, 2]);
    expect(h.paths.map((p) => new URL(`https://db.test${p}`).searchParams.get("offset"))).toEqual([
      "0",
      "1000",
    ]);
    expect(h.paths[0]).toContain("marketing_opt_in=not.is.null");
    expect(h.paths[0]).toContain("order=id.desc");
  });

  it("reads two hundred people at a time, and nobody for no one", async () => {
    h.rows = [{ user_id: 250, marketing_opt_in: true }];
    const ids = Array.from({ length: 250 }, (_, i) => i + 1);
    expect([...(await stillYes(ids))]).toEqual([250]);
    expect(h.paths).toHaveLength(2);
    expect(await stillYes([])).toEqual(new Set());
    expect(h.paths).toHaveLength(2);
  });
});
