"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { HEADER } from "@features/guides/content/body-confidence";
import { LoveIQMark, LoveIQWordmark } from "@shared/ui/branding/LoveIQBrand";
import { useShareRate } from "./share-rate";

/** Where a section counts as the one being read: its top has passed this far down the window. */
const READING_LINE = 140;

/**
 * The guide's header: the wordmark, "Guide contents" (a menu of its sections in three groups,
 * marking the one being read) and the way to the practices. On phones the practices link gives
 * way to a share button and the menu's button shortens to "Contents". Escape closes the menu and
 * gives its button the focus back. While the specialists are hidden, so is their link.
 */
export function GuideHeader({
  copy,
  sections,
  specialists,
}: {
  copy: typeof HEADER;
  sections: Array<[string, string]>;
  specialists: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [cur, setCur] = useState(-1);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const share = useShareRate();

  useEffect(() => {
    const onScroll = () => {
      let at = -1;
      sections.forEach(([id], i) => {
        const el = document.getElementById(id);
        if (el && el.getBoundingClientRect().top < READING_LINE) at = i;
      });
      setCur(at);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    const first = window.requestAnimationFrame(onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.cancelAnimationFrame(first);
    };
  }, [sections]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      toggleRef.current?.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  const groups = copy.groups
    .map((g) => ({
      ...g,
      items: g.items.filter((i) => specialists || sections[i]?.[0] !== "experts"),
    }))
    .filter((g) => g.items.length > 0);

  return (
    <header className="sticky top-0 z-50 border-b border-ap-line bg-[rgba(255,255,255,0.94)] backdrop-blur-[10px]">
      <div className="wrap relative flex flex-wrap items-center justify-between gap-[12px] py-[12px] max-[640px]:flex-nowrap max-[640px]:py-[10px]">
        {/*
          Mark, 3 Dec: the logo always leads to the main homepage, and it is the standard logo,
          drawn as the landing page's bar draws it. It keeps its size whatever Mira's text size.
        */}
        <Link className="flex items-center gap-[8px] min-h-[40px] no-underline" href="/">
          <LoveIQMark className="h-7 w-8 shrink-0" width={32} height={28} priority />
          <LoveIQWordmark className="text-[20px] [--mira-fs:1]" loveClassName="text-ap-ink" />
        </Link>
        <nav
          aria-label={copy.navLabel}
          className="flex items-center gap-[12px] max-[640px]:gap-[8px]"
        >
          <button
            type="button"
            onClick={share.toggleShare}
            aria-label={copy.share}
            aria-expanded={share.shareOpen}
            aria-controls="guide-share-sheet"
            className="hidden max-[640px]:inline-flex flex-none w-[44px] h-[44px] p-0 rounded-full border-0 bg-ap-lilac items-center justify-center"
          >
            <svg
              aria-hidden="true"
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="#6b5b95"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <circle cx="18" cy="5" r="3" />
              <circle cx="6" cy="12" r="3" />
              <circle cx="18" cy="19" r="3" />
              <path d="M8.6 13.5l6.8 4M15.4 6.5l-6.8 4" />
            </svg>
          </button>
          <button
            ref={toggleRef}
            type="button"
            onClick={() => setOpen((o) => !o)}
            aria-expanded={open}
            aria-controls="guide-map"
            className="inline-flex items-center gap-[8px] min-h-[40px] py-[8px] px-[16px] rounded-full border-0 bg-ap-lilac text-ap-ink text-[14px] font-bold"
          >
            <svg
              aria-hidden="true"
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="#6b5b95"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="flex-none"
            >
              <path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />
            </svg>
            <span className="max-[640px]:hidden">{copy.contents}</span>
            {/* Under 360px (an iPhone SE, 200% zoom) the bar has room for the icon only. */}
            <span className="hidden max-[640px]:inline max-[360px]:sr-only">
              {copy.contentsShort}
            </span>
            <svg
              aria-hidden="true"
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="#161021"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className={`motion-safe:transition-transform motion-safe:duration-200 ${open ? "rotate-180" : ""}`}
            >
              <path d="m6 9 6 6 6-6" />
            </svg>
          </button>
          <a
            href="#practices"
            className="inline-flex items-center gap-[8px] py-[10px] px-[18px] rounded-full bg-ap-ink text-white text-[14px] font-bold no-underline max-[640px]:hidden"
          >
            {copy.start}
            <svg
              aria-hidden="true"
              width="15"
              height="15"
              viewBox="0 0 24 24"
              fill="none"
              stroke="#ffffff"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="flex-none"
            >
              <path d="M5 12h14M13 6l6 6-6 6" />
            </svg>
          </a>
        </nav>
        {open ? (
          <div
            id="guide-map"
            className={`gmap absolute left-[32px] right-[32px] top-[calc(100%+8px)] z-[60] p-[20px] rounded-[24px] bg-white border border-[#ece6f5] shadow-[0_30px_60px_-24px_rgba(22,16,33,0.35)] grid gap-[12px] max-[900px]:grid-cols-1 max-[900px]:left-[16px] max-[900px]:right-[16px] ${
              groups.length === 3
                ? "grid-cols-[repeat(3,minmax(0,1fr))]"
                : "grid-cols-[repeat(2,minmax(0,1fr))]"
            }`}
          >
            {groups.map((g) => (
              <div
                key={g.title}
                className="p-[20px] rounded-[20px] flex flex-col gap-[4px]"
                style={{ background: g.bg }}
              >
                <span
                  className="text-[12px] font-extrabold tracking-[.08em] uppercase pb-[6px]"
                  style={{ color: g.ink }}
                >
                  {g.title}
                </span>
                {g.items.map((i) => {
                  const [id, label] = sections[i]!;
                  const here = i === cur;
                  return (
                    <a
                      key={id}
                      href={`#${id}`}
                      onClick={() => setOpen(false)}
                      aria-current={here ? "location" : undefined}
                      className={`flex items-center gap-[10px] py-[8px] px-[10px] mx-[-10px] rounded-[12px] text-ap-ink text-[15px] no-underline hover:!bg-white ${
                        here ? "bg-white font-extrabold" : "bg-transparent font-semibold"
                      }`}
                    >
                      <span className="flex-1">{label}</span>
                      <span
                        aria-hidden="true"
                        className="text-[11px] font-extrabold tracking-[.04em]"
                        style={{ color: g.ink }}
                      >
                        {here ? copy.here : ""}
                      </span>
                    </a>
                  );
                })}
              </div>
            ))}
          </div>
        ) : null}
      </div>
    </header>
  );
}
