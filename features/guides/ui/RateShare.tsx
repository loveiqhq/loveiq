"use client";
import { useEffect, useRef, type ReactNode, type RefObject } from "react";
import type { RATE, SHARE } from "@features/guides/content/body-confidence";
import { fill } from "./fill";
import { useShareRate } from "./share-rate";
import { PHONE } from "./useSwipeTrack";

function Svg({
  size,
  stroke,
  width = 1.8,
  children,
}: {
  size: number;
  stroke: string;
  width?: number;
  children: ReactNode;
}) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={stroke}
      strokeWidth={width}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {children}
    </svg>
  );
}
const WHATSAPP = <path d="M21 12a9 9 0 0 1-13.5 7.8L3 21l1.2-4.4A9 9 0 1 1 21 12z" />;
const MAIL = (
  <>
    <rect x="3" y="5" width="18" height="14" rx="2" />
    <path d="M3 7l9 6 9-6" />
  </>
);
const LINK = (
  <>
    <path d="M10 14a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1" />
    <path d="M14 10a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1" />
  </>
);
const SHARE_ICON = (
  <>
    <circle cx="18" cy="5" r="3" />
    <circle cx="6" cy="12" r="3" />
    <circle cx="18" cy="19" r="3" />
    <path d="M8.6 13.5l6.8 4M15.4 6.5l-6.8 4" />
  </>
);

/** The share links' addresses: WhatsApp and an email, each with the guide's address. */
function useLinks(share: typeof SHARE) {
  const { url } = useShareRate();
  const at = url();
  return {
    wa: `https://wa.me/?text=${encodeURIComponent(share.waText + at)}`,
    mail: `mailto:?subject=${encodeURIComponent(share.mailSubject)}&body=${encodeURIComponent(share.mailBody + at)}`,
  };
}

/** Five stars; the reader's rating and those under it are orange. */
function StarButtons({ star, size }: { star: string; size: "bar" | "phone" }) {
  const { rating, rate } = useShareRate();
  return [1, 2, 3, 4, 5].map((n) => (
    <button
      key={n}
      type="button"
      onClick={() => rate(n)}
      aria-label={fill(star, { n })}
      aria-pressed={rating === n}
      className={`p-0 border-0 bg-transparent leading-none ${
        size === "bar" ? "w-[30px] h-[30px] text-[22px]" : "w-[48px] h-[48px] text-[34px]"
      } ${n <= rating ? "text-[#fe6839]" : "text-[#d9d5df]"}`}
    >
      ★
    </button>
  ));
}

const ROW =
  "flex items-center gap-[10px] min-h-[44px] px-[14px] border border-ap-line rounded-[14px] text-ap-ink text-[14px] font-semibold no-underline";

/**
 * Wider screens: a bar at the foot of the window to rate the guide and share it; sharing opens
 * a small panel above it. (Phones rate in RatePhone and share in ShareSheet.)
 */
export function FloatingActions({ rate, share }: { rate: typeof RATE; share: typeof SHARE }) {
  const s = useShareRate();
  return (
    <div className="fixed left-1/2 bottom-[20px] -translate-x-1/2 z-[60] max-w-[calc(100vw-32px)] max-[640px]:hidden">
      <div className="flex flex-wrap justify-center items-center gap-[14px] py-[8px] pr-[8px] pl-[18px] rounded-full bg-[rgba(255,255,255,0.96)] border border-ap-line shadow-[0_22px_54px_-20px_rgba(103,60,120,0.45)] backdrop-blur-[10px]">
        <div role="group" aria-label={rate.label} className="flex items-center gap-[6px]">
          <span aria-live="polite" className="text-[13px] text-ap-muted">
            {s.rating ? rate.thanks : rate.label}
          </span>
          <StarButtons star={rate.star} size="bar" />
        </div>
        <button
          type="button"
          onClick={s.toggleShare}
          aria-expanded={s.shareOpen}
          aria-controls="guide-share"
          className="inline-flex items-center gap-[8px] min-h-[40px] px-[16px] border-0 rounded-full bg-black text-white text-[14px] font-bold"
        >
          <Svg size={16} stroke="currentColor" width={2}>
            {SHARE_ICON}
          </Svg>
          {share.open}
        </button>
      </div>
      {/* Drawn above the bar, but after it in the page, so Tab goes from the button into it. */}
      {s.shareOpen ? <SharePanel share={share} /> : null}
    </div>
  );
}

/**
 * The share panel above the bar. As drawn, the panel and its two links size their content box
 * (their padding and border come on top: 358px wide, links 46px high); the copy button doesn't.
 */
function SharePanel({ share }: { share: typeof SHARE }) {
  const s = useShareRate();
  const links = useLinks(share);
  return (
    <div
      id="guide-share"
      className="absolute left-1/2 bottom-[calc(100%+10px)] -translate-x-1/2 w-[320px] max-w-[calc(100vw-32px)] box-content bg-white border border-ap-line rounded-[20px] p-[18px] flex flex-col gap-[12px] shadow-[0_22px_54px_-20px_rgba(103,60,120,0.3)]"
    >
      <div className="font-serif text-[18px] font-medium text-ap-ink">{share.title}</div>
      <p className="m-0 text-[13px] leading-[1.55] text-ap-body">{share.text}</p>
      <a
        className={`${ROW} box-content`}
        href={links.wa}
        target="_blank"
        rel="noopener noreferrer"
        onClick={() => s.shared("whatsapp")}
      >
        <Svg size={18} stroke="#2e7d5b">
          {WHATSAPP}
        </Svg>
        {share.whatsapp}
      </a>
      <a className={`${ROW} box-content`} href={links.mail} onClick={() => s.shared("email")}>
        <Svg size={18} stroke="#795fc8">
          {MAIL}
        </Svg>
        {share.email}
      </a>
      <button type="button" className={`${ROW} bg-white text-left`} onClick={s.copyLink}>
        <Svg size={18} stroke="#c2410c">
          {LINK}
        </Svg>
        {s.copied ? share.copied : share.copy}
      </button>
    </div>
  );
}

/** Phones: "Was this guide helpful?", the stars, and the way to share it. */
export function RatePhone({ copy, share }: { copy: typeof RATE; share: typeof SHARE }) {
  const s = useShareRate();
  return (
    <section aria-label={copy.label} className="hidden max-[640px]:block bg-white pt-0 pb-[56px]">
      <div className="wrap">
        <div className="rounded-[24px] bg-ap-lilac py-[28px] px-[20px] flex flex-col items-center gap-[12px] text-center">
          <h2 className="m-0 font-serif text-[26px] font-medium leading-[1.25] text-ap-ink">
            {copy.phoneTitle}
          </h2>
          <div role="group" aria-label={copy.label} className="flex gap-[2px]">
            <StarButtons star={copy.star} size="phone" />
          </div>
          <span aria-live="polite" className="text-[14px] text-ap-muted">
            {s.rating ? copy.phoneThanks : copy.phoneNote}
          </span>
          <button
            type="button"
            onClick={s.toggleShare}
            aria-expanded={s.shareOpen}
            aria-controls="guide-share-sheet"
            className="mt-[6px] inline-flex items-center justify-center gap-[10px] min-h-[50px] px-[24px] rounded-full border-0 bg-ap-ink text-white text-[15px] font-bold"
          >
            <Svg size={18} stroke="#ffffff" width={2}>
              {SHARE_ICON}
            </Svg>
            {share.open}
          </button>
        </div>
      </div>
    </section>
  );
}

const TILE =
  "flex flex-col items-center justify-center gap-[8px] min-h-[96px] py-[12px] px-[6px] box-border rounded-[18px] border border-ap-line bg-white text-ap-ink text-[14px] font-bold no-underline text-center";
const TILE_ICON = "w-[48px] h-[48px] rounded-full inline-flex items-center justify-center";

/**
 * Phones: the share sheet, rising from the foot of the screen over a dimmed page. A modal dialog:
 * it takes focus (its close button), the page behind it is inert and holds still while it shows,
 * and it gives focus back as it closes, by its buttons, its backdrop or Escape.
 */
export function ShareSheet({ copy }: { copy: typeof SHARE }) {
  const s = useShareRate();
  const closeRef = useRef<HTMLButtonElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (s.shareOpen) closeRef.current?.focus();
  }, [s.shareOpen]);
  useHoldPage(boxRef, s.shareOpen);
  if (!s.shareOpen) return null;
  return (
    <div ref={boxRef} className="hidden max-[640px]:flex fixed inset-0 z-[80] flex-col justify-end">
      <button
        type="button"
        onClick={s.closeShare}
        aria-label={copy.closeSheet}
        className="flex-[1_1_auto] border-0 p-0 bg-[rgba(22,16,33,0.45)]"
      />
      <SheetBody copy={copy} closeRef={closeRef} />
    </div>
  );
}

/**
 * While the sheet shows, everything else on the page is inert and holds still, so focus, taps and
 * a screen reader stay in it, as its aria-modal says. The same state opens the wider screens'
 * panel, which is no dialog, so this follows the width the sheet shows at (PHONE), turn by turn.
 */
function useHoldPage(box: RefObject<HTMLElement | null>, open: boolean) {
  useEffect(() => {
    const el = box.current;
    const phone = window.matchMedia?.(PHONE);
    if (!open || !el || !phone) return;
    let release: (() => void) | null = null;
    const follow = () => {
      release?.();
      release = phone.matches ? holdPage(el) : null;
    };
    follow();
    phone.addEventListener("change", follow);
    return () => {
      phone.removeEventListener("change", follow);
      release?.();
    };
  }, [box, open]);
}

/**
 * Makes every other part of the page inert (each level's other children, up to <body>) and stops
 * it scrolling. Returns the undo, which leaves alone whatever was inert already.
 */
function holdPage(el: HTMLElement): () => void {
  const held: Element[] = [];
  let node = el;
  while (node !== document.body && node.parentElement) {
    for (const other of node.parentElement.children) {
      if (other === node || other.hasAttribute("inert")) continue;
      other.setAttribute("inert", "");
      held.push(other);
    }
    node = node.parentElement;
  }
  const root = document.documentElement;
  const overflow = root.style.overflow;
  root.style.overflow = "hidden";
  return () => {
    for (const other of held) other.removeAttribute("inert");
    root.style.overflow = overflow;
  };
}

function SheetBody({
  copy,
  closeRef,
}: {
  copy: typeof SHARE;
  closeRef: React.RefObject<HTMLButtonElement | null>;
}) {
  const s = useShareRate();
  const links = useLinks(copy);
  return (
    <div
      id="guide-share-sheet"
      role="dialog"
      aria-modal="true"
      aria-label={copy.sheet}
      className="bg-white rounded-t-[24px] pt-[10px] px-[20px] pb-[28px] flex flex-col gap-[14px] shadow-[0_-20px_50px_-20px_rgba(22,16,33,0.4)]"
    >
      <span aria-hidden="true" className="self-center w-[40px] h-[4px] rounded-full bg-[#e0dbe8]" />
      <div className="flex justify-between items-start gap-[12px]">
        <span className="font-serif text-[22px] font-medium leading-[1.25] text-ap-ink">
          {copy.title}
        </span>
        <button
          ref={closeRef}
          type="button"
          onClick={s.closeShare}
          aria-label={copy.close}
          className="flex-none w-[40px] h-[40px] p-0 rounded-full border-0 bg-ap-ground inline-flex items-center justify-center"
        >
          <Svg size={18} stroke="#161021" width={2}>
            <path d="M18 6 6 18M6 6l12 12" />
          </Svg>
        </button>
      </div>
      <p className="m-0 text-[15px] leading-[1.55] text-ap-body">{copy.text}</p>
      <div className="grid grid-cols-3 gap-[10px]">
        <a
          className={TILE}
          href={links.wa}
          target="_blank"
          rel="noopener noreferrer"
          onClick={() => s.shared("whatsapp")}
        >
          <span className={`${TILE_ICON} bg-[#e7f4ee]`}>
            <Svg size={22} stroke="#2e7d5b">
              {WHATSAPP}
            </Svg>
          </span>
          {copy.whatsapp}
        </a>
        <a className={TILE} href={links.mail} onClick={() => s.shared("email")}>
          <span className={`${TILE_ICON} bg-ap-lilac`}>
            <Svg size={22} stroke="#795fc8">
              {MAIL}
            </Svg>
          </span>
          {copy.email}
        </a>
        <button type="button" className={TILE} onClick={s.copyLink}>
          <span className={`${TILE_ICON} bg-[#fff1ea]`}>
            <Svg size={22} stroke="#c2410c">
              {LINK}
            </Svg>
          </span>
          {s.copied ? copy.copied : copy.copy}
        </button>
      </div>
    </div>
  );
}
