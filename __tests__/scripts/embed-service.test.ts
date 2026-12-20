import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

// Why two arenas: the comment above MALLOC_ARENA_MAX in the embed service.
describe("the embed service (infra/host/docker-compose.yml)", () => {
  const compose = readFileSync(resolve(process.cwd(), "infra/host/docker-compose.yml"), "utf8");
  const start = compose.indexOf("\n  embed:\n");
  const end = compose.slice(start + 1).search(/\n(  [a-z][\w-]*:\n|[a-z])/);
  const embed = compose.slice(start, end === -1 ? undefined : start + 1 + end);

  it("caps glibc's malloc arenas at two, once", () => {
    expect(start).toBeGreaterThan(-1);
    expect(embed.match(/\bMALLOC_ARENA_MAX:.*/g)).toEqual(['MALLOC_ARENA_MAX: "2"']);
  });
});
