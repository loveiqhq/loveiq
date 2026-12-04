// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import type { FC } from "react";
import { afterEach, describe, expect, it } from "vitest";
import WFooterSection from "@features/landing/ui/white/WFooterSection";
import FooterSection from "@features/landing/ui/FooterSection";

afterEach(cleanup);

// loveiq.org and appliedpsychometrics.org are one company. The markup says so
// (parentOrganization in app/layout.tsx); the footer says it with a link a crawler can follow.
describe.each<[string, FC]>([
  ["the white footer (video page, About, glossary, legal pages)", WFooterSection],
  ["the dark footer (404, report)", FooterSection],
])("%s", (_where, Footer) => {
  it("links the company's name to appliedpsychometrics.org", () => {
    render(<Footer />);
    const link = screen.getByRole("link", { name: "Applied Psychometrics UG" });
    expect(link.getAttribute("href")).toBe("https://appliedpsychometrics.org/");
  });

  it("opens it in a new tab and still tells the site where the visit came from", () => {
    render(<Footer />);
    const link = screen.getByRole("link", { name: "Applied Psychometrics UG" });
    const rel = (link.getAttribute("rel") ?? "").split(/\s+/);
    expect(link.getAttribute("target")).toBe("_blank");
    expect(rel).toContain("noopener");
    expect(rel).not.toContain("noreferrer");
  });
});
