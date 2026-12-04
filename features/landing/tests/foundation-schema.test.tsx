// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import WFoundation from "@features/landing/ui/white/WFoundation";
import { FOUNDATION_RESEARCHERS, researcherPersonsJsonLd } from "@shared/seo/structured-data";

// The scroll reveals observe; jsdom has neither API.
class NoopObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return [];
  }
}
vi.stubGlobal("IntersectionObserver", NoopObserver);
vi.stubGlobal("ResizeObserver", NoopObserver);

afterEach(cleanup);

/** Each quote card's caption: the researcher's name and the line under it. */
const captions = () => {
  const { container } = render(<WFoundation />);
  return [...container.querySelectorAll("figure figcaption")].map((c) => c.textContent ?? "");
};

// The homepage's Person markup (app/page.tsx) says who the landing page quotes. Google's
// rules forbid markup for what a reader can't see, and the old markup had drifted: it
// named a third researcher the page no longer showed. This keeps the two in step.
describe("the researchers' markup matches the landing page", () => {
  it("marks up every quoted researcher, and only them", () => {
    expect(captions()).toHaveLength(researcherPersonsJsonLd()["@graph"].length);
  });

  it.each(FOUNDATION_RESEARCHERS.map((r) => [`${r.honorificPrefix} ${r.name}`, r] as const))(
    "%s: the name, fields and schools in the markup are on the page",
    (shown, researcher) => {
      const caption = captions().find((c) => c.includes(shown));
      expect(caption, `${shown} is not on the page`).toBeDefined();
      for (const field of researcher.knowsAbout) expect(caption).toContain(field);
      for (const school of researcher.schools) expect(caption).toContain(school.label);
    }
  );
});
