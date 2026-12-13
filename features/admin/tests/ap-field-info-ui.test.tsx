// @vitest-environment jsdom
/**
 * An info card's query and its Run in explorer carry the range's dates only. Round 4 (13 Dec
 * 2026): with a narrowing filter on, the copied query gave the unfiltered figure while the page
 * showed the filtered one, without a word. The card names the filters the page applies.
 */
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const nav = vi.hoisted(() => ({ search: "" }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn() }),
  usePathname: () => "/admin/ap/assessment-a/report",
  useSearchParams: () => new URLSearchParams(nav.search),
}));
vi.mock("@features/admin/ui/hooks/useAdminFetch", () => ({
  useAdminFetch: () => ({ data: null, loading: false, error: null, refetch: () => {} }),
}));

import ApFilterBar from "@features/admin/ui/ap/ApFilterBar";
import { FieldInfoProvider, Info } from "@features/admin/ui/ap/field-info";

afterEach(() => {
  cleanup();
  nav.search = "";
});

function card(k: string, bar = <ApFilterBar scope="assessment" />) {
  render(
    <FieldInfoProvider>
      {bar}
      <Info k={k} label="The figure" />
    </FieldInfoProvider>
  );
  fireEvent.click(screen.getByRole("button", { name: "About The figure" }));
  return within(screen.getByRole("dialog"));
}

const NOTE = /It counts all traffic/;

describe("an info card under narrowing filters", () => {
  it("says its query counts all traffic, and names the filters the page applies", () => {
    nav.search = "device=phone&source=email&assessment=a";
    const dialog = card("report.view");
    expect(dialog.getByText(NOTE).textContent).toBe(
      "It counts all traffic: the page’s figures are narrowed to Email · Mobile, which this query and Run in explorer leave out."
    );
  });

  it("leaves out a filter the page can't apply", () => {
    nav.search = "device=phone&source=email";
    const dialog = card("report.view", <ApFilterBar scope="assessment" fixed={["device"]} />);
    expect(dialog.getByText(NOTE).textContent).toContain("narrowed to Email, which");
  });

  it("says nothing while no filter narrows, or on a page without the bar", () => {
    expect(card("report.view").queryByText(NOTE)).toBeNull();
    cleanup();
    nav.search = "device=phone";
    expect(card("report.view", <></>).queryByText(NOTE)).toBeNull();
  });
});

// Round 4: the survey's "Sheets in the survey" card names system_flags, which neither the catalog
// nor the explorer has; its two links opened other tables without a word.
describe("a card on a table the catalog doesn't list", () => {
  it("links to neither the explorer nor the catalog, and says why", () => {
    const dialog = card("survey.sheetsOn");
    expect(dialog.queryByRole("link", { name: "Run in explorer" })).toBeNull();
    expect(dialog.queryByRole("link", { name: "Open in catalog" })).toBeNull();
    expect(dialog.getByText(/the team's copy of the data leaves the switches out/)).toBeTruthy();
  });

  it("keeps both links on a table it does list", () => {
    const dialog = card("report.view");
    expect(dialog.getByRole("link", { name: "Run in explorer" })).toBeTruthy();
    expect(dialog.getByRole("link", { name: "Open in catalog" })).toBeTruthy();
  });
});
