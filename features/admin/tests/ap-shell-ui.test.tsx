// @vitest-environment jsdom
/**
 * AP's page starts at the sidebar and takes the whole width (Marcus, 10 Nov 2026: "left
 * aligned & responsive on the analytics platform to have as much data as possible on screen";
 * on the 11 Nov call: left alignment and dynamic width, so tables stop scrolling sideways).
 * The design's boards still draw a centred 1160px column, so a design sync must not bring the
 * cap back.
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import postcss from "postcss";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("@features/admin/ui/ap/ApSidebar", () => ({
  default: () => <nav aria-label="AP-Analytics" />,
  Mark: () => null,
}));
vi.mock("@features/admin/ui/ap/status", () => ({
  ApStatusProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
  StaleLine: () => <p role="status">AP may be out of date</p>,
}));
vi.mock("@features/admin/ui/ap/field-info", () => ({
  FieldInfoProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

import ApShell from "@features/admin/ui/ap/ApShell";
import { readAppCss } from "@shared/testing/read-app-css";
import { RangeLine } from "@features/admin/ui/ap/kit";
import { activeKey, NAV } from "@features/admin/ui/ap/nav";

afterEach(cleanup);

it("highlights the data source the catalog shows, Search Console too", () => {
  expect(activeKey("/admin/ap/sources", "ga4")).toBe("s-ga");
  expect(activeKey("/admin/ap/sources", "gsc")).toBe("s-gsc");
  expect(activeKey("/admin/ap/sources", null)).toBe("sources");
  expect(activeKey("/admin/ap/explorer", "ga4")).toBe("explorer");
  const items = NAV.flatMap((g) => g.items);
  expect(items.find((i) => i.key === "s-gsc")?.href).toBe("/admin/ap/sources?source=gsc");
});

it("names no period before the first day with data", () => {
  const base = {
    range: { from: "2026-03-21", to: "2026-12-11", label: "21 Mar – 11 Dec 2026" },
    generatedAt: "2026-12-12T09:00:00Z",
    notes: [],
  };
  const { rerender } = render(
    <RangeLine
      data={{
        ...base,
        compare: { from: "2025-06-28", to: "2026-03-20", label: "28 Jun 2025 – 20 Mar 2026" },
      }}
    />
  );
  expect(screen.getByText(/Figures below/).textContent).not.toContain(" vs ");
  rerender(
    <RangeLine
      data={{
        ...base,
        compare: { from: "2026-03-21", to: "2026-06-30", label: "21 Mar – 30 Jun 2026" },
      }}
    />
  );
  expect(screen.getByText(/Figures below/).textContent).toContain(" vs 21 Mar – 30 Jun 2026");
});

// 1440 × 900, 12 Dec 2026: above the whole shell the amber line pushed the sidebar's pinned Sign
// out below the fold. It is the page's first line now.
it("puts the 'AP may be out of date' line at the top of the page, not above the shell", () => {
  render(
    <ApShell>
      <p>Figures</p>
    </ApShell>
  );
  const line = screen.getByRole("status");
  expect(screen.getByRole("main")).toContainElement(line);
  expect(line.parentElement!.firstElementChild).toBe(line);
});

it("is where the site's Skip to main content link lands", () => {
  render(
    <ApShell>
      <p>Figures</p>
    </ApShell>
  );
  // app/layout.tsx's skip link points at #main-content on every page.
  expect(screen.getByRole("main").id).toBe("main-content");
});

it("puts the page beside the sidebar with no width cap and no centring", () => {
  render(
    <ApShell>
      <p>Figures</p>
    </ApShell>
  );
  const main = screen.getByRole("main");
  const between: string[] = [];
  for (let el = screen.getByText("Figures").parentElement; el && el !== main; el = el.parentElement)
    between.push(el.className);
  expect(between.length).toBeGreaterThan(0);
  for (const cls of [...between, main.className]) {
    expect(cls).not.toMatch(/(^|\s)(mx-auto|max-w-\S+)/);
  }
});

// Round 4, 13 Dec 2026: the phone menu stayed open on Escape.
it("closes the phone menu on Escape, from inside it or from its button, and goes back to the button", () => {
  render(
    <ApShell>
      <p>Figures</p>
    </ApShell>
  );
  const button = screen.getByRole("button", { name: "Menu" });
  fireEvent.click(button);
  expect(button).toHaveAttribute("aria-expanded", "true");
  fireEvent.keyDown(screen.getByRole("navigation", { name: "AP-Analytics" }), { key: "Escape" });
  expect(button).toHaveAttribute("aria-expanded", "false");
  expect(button).toHaveTextContent("Menu");
  expect(document.activeElement).toBe(button);
  fireEvent.click(button);
  fireEvent.keyDown(button, { key: "Escape" });
  expect(button).toHaveAttribute("aria-expanded", "false");
});

/** The declarations of `selector` in the app's CSS, inside `media` or at the top level. */
function declsOf(selector: string, media?: string): Record<string, string> {
  const out: Record<string, string> = {};
  postcss.parse(readAppCss()).walkRules((rule) => {
    const parent = rule.parent as postcss.AtRule | undefined;
    const inMedia = parent?.type === "atrule" ? parent.params : undefined;
    if (rule.selector !== selector || inMedia !== media) return;
    rule.walkDecls((d) => {
      out[d.prop] = d.value;
    });
  });
  return out;
}

// Round 4, 13 Dec 2026, every AP page: fields at 12-15px on phones (iOS zooms into them), the
// sidebar search's placeholder at 2.3:1, Safari's selects half the date fields' height, and the
// site's smooth scrolling kept for readers who ask for less motion.
it("gives AP's fields 16px on phones, a readable placeholder and a select at its fields' height", () => {
  render(
    <ApShell>
      <p>Figures</p>
    </ApShell>
  );
  expect(screen.getByRole("main").closest(".ap-shell")).not.toBeNull();
  expect(declsOf(".ap-shell :is(input, select, textarea)", "(max-width: 639px)")).toEqual({
    "font-size": "16px",
  });
  expect(declsOf(".ap-shell ::placeholder")).toEqual({
    color: "rgb(var(--ap-muted))",
    opacity: "1",
  });
  expect(declsOf(".ap-shell select")).toMatchObject({
    appearance: "none",
    "padding-right": "34px",
  });
  expect(declsOf(":where(.ap-shell) :is(input, select, textarea)")).toEqual({
    "max-width": "100%",
  });
  expect(declsOf("html", "(prefers-reduced-motion: reduce)")).toEqual({
    "scroll-behavior": "auto",
  });
});
