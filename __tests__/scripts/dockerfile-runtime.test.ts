import { describe, expect, it } from "vitest";

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

// Why two arenas: the comment above MALLOC_ARENA_MAX in the Dockerfile.
describe("the Dockerfile's runtime stage", () => {
  const dockerfile = readFileSync(resolve(process.cwd(), "Dockerfile"), "utf8");
  const runnerAt = dockerfile.indexOf(" AS runner");

  it("caps glibc's malloc arenas at two, once", () => {
    expect(runnerAt).toBeGreaterThan(-1);
    expect(dockerfile.slice(runnerAt).match(/\bMALLOC_ARENA_MAX=\S+/g)).toEqual([
      "MALLOC_ARENA_MAX=2",
    ]);
  });
});
