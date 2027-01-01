"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type FC,
  type ReactNode,
} from "react";
import { trackReportListen } from "@features/analytics/client";

/**
 * "Listen to your report": "Listen · 2 min" at the head of a chapter that has a recording, which
 * turns into a small player in its place. It knows no chapter by name: the payload says which
 * ones this reader may hear (server/chapterAudio.ts).
 *
 * People listen with others around. The lock screen and the headphones' display get "Your
 * report" and "LoveIQ", never the archetype or the chapter.
 */

export interface V4Listening {
  /** The archetype on screen, whose chapters these are. */
  archetype: string;
  /** The chapters with a recording, by section id: its length in seconds. */
  chapters: Readonly<Record<string, number>>;
  /** Where the recordings are asked for. The section id completes it. */
  address: string;
}

/** What ReportPage found to listen to, under V4 only (through V4ReadingTimesProvider). */
export const V4ListenContext = createContext<V4Listening | null>(null);

const BACK_SECONDS = 15;
/** Long enough for a slow connection to get the first of a recording. */
const GIVE_UP_MS = 20_000;
const FAILED = "The recording didn’t load.";

/** The recording played last. Starting another pauses it, so one is heard at a time. */
let latest: HTMLAudioElement | null = null;

const clock = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

/** Seconds of the recording heard so far, each counted once: the stretches the browser played. */
const heard = ({ played }: HTMLAudioElement) => {
  let seconds = 0;
  for (let i = 0; i < played.length; i += 1) seconds += played.end(i) - played.start(i);
  return Math.round(seconds);
};

/** Without its address it stops, and asks for nothing more. */
const letGo = (audio: HTMLAudioElement | null) => {
  audio?.removeAttribute("src");
  audio?.load();
};

const Icon: FC<{ children: ReactNode }> = ({ children }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true">
    {children}
  </svg>
);
const PLAY = (
  <path d="M8.5 6v12l9.5-6z" fill="currentColor" strokeWidth="2" strokeLinejoin="round" />
);
const PAUSE = <path d="M9 6.5v11M15 6.5v11" strokeWidth="3" strokeLinecap="round" />;
/** An arrow that turns back: with a 15 in it for the jump, bare for another try. */
const TURN_BACK = (
  <>
    <path d="M12 4.5a8 8 0 1 1-7.4 5" strokeWidth="1.75" strokeLinecap="round" />
    <path d="M12 2v5L8.75 4.5z" fill="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
  </>
);

interface PlayerProps {
  src: string;
  sectionId: string;
  archetype: string;
  /** In seconds. */
  length: number;
}

const Player: FC<PlayerProps> = ({ src, sectionId, archetype, length }) => {
  const [phase, setPhase] = useState<"offer" | "loading" | "playing" | "paused" | "failed">(
    "offer"
  );
  const [position, setPosition] = useState(0);
  /** Made at the first tap, so nothing loads before it. Kept off the page: its address holds
   * the link's token, and a session replay records the page. */
  const audioRef = useRef<HTMLAudioElement | null>(null);
  /** This listen has begun: its start was reported, so its pauses and its end count. */
  const begun = useRef(false);
  /** Seconds heard before a failure. Loading the file again empties the browser's own list. */
  const heardBefore = useRef(0);

  const report = useCallback(
    (name: Parameters<typeof trackReportListen>[0]) => {
      const audio = audioRef.current;
      if (!audio) return;
      trackReportListen(name, {
        section_id: sectionId,
        archetype,
        length,
        position: Math.round(audio.currentTime),
        seconds_heard: heardBefore.current + heard(audio),
      });
    },
    [sectionId, archetype, length]
  );

  useEffect(() => {
    const leave = () => {
      const audio = audioRef.current;
      if (begun.current && audio && !audio.paused && !audio.error) report("report_listen_left");
    };
    window.addEventListener("pagehide", leave);
    return () => {
      window.removeEventListener("pagehide", leave);
      leave();
      letGo(audioRef.current);
    };
  }, [report]);

  const fail = useCallback(() => {
    setPhase("failed");
    report("report_listen_failed");
    if (audioRef.current) heardBefore.current += heard(audioRef.current);
  }, [report]);

  // Safari asks for a piece it can't get again and again, and never calls it an error.
  useEffect(() => {
    if (phase !== "loading") return;
    const timer = setTimeout(() => {
      fail();
      letGo(audioRef.current);
    }, GIVE_UP_MS);
    return () => clearTimeout(timer);
  }, [phase, fail]);

  const open = () => {
    const audio = new Audio(src);
    audio.addEventListener("playing", () => {
      setPhase("playing");
      if (begun.current) return;
      begun.current = true;
      report("report_listen_started");
    });
    audio.addEventListener("waiting", () => setPhase("loading"));
    audio.addEventListener("timeupdate", () => {
      // Loading the file again sends one too, from 0. The place is kept for when it's back.
      if (audio.readyState) setPosition(audio.currentTime);
    });
    audio.addEventListener("pause", () => {
      // The end pauses it as well, right before "ended".
      if (audio.ended) return;
      setPhase("paused");
      if (begun.current) report("report_listen_paused");
    });
    audio.addEventListener("ended", () => {
      setPhase("offer");
      setPosition(0);
      report("report_listen_finished");
      begun.current = false;
    });
    audio.addEventListener("error", fail);
    return audio;
  };

  const running = phase === "playing" || phase === "loading";
  const toggle = () => {
    const audio = (audioRef.current ??= open());
    if (running) {
      audio.pause();
      return;
    }
    if (phase === "failed") {
      const resume = () => {
        audio.currentTime = position;
      };
      audio.addEventListener("loadedmetadata", resume, { once: true });
      audio.src = src;
    }
    if (latest !== audio) latest?.pause();
    latest = audio;
    // Never taken back: without it the lock screen falls back on the page's own title.
    if ("mediaSession" in navigator && window.MediaMetadata) {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: "Your report",
        artist: "LoveIQ",
      });
    }
    // 3: enough is there to go on at once, so "Loading…" would only flash.
    setPhase(audio.readyState < 3 ? "loading" : "playing");
    audio.play().catch(() => {
      // The browser wants one more tap. A file that can't be had says so itself ("error").
      if (!audio.error) setPhase((now) => (now === "loading" ? "paused" : now));
    });
  };

  const jumpBack = () => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.currentTime = Math.max(0, audio.currentTime - BACK_SECONDS);
    setPosition(audio.currentTime);
    report("report_listen_rewound");
  };

  const started = running || phase === "paused";
  const words = (
    <span className="rv4-listen__words">
      <span className="rv4-listen__line">
        {phase === "offer" ? (
          <span>
            Listen <span aria-hidden="true">·</span> {Math.max(1, Math.round(length / 60))} min
          </span>
        ) : null}
        {phase === "failed" ? <span aria-hidden="true">{FAILED}</span> : null}
        {started ? (
          <>
            {phase === "loading" ? (
              <span>Loading…</span>
            ) : (
              <span>
                {clock(position)}
                <span className="sr-only"> of </span>
              </span>
            )}
            <span className="rv4-listen__track" aria-hidden="true">
              <span style={{ transform: `scaleX(${Math.min(1, position / length)})` }} />
            </span>
            <span>{clock(length)}</span>
          </>
        ) : null}
      </span>{" "}
      <span className="rv4-listen__note">
        {phase === "failed" ? "Try again" : "Read by an AI voice"}
      </span>
    </span>
  );

  return (
    <div
      className={`rv4-listen${phase === "failed" ? " is-failed" : ""}`}
      role="group"
      aria-label="Listen to this chapter"
    >
      <button
        type="button"
        className="rv4-listen__play"
        aria-label={started ? (running ? "Pause" : "Play") : undefined}
        onClick={toggle}
      >
        <span className="rv4-listen__disc">
          <Icon>{running ? PAUSE : phase === "failed" ? TURN_BACK : PLAY}</Icon>
        </span>
        {started ? null : words}
      </button>
      {started ? (
        <>
          {words}
          <button
            type="button"
            className="rv4-listen__back"
            aria-label={`Back ${BACK_SECONDS} seconds`}
            onClick={jumpBack}
          >
            <Icon>
              {TURN_BACK}
              <text x="12" y="15.5" textAnchor="middle" fill="currentColor" stroke="none">
                {BACK_SECONDS}
              </text>
            </Icon>
          </button>
        </>
      ) : null}
      <span role="status" className="sr-only">
        {phase === "failed" ? FAILED : ""}
      </span>
    </div>
  );
};

/** Nothing at all for a chapter without a recording this reader may hear. */
const V4Listen: FC<{ sectionId?: string }> = ({ sectionId }) => {
  const listening = useContext(V4ListenContext);
  const length = sectionId && listening?.chapters[sectionId];
  if (!listening || !sectionId || !length) return null;
  const src = `${listening.address}&sectionId=${sectionId}`;
  return (
    <Player
      key={src}
      src={src}
      sectionId={sectionId}
      archetype={listening.archetype}
      length={length}
    />
  );
};

export default V4Listen;
