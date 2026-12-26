// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";

const mockTrack = vi.hoisted(() => vi.fn());
vi.mock("@features/analytics/client", () => ({ trackReportListen: mockTrack }));

import V3Chapter, { V4ModeProvider } from "@features/report/ui/v3/V3Chapter";
import V4Chapter from "@features/report/ui/v3/V4Chapter";
import { V4ReadingTimesProvider } from "@features/report/ui/v3/V4ChapterHead";
import V4Listen, { type V4Listening } from "@features/report/ui/v3/V4Listen";
import V4SummaryChapter from "@features/report/ui/v3/V4SummaryChapter";

/**
 * "Listen · 2 min" at a chapter's head and the small player it turns into. The recordings, the
 * chapters' names and the browser's audio are made up; what a reader sees, hears about and can
 * press is not.
 */

const LISTENING: V4Listening = {
  archetype: "Spark Seeker",
  chapters: { a_chapter: 131, another_chapter: 65 },
  address: "/api/report/audio?token=made-up&archetype=spark-seeker",
};

/** The browser's audio, as far as the player uses it. It plays only as far as a test says. */
class FakeAudio extends EventTarget {
  paused = true;
  ended = false;
  currentTime = 0;
  readyState = 0;
  error: object | null = null;
  /** Whether the file can be had, or never comes at all. */
  static reachable: boolean | "never" = true;
  #src: string;
  /** The stretch played since the file was last loaded. */
  #from: number | null = null;
  #to = 0;

  constructor(src: string) {
    super();
    this.#src = src;
    files.push(this);
  }
  get src() {
    return this.#src;
  }
  /** An address given again loads it again, as in browsers. */
  set src(address: string) {
    this.#src = address;
    this.load();
  }
  get played() {
    return { length: 1, start: () => this.#from ?? 0, end: () => this.#to };
  }
  say(type: string) {
    this.dispatchEvent(new Event(type));
  }
  play() {
    lockScreenAtPlay = navigator.mediaSession.metadata;
    this.paused = false;
    this.ended = false;
    if (FakeAudio.reachable === "never") return new Promise<void>(() => undefined);
    queueMicrotask(() => {
      if (this.paused) return;
      if (!FakeAudio.reachable) return this.fail();
      if (!this.readyState) {
        this.readyState = 4;
        this.say("loadedmetadata");
      }
      this.say("playing");
    });
    return FakeAudio.reachable ? Promise.resolve() : Promise.reject(new Error("NotSupported"));
  }
  pause() {
    if (this.paused) return;
    this.paused = true;
    this.say("pause");
  }
  /** The file can't be had, or no more of it. The browser doesn't call that a pause. */
  fail() {
    this.error = {};
    this.say("error");
  }
  load() {
    this.error = null;
    this.#from = null;
    this.#to = 0;
    this.readyState = 0;
    this.currentTime = 0;
    this.paused = true;
    this.say("timeupdate");
  }
  removeAttribute() {
    this.#src = "";
  }
  /** Plays on to this second. */
  reach(second: number) {
    this.#from ??= this.currentTime;
    this.currentTime = second;
    this.#to = Math.max(this.#to, second);
    this.say("timeupdate");
  }
  /** As browsers end a recording: they pause it, then say it ended. */
  finish(second: number) {
    this.reach(second);
    this.paused = true;
    this.ended = true;
    this.say("pause");
    this.say("ended");
  }
}
let files: FakeAudio[];
let lockScreenAtPlay: unknown;

const page = (children: ReactNode, listening: V4Listening | null = LISTENING) =>
  render(
    <V4ReadingTimesProvider value={null} listening={listening}>
      {children}
    </V4ReadingTimesProvider>
  );
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const tap = async (name: string | RegExp) => {
  await act(async () => void fireEvent.click(button(name)));
};
const now = async (what: () => void) => {
  await act(async () => what());
};
const LISTEN = /^Listen 2 min Read by an AI voice$/;
/** What was reported, by event, with the fields that matter to the case at hand. */
const reported = () => mockTrack.mock.calls.map(([name]) => name);

beforeEach(() => {
  files = [];
  lockScreenAtPlay = undefined;
  FakeAudio.reachable = true;
  mockTrack.mockClear();
  vi.stubGlobal("Audio", FakeAudio);
  vi.stubGlobal(
    "MediaMetadata",
    class {
      constructor(init: object) {
        Object.assign(this, init);
      }
    }
  );
  Object.defineProperty(navigator, "mediaSession", {
    configurable: true,
    value: { metadata: null },
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the offer", () => {
  it("is drawn only for a chapter that has a recording", () => {
    const { container, rerender } = page(<V4Listen sectionId="a_chapter" />, null);
    expect(container.innerHTML).toBe("");
    rerender(
      <V4ReadingTimesProvider value={null} listening={LISTENING}>
        <V4Listen sectionId="a_silent_chapter" />
        <V4Listen sectionId={undefined} />
      </V4ReadingTimesProvider>
    );
    expect(container.innerHTML).toBe("");
  });

  it("says how long it is and who reads, and asks for nothing until it's tapped", async () => {
    const { container } = page(<V4Listen sectionId="a_chapter" />);
    expect(button(LISTEN)).toBeTruthy();
    expect(container.textContent).toContain("Listen · 2 min");
    expect(files).toEqual([]);
    expect(container.querySelector("audio")).toBeNull();

    await tap(LISTEN);
    expect(files.map(({ src }) => src)).toEqual([`${LISTENING.address}&sectionId=a_chapter`]);
    // The link's token is in that address: it never reaches the page a replay records.
    expect(container.innerHTML).not.toContain("made-up");
  });

  it("never says less than a minute", () => {
    page(<V4Listen sectionId="a_chapter" />, {
      ...LISTENING,
      chapters: { ...LISTENING.chapters, a_chapter: 20 },
    });
    expect(button(/^Listen 1 min/)).toBeTruthy();
  });
});

describe("where it stands", () => {
  const row = { id: "a_chapter", number: "1.1", title: "A Chapter" };
  const summary = { paragraphs: [[{ text: "Copy." }]], closer: null } as never;

  it.each([
    ["a chapter", <V4Chapter key="1" title="A Chapter" sectionId="a_chapter" />],
    [
      "a chapter that is always open",
      <V4Chapter key="2" title="A Chapter" sectionId="a_chapter" collapsible={false} />,
    ],
    [
      "a chapter around a section of Report 2.0",
      <V4ModeProvider key="3">
        <V3Chapter chapter={row} sectionId="a_chapter">
          Body.
        </V3Chapter>
      </V4ModeProvider>,
    ],
    ["the Summary", <V4SummaryChapter key="4" archetype="Spark Seeker" summary={summary} />],
  ])("right under the head of %s, outside the button that opens it", (_, chapter) => {
    const chapters = { a_chapter: 131, summary: 131 };
    page(chapter, { ...LISTENING, chapters });
    const group = screen.getByRole("group", { name: "Listen to this chapter" });
    expect(group.previousElementSibling!.matches("button, .rv4-chapter__head, h2")).toBe(true);
    expect(group.closest("button, [hidden], [inert]")).toBeNull();
  });
});

describe("the player", () => {
  it("takes the button's place, keeps the focus, and shows how far it is and how long", async () => {
    const { container } = page(<V4Listen sectionId="a_chapter" />);
    button(LISTEN).focus();
    act(() => void fireEvent.click(button(LISTEN)));
    expect(container.textContent).toContain("Loading…");
    await now(() => undefined);
    expect(container.textContent).not.toContain("Loading…");
    expect(document.activeElement).toBe(button("Pause"));

    await now(() => files[0]!.reach(72.6));
    expect(container.textContent).toContain("1:12 of 2:11");
    expect(container.textContent).toContain("Read by an AI voice");
    await now(() => files[0]!.say("waiting"));
    expect(container.textContent).toContain("Loading…");
  });

  it("pauses, and goes on from the same place", async () => {
    page(<V4Listen sectionId="a_chapter" />);
    await tap(LISTEN);
    await now(() => files[0]!.reach(30));
    await tap("Pause");
    expect(files[0]!.paused).toBe(true);
    await tap("Play");
    expect(files).toHaveLength(1);
    expect(files[0]!.paused).toBe(false);
    expect(files[0]!.currentTime).toBe(30);
  });

  it("jumps back 15 seconds, and no further than the start", async () => {
    const { container } = page(<V4Listen sectionId="a_chapter" />);
    await tap(LISTEN);
    await now(() => files[0]!.reach(40));
    await tap("Back 15 seconds");
    expect(files[0]!.currentTime).toBe(25);
    expect(container.textContent).toContain("0:25 of 2:11");
    await tap("Back 15 seconds");
    await tap("Back 15 seconds");
    expect(files[0]!.currentTime).toBe(0);
  });

  it("is the Listen button again once the recording has ended, and plays it from the start", async () => {
    page(<V4Listen sectionId="a_chapter" />);
    await tap(LISTEN);
    await now(() => files[0]!.finish(131));
    await tap(LISTEN);
    expect(files).toHaveLength(1);
    expect(files[0]!.paused).toBe(false);
    expect(screen.getByRole("group")).toHaveTextContent(/^0:00 of 2:11/);
  });

  it("plays one recording at a time", async () => {
    page(
      <>
        <V4Listen sectionId="a_chapter" />
        <V4Listen sectionId="another_chapter" />
      </>
    );
    await tap(LISTEN);
    await tap(/^Listen 1 min/);
    expect(files.map(({ paused }) => paused)).toEqual([true, false]);
    await tap("Play");
    expect(files.map(({ paused }) => paused)).toEqual([false, true]);
  });

  it("stops when its chapter leaves the page, and lets go of the file", async () => {
    const { unmount } = page(<V4Listen sectionId="a_chapter" />);
    await tap(LISTEN);
    unmount();
    expect(files[0]).toMatchObject({ paused: true, src: "" });
  });
});

describe("a recording that doesn't load", () => {
  it("says so, and tries again from where it was", async () => {
    const { container } = page(<V4Listen sectionId="a_chapter" />);
    await tap(LISTEN);
    await now(() => files[0]!.reach(50));
    await now(() => files[0]!.fail());
    expect(screen.getByRole("status").textContent).toBe("The recording didn’t load.");
    expect(container.textContent).not.toContain("Loading…");

    FakeAudio.reachable = false;
    await tap("Try again");
    expect(button("Try again")).toBeTruthy();
    FakeAudio.reachable = true;
    await tap("Try again");
    expect(screen.getByRole("status").textContent).toBe("");
    expect(files[0]!.currentTime).toBe(50);
    expect(button("Pause")).toBeTruthy();
  });

  // Safari asks for a piece it can't get again and again, and never calls it an error.
  it("gives up on a file that never comes, asks no more for it, and can try again", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    FakeAudio.reachable = "never";
    page(<V4Listen sectionId="a_chapter" />);
    await tap(LISTEN);
    await now(() => vi.advanceTimersByTime(19_000));
    expect(screen.getByRole("status").textContent).toBe("");
    await now(() => vi.advanceTimersByTime(1_000));
    expect(screen.getByRole("status").textContent).toBe("The recording didn’t load.");
    expect(files[0]).toMatchObject({ paused: true, src: "" });
    expect(reported()).toEqual(["report_listen_failed"]);

    FakeAudio.reachable = true;
    await tap("Try again");
    expect(files[0]!.src).toContain("sectionId=a_chapter");
    expect(button("Pause")).toBeTruthy();
    await now(() => vi.advanceTimersByTime(20_000));
    expect(button("Pause")).toBeTruthy();
  });

  it("offers Play when the browser won't start it by itself", async () => {
    page(<V4Listen sectionId="a_chapter" />);
    vi.spyOn(FakeAudio.prototype, "play").mockRejectedValueOnce(new Error("NotAllowed"));
    await tap(LISTEN);
    expect(button("Play")).toBeTruthy();
  });
});

describe("a phone lying next to others", () => {
  it('shows "Your report" and "LoveIQ" on its lock screen, and nothing else', async () => {
    page(<V4Listen sectionId="a_chapter" />);
    await tap(LISTEN);
    expect(lockScreenAtPlay).toEqual({ title: "Your report", artist: "LoveIQ" });
    // Still so once it's over: without it the lock screen falls back on the page's own title.
    await now(() => files[0]!.finish(131));
    expect(navigator.mediaSession.metadata).toEqual({ title: "Your report", artist: "LoveIQ" });
  });

  it("plays in a browser that has no such display", async () => {
    vi.stubGlobal("MediaMetadata", undefined);
    page(<V4Listen sectionId="a_chapter" />);
    await tap(LISTEN);
    expect(files[0]!.paused).toBe(false);
  });
});

describe("what is counted", () => {
  const CHAPTER = { section_id: "a_chapter", archetype: "Spark Seeker", length: 131 };

  it("a start, a pause, a jump back and the end, with the seconds heard", async () => {
    page(<V4Listen sectionId="a_chapter" />);
    await tap(LISTEN);
    await now(() => files[0]!.reach(40.4));
    await tap("Back 15 seconds");
    await tap("Pause");
    await tap("Play");
    await now(() => files[0]!.finish(131));
    expect(mockTrack.mock.calls).toEqual([
      ["report_listen_started", { ...CHAPTER, position: 0, seconds_heard: 0 }],
      ["report_listen_rewound", { ...CHAPTER, position: 25, seconds_heard: 40 }],
      ["report_listen_paused", { ...CHAPTER, position: 25, seconds_heard: 40 }],
      ["report_listen_finished", { ...CHAPTER, position: 131, seconds_heard: 131 }],
    ]);
  });

  it("a second listen as a second start", async () => {
    page(<V4Listen sectionId="a_chapter" />);
    await tap(LISTEN);
    await now(() => files[0]!.finish(131));
    await tap(LISTEN);
    expect(reported()).toEqual([
      "report_listen_started",
      "report_listen_finished",
      "report_listen_started",
    ]);
  });

  it("a file that didn't load, and no start or pause for it", async () => {
    FakeAudio.reachable = false;
    page(<V4Listen sectionId="a_chapter" />);
    await tap(LISTEN);
    expect(reported()).toEqual(["report_listen_failed"]);
  });

  it("nothing for a tap taken back before a second was heard", async () => {
    page(<V4Listen sectionId="a_chapter" />);
    act(() => void fireEvent.click(button(LISTEN)));
    act(() => void fireEvent.click(button("Pause")));
    expect(reported()).toEqual([]);
  });

  it("the seconds heard when the page goes while it plays, and only then", async () => {
    const { unmount } = page(<V4Listen sectionId="a_chapter" />);
    window.dispatchEvent(new Event("pagehide"));
    expect(reported()).toEqual([]);
    await tap(LISTEN);
    await now(() => files[0]!.reach(12.9));
    window.dispatchEvent(new Event("pagehide"));
    expect(mockTrack).toHaveBeenLastCalledWith("report_listen_left", {
      ...CHAPTER,
      position: 13,
      seconds_heard: 13,
    });
    await tap("Pause");
    unmount();
    expect(reported()).toEqual([
      "report_listen_started",
      "report_listen_left",
      "report_listen_paused",
    ]);
  });

  it("a failure in the middle once, not again as the page goes", async () => {
    page(<V4Listen sectionId="a_chapter" />);
    await tap(LISTEN);
    await now(() => files[0]!.reach(20));
    await now(() => files[0]!.fail());
    window.dispatchEvent(new Event("pagehide"));
    expect(mockTrack.mock.calls.slice(1)).toEqual([
      ["report_listen_failed", { ...CHAPTER, position: 20, seconds_heard: 20 }],
    ]);
  });

  it("the seconds heard before a failure too, once it plays again", async () => {
    page(<V4Listen sectionId="a_chapter" />);
    await tap(LISTEN);
    await now(() => files[0]!.reach(20));
    await now(() => files[0]!.fail());
    await tap("Try again");
    await now(() => files[0]!.reach(25));
    await tap("Pause");
    expect(mockTrack.mock.lastCall).toEqual([
      "report_listen_paused",
      { ...CHAPTER, position: 25, seconds_heard: 25 },
    ]);
  });

  it("the seconds heard when the chapter leaves the page while it plays", async () => {
    const { unmount } = page(<V4Listen sectionId="a_chapter" />);
    await tap(LISTEN);
    await now(() => files[0]!.reach(20));
    unmount();
    expect(reported()).toEqual(["report_listen_started", "report_listen_left"]);
  });
});
