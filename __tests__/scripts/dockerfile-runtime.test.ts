import { describe, expect, it } from "vitest";

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * The web and jobs containers resize images with sharp (libvips) on glibc. With glibc's default
 * of up to 8 malloc arenas per core, every resize stranded freed memory in the threads' arenas:
 * the production server's native memory climbed about 50 MiB a day toward its 896 MiB cap
 * (December 2026). Two arenas keep it flat: in a lab run of 1,200 resizes it stayed near
 * 150 MiB instead of climbing past 460 MiB.
 */
describe("the runtime image", () => {
  const dockerfile = readFileSync(resolve(process.cwd(), "Dockerfile"), "utf8");
  const runnerAt = dockerfile.indexOf(" AS runner");

  it("caps glibc's malloc arenas at two", () => {
    expect(runnerAt).toBeGreaterThan(-1);
    expect(dockerfile.slice(runnerAt)).toMatch(/^ENV [^\n]*\bMALLOC_ARENA_MAX=2\b/m);
  });
});
