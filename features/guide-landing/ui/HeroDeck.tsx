"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

/** How often the deck turns by itself, as on Mark's board. */
export const DECK_TURN_MS = 4500;

const TABS = ["The theory", "Your roadmap", "Ask Mira"] as const;
const KINDS = ["theory", "roadmap", "mira"] as const;

/**
 * Where each card sits, by its distance from the front: the board's fanned deck (front, behind to
 * the right, behind to the left).
 */
const FAN = [
  { x: 0, y: 0, turn: 0, z: 3, opacity: 1 },
  { x: 90, y: 18, turn: 5, z: 2, opacity: 0.35 },
  { x: -90, y: 18, turn: -5, z: 1, opacity: 0.35 },
] as const;

interface DeckState {
  front: number;
  /** Brings card `k` to the front and stops the deck turning by itself. */
  go: (k: number) => void;
  stop: () => void;
}

const DeckContext = createContext<DeckState | null>(null);

function useDeck(): DeckState {
  const deck = useContext(DeckContext);
  if (!deck) throw new Error("The hero's deck needs its DeckProvider");
  return deck;
}

function prefersReducedMotion(): boolean {
  try {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
}

/**
 * The hero's state: which card of the preview deck is in front. Shared by the deck, its tabs and
 * the hero's "Meet Mira first" button. The deck turns every 4.5 seconds until a reader picks a
 * card, or never for a reader who asks for less motion.
 */
export function DeckProvider({ children }: { children: ReactNode }) {
  const [front, setFront] = useState(0);
  const timer = useRef<number | null>(null);

  const stop = useCallback(() => {
    if (timer.current === null) return;
    window.clearInterval(timer.current);
    timer.current = null;
  }, []);

  useEffect(() => {
    if (prefersReducedMotion()) return;
    timer.current = window.setInterval(() => setFront((i) => (i + 1) % 3), DECK_TURN_MS);
    return stop;
  }, [stop]);

  const go = useCallback(
    (k: number) => {
      stop();
      setFront(k);
    },
    [stop]
  );

  const value = useMemo(() => ({ front, go, stop }), [front, go, stop]);
  return <DeckContext.Provider value={value}>{children}</DeckContext.Provider>;
}

/** The hero's second button: shows Mira's card. */
export function MeetMiraButton({ children }: { children: ReactNode }) {
  const { go } = useDeck();
  return (
    <button type="button" className="glp-ghost" onClick={() => go(2)}>
      {children}
    </button>
  );
}

/**
 * The three preview cards, fanned, and the tabs under them. The cards' words come from the server
 * as `cards`. Only the front card reaches the keyboard and screen readers; focus in the deck or on
 * its tabs stops it turning, so neither a link nor a tab a reader is on changes under them.
 */
export function Deck({ cards }: { cards: readonly [ReactNode, ReactNode, ReactNode] }) {
  const { front, go, stop } = useDeck();
  return (
    <>
      <div className="glp-deck" onFocusCapture={stop}>
        {cards.map((card, k) => {
          const away = (((k - front) % 3) + 3) % 3;
          const fan = FAN[away] ?? FAN[0];
          const behind = away !== 0;
          return (
            <div
              key={KINDS[k]}
              data-deck-card=""
              className={`glp-card glp-card--${KINDS[k]}`}
              style={{
                transform: `translate(${fan.x}px, ${fan.y}px) rotate(${fan.turn}deg)`,
                zIndex: fan.z,
              }}
              aria-hidden={behind || undefined}
              inert={behind || undefined}
            >
              <div className="glp-card__fade" style={{ opacity: fan.opacity }}>
                {card}
              </div>
            </div>
          );
        })}
      </div>
      <div role="group" aria-label="Preview the guide" className="glp-tabs" onFocusCapture={stop}>
        {TABS.map((label, k) => (
          <button
            key={label}
            type="button"
            className={`glp-tab glp-tab--${KINDS[k]}`}
            aria-pressed={k === front}
            onClick={() => go(k)}
          >
            {label}
          </button>
        ))}
      </div>
    </>
  );
}
