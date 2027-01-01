import type { ReactNode } from "react";

/** One practice stage's card (PracticeStages). */
export interface StageCard {
  kicker: string;
  title: string;
  body?: string;
  count: string;
  when: string;
}

/** The practices' section: on the landing page, and on the guide's paywall. */
export interface StagesCopy {
  title: string;
  /** The title's second half, in the brand gradient. */
  grad: string;
  cards: readonly StageCard[];
  note: string;
}

/** A practice on the roadmap card: its icon as an SVG's children. */
export interface RoadmapChip {
  name: string;
  time: string;
  icon: ReactNode;
}

export interface FaqOffer {
  price: string;
  guaranteeDays: number;
  /** The specialist finder is promised only where the guide shows it. */
  specialists: boolean;
}

/**
 * One guide's landing page (GuideLanding), in the page's order: everything the two pages don't
 * share. The guide's name, price and included list come from features/guide-purchase.
 */
export interface LandingCopy {
  title: ReactNode;
  lede: ReactNode;
  faces: readonly string[];
  /** Beside the faces: who else wants this. */
  proof: ReactNode;
  theory: { claim: ReactNode; paragraphs: readonly string[] };
  roadmap: {
    weeks: readonly string[];
    stages: ReadonlyArray<{ name: string; chips: readonly RoadmapChip[] }>;
  };
  /** Mira's card in the hero's deck, for a guide that comes with her. */
  mira?: true;
  stats: {
    title: readonly [string, string];
    /** `word`: the value is a word, not a number, and is drawn smaller. */
    rows: ReadonlyArray<{ value: string; text: string; word?: true }>;
    source: string;
  };
  feel: { title: string; name: ReactNode; turn: ReactNode; lines: readonly string[] };
  inside: ReadonlyArray<{ title: string; body: string }>;
  stages: StagesCopy;
  voices: {
    title: ReactNode;
    items: ReadonlyArray<{ quote: ReactNode; who: string; context: string }>;
  };
  science: ReadonlyArray<{ title: string; body: string }>;
  books: ReadonlyArray<{ src: string; alt: string }>;
  quote: ReactNode;
  offer: { title: ReactNode; pitch: string; includedLabel: string };
  /** The practice page blurred under the lock. */
  preview: {
    kicker: string;
    name: string;
    tags: readonly [string, string, string];
    desc: string;
    when: string;
    lock: string;
  };
  faq: (offer: FaqOffer) => ReadonlyArray<{ q: string; a: string }>;
  help: ReactNode;
  final: { title: ReactNode; lede: string };
}
