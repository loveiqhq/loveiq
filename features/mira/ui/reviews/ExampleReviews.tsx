"use client";

import Image from "next/image";
import { Marquee } from "../Marquee";
import { usePublicReviews } from "./PublicReviews";

/**
 * Example reviews under Mira's welcome, signed out (Hana's final board, 1 Dec 2026; Eman: "They are
 * invented reviews with faces and five stars its fine do it"). Every card says Example, so none
 * reads as a real person's review. They step aside for the real ones (PublicReviews.tsx) once
 * enough people have rated Mira. The row glides (Marquee.tsx: it pauses on hover, focus or its
 * Pause button, and stays still for anyone who asks for less motion).
 */
const EXAMPLES: Array<{ name: string; photo: string; quote: Array<string | [string]> }> = [
  {
    name: "Elena",
    photo: "/images/mira/reviews/elena.jpg",
    quote: [
      "For years I only felt okay with the lights off. ",
      ["Two weeks of Mira’s 2-minute exercises"],
      " and ",
      ["I left them on"],
      ".",
    ],
  },
  {
    name: "Jonas",
    photo: "/images/mira/reviews/jonas.jpg",
    quote: [
      "I typed what I’d never told anyone. ",
      ["Mira didn’t flinch"],
      ", and ",
      ["for the first time it felt normal"],
      ".",
    ],
  },
  {
    name: "Nora",
    photo: "/images/mira/reviews/nora.jpg",
    quote: [
      "I used to watch myself during sex. ",
      ["Mira gave that habit a name"],
      ", and then ",
      ["a way out of it"],
      ".",
    ],
  },
  {
    name: "Mei",
    photo: "/images/mira/reviews/mei.jpg",
    quote: [
      "I couldn’t explain why I froze when my partner touched me. ",
      ["Mira helped me find the words"],
      ", and ",
      ["we finally talked about it"],
      ".",
    ],
  },
];

export function ExampleReviews({ place }: { place: "under" | "foot" }) {
  // The real ones, once there are enough of them, take this place (PublicReviews.tsx).
  // Not while that is still being asked (undefined), so an example never flashes beside a real one.
  const real = usePublicReviews();
  if (real !== null) return null;
  return (
    <Marquee
      label="Example reviews"
      seconds={48}
      list
      rowClassName="flex shrink-0 snap-x gap-3 py-1 pr-3"
      className={`shrink-0 motion-safe:animate-mira-in [@media(max-height:480px)]:hidden ${place === "under" ? "-mx-5 w-[calc(100%+40px)] px-5 pt-2 sm:hidden" : "mx-auto w-full max-w-[760px] px-6 pb-1 pt-3 max-sm:hidden"}`}
      render={(copy) =>
        EXAMPLES.map((r) => (
          <li
            key={(copy ? "copy-" : "") + r.name}
            className="flex w-[280px] shrink-0 snap-start items-start gap-3 rounded-[18px] border border-ap-line bg-white/90 p-3.5 text-left sm:w-[320px]"
          >
            <div className="flex w-[64px] shrink-0 flex-col items-center gap-1">
              <Image
                src={r.photo}
                alt=""
                width={32}
                height={32}
                unoptimized
                className="h-8 w-8 rounded-full object-cover"
              />
              <span className="text-[12px] text-ap-body">{r.name}</span>
              <span
                role="img"
                aria-label="5 out of 5 stars"
                className="text-[11px] leading-none text-ap-orange"
              >
                ★★★★★
              </span>
            </div>
            <div className="min-w-0">
              <p className="font-serif text-[13px] italic leading-snug text-ap-body">
                “
                {r.quote.map((part, i) =>
                  typeof part === "string" ? (
                    part
                  ) : (
                    <b key={i} className="font-semibold text-ap-ink">
                      {part[0]}
                    </b>
                  )
                )}
                ”
              </p>
              <span className="mt-1.5 inline-block rounded-full bg-ap-ground px-2 py-0.5 text-[11px] text-ap-muted">
                Example
              </span>
            </div>
          </li>
        ))
      }
    />
  );
}
