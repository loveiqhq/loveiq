// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GlossaryTerm } from "@/data/glossary-data";
import GlossaryTermPage from "@features/glossary/ui/GlossaryTermPage";

vi.mock("@features/landing/ui/white/WNavSection", () => ({ default: () => null }));
vi.mock("@features/landing/ui/white/WFooterSection", () => ({ default: () => null }));

const term: GlossaryTerm = {
  id: 1,
  term: "Garden Mood",
  slug: "garden-mood",
  type: "State & Experience",
  category: "sensitive",
  definition: "How a garden makes you feel.",
  extendedNotes: "It changes with the weather.",
  examples: ["Feeling calm among tomatoes"],
  domain: "Gardens",
  sensitivityLevel: "General",
  misinterpretations: ["It never changes"],
  reality: ["It changes with the weather."],
  relatedTerms: [],
  tags: [],
};

beforeEach(() => {
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("GlossaryTermPage: sources", () => {
  it("lists each source with who wrote it, when and where, and links to it", () => {
    render(
      <GlossaryTermPage
        term={{
          ...term,
          sources: [
            {
              authors: "Moss & Fern",
              year: 2010,
              title: "Measuring garden mood",
              publication: "Journal of Invented Gardens",
              url: "https://example.org/garden-mood",
            },
            {
              authors: "The Invented Garden Institute",
              title: "About garden mood",
              publication: "example.org",
              url: "https://example.org/about",
            },
          ],
        }}
        relatedTermsWithLinks={[]}
      />
    );
    expect(screen.getByRole("heading", { name: "Sources" })).toBeInTheDocument();
    const study = screen.getByRole("link", { name: /Measuring garden mood/ });
    expect(study).toHaveAttribute("href", "https://example.org/garden-mood");
    expect(study.closest("li")).toHaveTextContent(
      "Moss & Fern (2010). Measuring garden mood. Journal of Invented Gardens."
    );
    // A web page often has no year: no empty brackets then.
    expect(screen.getByRole("link", { name: /About garden mood/ }).closest("li")).toHaveTextContent(
      "The Invented Garden Institute. About garden mood. example.org."
    );
  });

  it("has no Sources section when a term lists none", () => {
    render(<GlossaryTermPage term={term} relatedTermsWithLinks={[]} />);
    expect(screen.queryByRole("heading", { name: "Sources" })).toBeNull();
  });
});
