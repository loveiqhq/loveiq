import { readdirSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";

// The checkout alarm counts failed answers by route, and infra's tests don't run when only app/
// changes: a new route missing from its list would fail without anyone hearing of it.
it("counts the failures of every checkout route we have, and of no other", () => {
  const routes = readdirSync("app/api/stripe", { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith("/route.ts"))
    .map((file) => `/api/stripe/${file.slice(0, -"/route.ts".length)}`);
  const counted = readFileSync("infra/lib/host-stack.ts", "utf8").match(
    /(?<=")\/api\/stripe\/[\w/-]+(?=")/g
  );
  expect(counted?.sort()).toEqual(routes.sort());
});
