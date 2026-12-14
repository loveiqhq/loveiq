"use client";

import Image from "next/image";
import { Marquee } from "../Marquee";
import { usePublicReviews } from "./PublicReviews";

/**
 * Real reviews under Mira's welcome, signed out: the four people the LoveIQ report's paywall
 * quoted (PaywallTestimonials.tsx, gone with Pricing 3.0 in ebe6ffbf4; the landing's
 * WTestimonials.tsx still shows them), in their own words, with their own photos. They reviewed
 * the LoveIQ report, and their own words say so; the cards carry no tags (Eman, 2 Dec 2026: "use
 * those we had back in the day … also remove pause button from them", "no need for tags"). They step
 * aside for Mira's own reviews (PublicReviews.tsx) once enough people have rated her. The row
 * glides (Marquee.tsx) and stops while a pointer rests on it or it has focus (a tap on phones),
 * and stays still for anyone who asks for less motion.
 */
const REVIEWS: Array<{ name: string; photo: string; quote: Array<string | [string]> }> = [
  {
    name: "Dorian",
    photo: "/testimonials/dorian.jpg",
    quote: [
      "The ",
      ["results are extensive and spot-on"],
      ", without the test being too long. I got to know myself better, and it will help my partner understand me better as well.",
    ],
  },
  {
    name: "Philipp",
    photo: "/testimonials/philipp.jpg",
    quote: [
      "I’d never really explored my sexuality or the patterns behind it before. I already learned a lot just from taking the test, but the ",
      ["insights in the full report were truly eye-opening. Absolutely worth it."],
    ],
  },
  {
    name: "Richard",
    photo: "/testimonials/richard.jpg",
    quote: [
      "The results were ",
      ["more insightful than I expected"],
      ". It connected dots between emotional triggers and communication styles I hadn’t noticed before. Solid UX, too.",
    ],
  },
  {
    name: "Marija",
    photo: "/testimonials/marija.jpg",
    quote: [
      "Unlocking my report was ",
      ["one of the best investments made for my sexuality"],
      ". It is shockingly precise.",
    ],
  },
];

export function ReportReviews({ place }: { place: "under" | "foot" }) {
  // Mira's own reviews, once there are enough of them, take this place (PublicReviews.tsx).
  // Not while that is still being asked (undefined), so these never flash beside hers.
  const own = usePublicReviews();
  if (own !== null) return null;
  return (
    <Marquee
      label="Reviews of the LoveIQ report"
      seconds={48}
      list
      pauseButton={false}
      rowClassName="flex shrink-0 snap-x gap-3 py-1 pr-3"
      className={`shrink-0 motion-safe:animate-mira-in [@media(max-height:480px)]:hidden ${place === "under" ? "-mx-5 w-[calc(100%+40px)] px-5 pt-2 sm:hidden" : "mx-auto w-full max-w-[760px] px-6 pb-1 pt-3 max-sm:hidden [@media(max-height:740px)]:hidden"}`}
      render={(copy) =>
        REVIEWS.map((r) => (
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
                className="text-[11px] leading-none text-[#e8551f]"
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
            </div>
          </li>
        ))
      }
    />
  );
}
