// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const page = vi.hoisted(() => ({ params: new URLSearchParams() }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/report",
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => page.params,
}));

import posthog from "posthog-js";
import { GET } from "@/app/api/report/preview/route";
import { setReportSubmissionContext } from "@features/analytics/client";
import { EVIDENCE } from "@/data/report3-evidence";
import { guidedTourKey } from "@features/report/logic/guidedTour";
import ReportPage from "@features/report/ui/ReportPage";
import { V4EvidenceProvider } from "@features/report/ui/v3/V4Evidence";
import V4Runs from "@features/report/ui/v3/V4Runs";
import {
  cardStudies,
  designedStudies,
  madeUp,
  plant,
  previewReport,
  unplant,
  words,
} from "./evidenceTestKit";

/**
 * "How do you know?" on the page (features/report/ui/v3/V4Evidence.tsx): the real report page
 * over the real preview route.
 */

/** The page a reader gets for this query, once its report is drawn. */
const open = async (query: string) => {
  page.params = new URLSearchParams(`preview=1&v4=1&${query}`);
  const { container } = render(<ReportPage />);
  await vi.waitFor(() => expect(container.querySelector(".rv4-prose__p")).not.toBeNull());
  return container;
};
const buttons = () => screen.queryAllByRole("button", { name: /^How do you know\?/ });
/** A chapter's cards draw their full copy only once open. */
const openCards = async (user: ReturnType<typeof userEvent.setup>) => {
  for (const card of screen.getAllByRole("button", { name: /^Read all of/ })) {
    await user.click(card);
  }
};
/** What the page sent to our own `analytics_event` table. */
const stored: { event_type: string }[] = [];
const firstBelief = async () => words((await previewReport("")).typicalBeliefs.intro[0].runs);

beforeAll(() => {
  // jsdom has no observers and no modal dialogs.
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute("open");
  };
});
beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "http://localhost:3000");
  vi.stubGlobal("scrollTo", vi.fn());
  stored.length = 0;
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (url === "/api/analytics-event") stored.push(JSON.parse(String(init?.body)));
    return url.startsWith("/api/report/preview")
      ? GET(new Request(new URL(url, "http://localhost:3000")))
      : new Response("{}");
  });
  // The guided tour has been seen, or it would hold the page still.
  window.sessionStorage.setItem(guidedTourKey(null), "1");
});
afterEach(() => {
  cleanup();
  unplant();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});
afterAll(() => vi.unstubAllGlobals());

describe("How do you know?", () => {
  it("stands right behind the sentence that has a study, and opens it in plain words", async () => {
    const claim = (await firstBelief()).split(" ").slice(0, 4).join(" ");
    const one = madeUp("one", "typical_beliefs", claim);
    plant({ ...one, study: { ...one.study, title: "Is this made up?" } });
    const user = userEvent.setup();
    await open("evidence=1");

    const [button] = buttons();
    expect(button).toHaveAccessibleName(`How do you know? ${claim}`);
    expect(button).toHaveTextContent(/^How do you know\?$/);
    // Behind the claim's own sentence, the paragraph's first, and not at the paragraph's end.
    const [before] = button!.closest("p")!.textContent!.split("How do you know?");
    expect(before).toMatch(/^[^.!?]+[.!?] $/);
    expect(before!.startsWith(claim)).toBe(true);

    await user.click(button!);
    const sheet = screen.getByRole("dialog", { name: claim });
    expect(
      within(sheet)
        .getAllByRole("heading")
        .map((h) => h.textContent)
    ).toEqual([claim, "What they did", "What they found", "What it can’t tell us"]);
    expect(sheet).toHaveTextContent("Asked 100 made-up people.");
    expect(sheet).toHaveTextContent("60 of them said yes.");
    expect(sheet).toHaveTextContent("They are made up.");
    expect(sheet).toHaveTextContent(
      "Ana Test, Ben Example (2020). Is this made up? Journal of Examples."
    );
    const paper = within(sheet).getByRole("link");
    expect(paper).toHaveAttribute("href", "https://doi.org/10.0000/example.1");
    expect(paper).toHaveAttribute("target", "_blank");
    expect(paper.getAttribute("rel")).toContain("noopener");
  });

  it("waits for the sentence's own end: a question quoted in it ends nothing", () => {
    const { container } = render(
      <V4EvidenceProvider entries={[madeUp("one", "typical_beliefs", "Some people ask")]}>
        <V4Runs
          runs={[
            { text: "Some people ask “Am I " },
            { text: "normal?”", weight: 700 },
            { text: " or “Is this it?” most days. Then they stop." },
          ]}
        />
      </V4EvidenceProvider>
    );
    expect(container).toHaveTextContent(
      "Some people ask “Am I normal?” or “Is this it?” most days. How do you know? Then they stop."
    );
  });

  it("stands before the words a paywall blurs, when the sentence runs on into them", () => {
    const { container } = render(
      <V4EvidenceProvider entries={[madeUp("one", "summary", "Some people ask")]}>
        <V4Runs
          runs={[
            { text: "Some people ask why" },
            { text: " it is like this. Then they stop.", veiled: true },
          ]}
        />
      </V4EvidenceProvider>
    );
    expect(container).toHaveTextContent(
      "Some people ask why How do you know? it is like this. Then they stop."
    );
  });

  it("takes the focus into the window, and gives it back to the button however it is closed", async () => {
    plant(madeUp("one", "typical_beliefs", await firstBelief()));
    const user = userEvent.setup();
    await open("plan=full_report&evidence=1");
    const [button] = buttons();

    const ways: Record<string, (sheet: HTMLElement) => unknown> = {
      // What Escape sends an open <dialog>, and Android's Back.
      escape: (sheet) => fireEvent(sheet, new Event("cancel", { cancelable: true })),
      close: (sheet) => user.click(within(sheet).getByRole("button", { name: "Close" })),
      outside: (sheet) => user.click(sheet.querySelector(".report-share-modal__viewport")!),
      back: () => act(() => window.history.back()),
    };
    for (const [way, close] of Object.entries(ways)) {
      await user.click(button!);
      const sheet = screen.getByRole("dialog");
      expect(sheet, way).toContainElement(document.activeElement as HTMLElement);
      expect(document.body.style.position, way).toBe("fixed");

      await close(sheet);
      await vi.waitFor(() => expect(screen.queryByRole("dialog"), way).toBeNull());
      expect(button, way).toHaveFocus();
      expect(document.body.style.position, way).toBe("");
    }
  });

  it("stands behind every study a buyer is sent, in every chapter", async () => {
    const report = await previewReport("plan=full_report");
    plant(...designedStudies(report), ...cardStudies(report));
    await open("plan=full_report&evidence=1");
    await openCards(userEvent.setup());
    const drawn = buttons().map((button) => button.getAttribute("aria-label"));
    expect(EVIDENCE.length).toBeGreaterThan(100);
    expect(
      EVIDENCE.filter(({ claim }) => !drawn.includes(`How do you know? ${claim}`)).map((s) => s.id)
    ).toEqual([]);
  });

  it.each([".rv4-fold.is-folded", ".rv4-summary.is-collapsed"])(
    "opens %s once the focus is on a button its peek leaves out, and on no other",
    async (closed) => {
      // jsdom lays nothing out: every passage runs past its peek here, the fade over its last
      // lines starts 100px down, and `end` is where the button's own line ends.
      let end = 90;
      vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(9_999);
      const { getBoundingClientRect } = Element.prototype;
      vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (
        this: Element
      ) {
        if (this.matches(".rv4-evidence")) return { bottom: end } as DOMRect;
        if (this.matches('[class$="__fade"]')) return { top: 100 } as DOMRect;
        return getBoundingClientRect.call(this);
      });
      plant(...designedStudies(await previewReport("plan=full_report")));
      const fold = (await open("plan=full_report&evidence=1")).querySelector(closed)!;
      const button = fold.querySelector<HTMLElement>(".rv4-evidence")!;

      act(() => button.focus());
      expect(fold.matches(closed)).toBe(true);
      act(() => button.blur());
      end = 110;
      act(() => button.focus());
      expect(fold.matches(closed)).toBe(false);
    }
  );

  it("stands nowhere in the copy a locked reader sees blurred", async () => {
    plant(...designedStudies(await previewReport("plan=")));
    const container = await open("plan=&evidence=1");
    await openCards(userEvent.setup());
    expect(buttons().length).toBeGreaterThan(20);
    expect(container.querySelectorAll("[inert] .rv4-evidence")).toHaveLength(0);
  });

  it("keeps the plans pop-up waiting while a reader has a study open", async () => {
    plant(madeUp("one", "typical_beliefs", await firstBelief()));
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      await open("evidence=1");
      fireEvent.click(buttons()[0]!);
      act(() => void vi.advanceTimersByTime(5_000));
      expect(screen.getByRole("dialog")).toHaveTextContent("A made-up study.");

      fireEvent.click(screen.getByRole("button", { name: "Close" }));
      act(() => void vi.advanceTimersByTime(1_600));
      expect(screen.getByRole("dialog")).toHaveClass("report-pricing-modal__dialog");
    } finally {
      vi.useRealTimers();
    }
  });

  it("is not there while the switch is off", async () => {
    plant(madeUp("one", "typical_beliefs", await firstBelief()));
    await open("plan=full_report");
    expect(buttons()).toEqual([]);
  });

  it("counts a window opened and a paper followed, in PostHog and in our own table", async () => {
    plant(madeUp("one", "typical_beliefs", await firstBelief()));
    const capture = vi.spyOn(posthog, "capture");
    const user = userEvent.setup();
    await open("plan=full_report&evidence=1");
    // The page says whose report it shows as it counts the view: a preview's is nobody's.
    await vi.waitFor(() =>
      expect(capture).toHaveBeenCalledWith("report_viewed", expect.anything())
    );
    setReportSubmissionContext(42);
    document.cookie = "__csrf=made-up; path=/";

    await user.click(buttons()[0]!);
    expect(screen.getByRole("dialog")).toHaveTextContent("A made-up study. Journal of Examples.");
    const paper = screen.getByRole("link", { name: /^Read the paper/ });
    // jsdom can't open a tab.
    paper.addEventListener("click", (event) => event.preventDefault());
    await user.click(paper);

    const events = ["report_evidence_opened", "report_evidence_paper_opened"];
    const study = { evidence_id: "one", section_id: "typical_beliefs" };
    expect(capture.mock.calls.filter(([name]) => events.includes(name))).toEqual(
      events.map((name) => [name, expect.objectContaining(study)])
    );
    expect(stored.filter((row) => events.includes(row.event_type))).toEqual(
      events.map((name) => ({ event_type: name, submission_id: 42, metadata: study }))
    );
  });
});
