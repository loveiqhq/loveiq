// @vitest-environment jsdom
/**
 * Round 4, 13 Dec 2026 (React #418 with fast APIs): the sidebar sits in its own Suspense boundary
 * and can hydrate after /api/admin/ap/status has answered. Drawn from the status at once ("Signed
 * in as …", "Production · live"), its first client render differed from the server's HTML. The
 * status's readers now draw what the server drew until hydration is done, then the status.
 */
import { act, type ReactNode } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { expect, it, vi } from "vitest";

const mode = vi.hoisted(() => ({ server: true }));
const STATUS = {
  email: "mb@loveiq.org",
  role: "admin",
  // What the server reads (staging's database here): never assumed to be production.
  database: { name: "Staging", ok: true },
  ga4: { lastDay: "2026-12-12" },
  posthog: { ok: true, lastEvent: null },
  stale: "AP may be out of date: a switch changed.",
};
vi.mock("@features/admin/ui/hooks/useAdminFetch", () => ({
  useAdminFetch: (url: string) => ({
    data: !mode.server && url === "/api/admin/ap/status" ? STATUS : null,
    loading: false,
    error: null,
    refetch: () => {},
  }),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/admin/ap",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(""),
}));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("posthog-js", () => ({ default: { reset: vi.fn() } }));

import ApSidebar from "@features/admin/ui/ap/ApSidebar";
import { ApStatusProvider, StaleLine } from "@features/admin/ui/ap/status";

const tree = (
  <ApStatusProvider>
    <StaleLine />
    <ApSidebar />
  </ApStatusProvider>
);

it("hydrates the sidebar and the stale line as the server drew them, then shows the status", async () => {
  mode.server = true;
  const html = renderToString(tree);
  expect(html).toContain("checking");
  expect(html).not.toContain("Signed in as");

  // The status has already answered when the page hydrates.
  mode.server = false;
  const box = document.createElement("div");
  box.innerHTML = html;
  document.body.appendChild(box);
  const errors: unknown[] = [];
  await act(async () => {
    hydrateRoot(box, tree, { onRecoverableError: (e) => errors.push(e) });
  });
  expect(errors).toEqual([]);
  expect(box.textContent).toContain("Signed in as mb@loveiq.org · Admin");
  expect(box.textContent).toContain("Staging · live");
  expect(box.textContent).not.toContain("Production · live");
  expect(box.textContent).toContain("AP may be out of date: a switch changed.");
});
