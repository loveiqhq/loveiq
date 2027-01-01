"use client";
import Image from "next/image";
import { useId, useRef, useState, useSyncExternalStore, type KeyboardEvent } from "react";
import type { LIBRARY_COPY } from "@features/guides/content/body-confidence";
import type {
  LIBRARY,
  LIBRARY_TABS,
  LibraryItem,
  Paper,
} from "@features/guides/content/body-confidence-lists";
import { fill } from "./fill";
import { GRAD, LINK, ROUND_BTN, TAG } from "./styles";
import { trackGuide } from "./track";
import { useScrollTabStop } from "./useScrollTabStop";

type TabId = (typeof LIBRARY_TABS)[number]["id"];

/** The tags the board colours ("Start here" warm, "Free" and "Course" green); the rest are lilac. */
const TAG_COLOURS: Record<string, string> = {
  "Start here": "bg-[#fff1ea] text-[#b2452a]",
  Free: "bg-[#e7f4ee] text-[#24654a]",
  Course: "bg-[#e7f4ee] text-[#24654a]",
};
const TAG_LILAC = "bg-ap-lilac text-ap-plum";

/** Cards in view on wider screens; the next one peeks in, faded. */
const VIEW = 3;
/** From this width down the cards swipe, as the board's `.libc` does. */
const SWIPE = "(max-width: 720px)";

/** The letters on a person's or a show's tile: "Dr. Lori Brotto" is "LB". */
export function initials(title: string): string {
  return title
    .replace(/^Dr\. /, "")
    .split(/\s+/)
    .filter((word) => /^[A-Za-z]/.test(word))
    .slice(0, 2)
    .map((word) => word[0])
    .join("")
    .toUpperCase();
}

/** Whether `query` matches; false on the server and wherever the browser can't tell. */
function useMatches(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const list = window.matchMedia?.(query);
      list?.addEventListener("change", onChange);
      return () => list?.removeEventListener("change", onChange);
    },
    () => window.matchMedia?.(query).matches ?? false,
    () => false
  );
}

const ARROW = "M5 12h14M13 6l6 6-6 6";
const ARROW_BACK = "M19 12H5M11 6l-6 6 6 6";

function Arrow({ d, size, stroke }: { d: string; size: number; stroke: string }) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={stroke}
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={d} />
    </svg>
  );
}

/**
 * "More recommendations": the resources by type, as tabs (one tab stop; the arrow keys, Home and
 * End move between them). Books, podcasts, talks and people show as cards, three at a time on
 * wider screens, stepping one card per click; from 720px down they swipe. Research shows the
 * papers the guide leans on. Counts a type picked and a resource opened (ids and numbers only).
 */
export function LibraryBrowse({
  copy,
  items,
  tabs,
  papers,
  skip,
}: {
  copy: Pick<
    typeof LIBRARY_COPY,
    | "tabsLabel"
    | "bestFor"
    | "cover"
    | "goTo"
    | "bigNext"
    | "prev"
    | "next"
    | "showing"
    | "dot"
    | "research"
  >;
  items: typeof LIBRARY;
  tabs: typeof LIBRARY_TABS;
  papers: Paper[];
  /** The top 3 books, drawn above: the books here start after them. */
  skip: number;
}) {
  const [tab, setTab] = useState<TabId>("books");
  const [pos, setPos] = useState(0);
  const swipe = useMatches(SWIPE);
  const id = useId();
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const strip = useRef<HTMLDivElement>(null);
  useScrollTabStop(strip);

  const list: LibraryItem[] =
    tab === "research" ? [] : tab === "books" ? items.books.slice(skip) : items[tab];
  const n = list.length;
  const max = Math.max(0, n - VIEW);
  const at = Math.min(pos, max);
  const count = (t: TabId) =>
    t === "research" ? papers.length : t === "books" ? items.books.length - skip : items[t].length;
  const go = (p: number) => setPos(Math.max(0, Math.min(max, p)));

  /** A type picked: it opens at its first card (as the board's does, even the one open). */
  const pick = (t: TabId) => {
    setPos(0);
    if (t === tab) return;
    setTab(t);
    trackGuide("resource_tab", t);
  };
  const onKey = (e: KeyboardEvent<HTMLButtonElement>, k: number) => {
    const last = tabs.length - 1;
    const to =
      e.key === "ArrowRight"
        ? (k + 1) % tabs.length
        : e.key === "ArrowLeft"
          ? (k + last) % tabs.length
          : e.key === "Home"
            ? 0
            : e.key === "End"
              ? last
              : -1;
    if (to < 0) return;
    e.preventDefault();
    pick(tabs[to]!.id);
    tabRefs.current[to]?.focus();
  };

  return (
    <div id="lib-browse" className="flex flex-col gap-[20px]">
      <div
        role="tablist"
        aria-label={copy.tabsLabel}
        className="m-libtabs flex flex-wrap gap-[8px]"
      >
        {tabs.map((t, k) => {
          const on = t.id === tab;
          return (
            <button
              key={t.id}
              ref={(el) => {
                tabRefs.current[k] = el;
              }}
              type="button"
              role="tab"
              id={`${id}-${t.id}`}
              aria-selected={on}
              aria-controls={`${id}-panel`}
              tabIndex={on ? 0 : -1}
              onClick={() => pick(t.id)}
              onKeyDown={(e) => onKey(e, k)}
              className={`inline-flex items-center gap-[8px] min-h-[44px] py-[10px] px-[18px] rounded-full border text-[14px] font-semibold ${
                on ? "border-ap-ink bg-ap-ink text-white" : "border-ap-line bg-white text-ap-body"
              }`}
            >
              {t.label} <span className="text-[12px] font-bold opacity-75">{count(t.id)}</span>
            </button>
          );
        })}
      </div>

      <div role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-${tab}`} tabIndex={0}>
        {tab === "research" ? (
          <div className="flex flex-col gap-[12px]">
            <p className="m-0 text-[15px] leading-[1.6] text-ap-body max-w-[720px]">
              {copy.research}
            </p>
            <div className="border border-ap-line rounded-[24px] overflow-hidden">
              {papers.map((p, k) => (
                <div key={p.title} className="trow border-b border-ap-line">
                  <div className="py-[18px] px-[24px] bg-ap-ground flex flex-col gap-[4px]">
                    <div className="font-bold text-[15px] text-ap-ink">{p.authors}</div>
                    <div className="text-[13px] text-ap-muted">{p.journal}</div>
                  </div>
                  <div className="py-[18px] px-[24px] flex flex-col gap-[4px]">
                    <div className="font-serif italic text-[16px] text-ap-ink">
                      {p.doi ? (
                        <a
                          className={LINK}
                          href={`https://doi.org/${p.doi}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={() => trackGuide("resource_click", `research-${k + 1}`)}
                        >
                          {p.title}
                        </a>
                      ) : (
                        p.title
                      )}
                    </div>
                    <div className="text-[14px] leading-[1.6] text-ap-body">{p.found}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-[14px]">
            <div
              ref={strip}
              className="libc relative overflow-hidden p-[2px] m-[-2px]"
              tabIndex={0}
            >
              <div
                className="libc-track flex gap-[16px] items-stretch motion-safe:[transition:transform_.45s_cubic-bezier(.2,.7,.2,1)]"
                style={{ transform: `translateX(calc(${-at} * ((100% - 48px) / 3.5 + 16px)))` }}
              >
                {list.map((b, k) => {
                  const inView = swipe || (k >= at && k < at + VIEW);
                  const number = (tab === "books" ? skip : 0) + k + 1;
                  return (
                    <article
                      key={`${tab}-${b.title}`}
                      inert={!inView}
                      className={`flex-[0_0_calc((100%-48px)/3.5)] min-w-0 box-border flex flex-col gap-[16px] p-[24px] rounded-[22px] border border-ap-line bg-white motion-safe:[transition:opacity_.35s] ${
                        inView ? "opacity-100" : "opacity-40"
                      }`}
                    >
                      {b.cover ? (
                        <Image
                          className="flex-none w-[96px] h-[144px] object-cover rounded-[6px] bg-ap-track shadow-[0_6px_14px_-6px_rgba(20,15,33,0.35)]"
                          src={b.cover}
                          alt={fill(copy.cover, { title: b.title })}
                          width={96}
                          height={144}
                        />
                      ) : null}
                      {tab === "books" && !b.cover ? (
                        <div
                          aria-hidden="true"
                          className="flex-none w-[96px] h-[144px] box-border p-[8px] rounded-[6px] bg-ap-ink flex items-end font-serif text-[11px] leading-[1.25] text-[#f5f1ff] shadow-[0_6px_14px_-6px_rgba(20,15,33,0.35)]"
                        >
                          {b.title}
                        </div>
                      ) : null}
                      {tab !== "books" ? (
                        <div
                          aria-hidden="true"
                          className={`flex-none w-[52px] h-[52px] rounded-[14px] ${GRAD} flex items-center justify-center font-extrabold text-[16px] text-white`}
                        >
                          {initials(b.title)}
                        </div>
                      ) : null}
                      <div className="flex-1 min-w-0 flex flex-col gap-[6px]">
                        <div className="flex flex-wrap items-center gap-[8px]">
                          <span className={`${TAG} ${TAG_COLOURS[b.tag] ?? TAG_LILAC}`}>
                            {b.tag}
                          </span>
                          <span className="text-[12px] text-ap-muted">{b.meta}</span>
                        </div>
                        <span className="font-serif text-[20px] font-medium leading-[1.3] text-ap-ink">
                          {b.title}
                        </span>
                        <div className="text-[13px] text-ap-muted">{b.by}</div>
                        <p className="mt-[2px] mb-0 mx-0 text-[15px] leading-[1.6] text-ap-body">
                          {b.why}
                        </p>
                        <div className="text-[13px] leading-[1.5] text-ap-ink">
                          <b>{copy.bestFor}</b> {b.best}
                        </div>
                        {b.url ? (
                          <a
                            className={`self-start text-[14px] font-bold ${LINK}`}
                            href={b.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={() => trackGuide("resource_click", `${tab}-${number}`)}
                          >
                            {fill(copy.goTo, { label: b.urlLabel ?? "" })}
                          </a>
                        ) : null}
                      </div>
                    </article>
                  );
                })}
              </div>
              {at < max ? (
                <button
                  type="button"
                  className="libc-big absolute top-1/2 right-[calc((100%-48px)/14-32px)] mt-[-32px] w-[64px] h-[64px] rounded-full border-0 bg-ap-ink inline-flex items-center justify-center shadow-[0_14px_30px_-12px_rgba(22,16,33,0.6)]"
                  onClick={() => go(at + 1)}
                  aria-label={copy.bigNext}
                >
                  <Arrow d={ARROW} size={26} stroke="#ffffff" />
                </button>
              ) : null}
            </div>
            <div className="libc-nav flex items-center justify-center gap-[16px] pt-[6px]">
              <button
                type="button"
                className={`${ROUND_BTN} w-[44px] h-[44px] ${at === 0 ? "opacity-35" : ""}`}
                onClick={() => go(at - 1)}
                aria-label={copy.prev}
                aria-disabled={at === 0 || undefined}
              >
                <Arrow d={ARROW_BACK} size={18} stroke="#161021" />
              </button>
              <div
                role="group"
                aria-label={fill(copy.showing, { from: at + 1, to: Math.min(at + VIEW, n), n })}
                className="flex items-center gap-[6px]"
              >
                {Array.from({ length: max + 1 }, (_, k) => (
                  <button
                    key={k}
                    type="button"
                    className="w-[24px] h-[24px] p-0 border-0 bg-transparent inline-flex items-center justify-center"
                    onClick={() => go(k)}
                    aria-label={fill(copy.dot, { from: k + 1, to: Math.min(k + VIEW, n) })}
                    aria-current={k === at ? "step" : undefined}
                  >
                    <span
                      className={`block h-[8px] rounded-full motion-safe:[transition:width_.25s,background_.25s] ${
                        k === at ? `w-[28px] ${GRAD}` : "w-[8px] bg-[#d8d3dc]"
                      }`}
                    />
                  </button>
                ))}
              </div>
              <button
                type="button"
                className={`${ROUND_BTN} w-[44px] h-[44px] ${at === max ? "opacity-35" : ""}`}
                onClick={() => go(at + 1)}
                aria-label={copy.next}
                aria-disabled={at === max || undefined}
              >
                <Arrow d={ARROW} size={18} stroke="#161021" />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
