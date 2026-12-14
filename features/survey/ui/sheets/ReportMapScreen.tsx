"use client";

import { useId, useLayoutEffect, useRef, type CSSProperties, type FC } from "react";
import { lightMapRowKind, type LightMapOffer } from "@features/report/logic/lightReportMap";
import { REPORT_MAP_COPY } from "@features/survey/surveySheetsCopy";
import {
  WIZARD_CHAPTER_COUNT,
  WIZARD_DRAWER,
  WIZARD_PART_COUNT,
} from "@features/survey/ui/wizard/wizardContent";
import SurveyNav from "../SurveyNav";
import SurveyProgress from "../SurveyProgress";
import SurveySheetShell, { useSheetPress, type SheetDismissVia } from "./SurveySheetShell";
import { GradientText, order } from "./parts";

/**
 * How each chapter reads on a map of the Light Report offer (Mark's board F2): one list with the
 * pre-report wizard's map and the report's own menu (lightReportMap.ts).
 */
export const mapRowKind = lightMapRowKind;

/**
 * Choose your price opens the chapters the EUR 1.99 page opened, the Core Archetype among them
 * (Mark's "How to read your report", 8 Dec 2026): the map draws the `price` offer's rows, each
 * with a price tag where it showed the amount.
 */
const MAP_OFFER: LightMapOffer = "price";

/**
 * Hana's board (11 Dec 2026) draws the card at 214px and shows it at 169px on a phone (0.7872).
 * A phone under 375px, narrower than her board, keeps the 156px the map had there before (0.729):
 * the legend beside it needs that width, its "You choose the price" pill being 147px. From 640px
 * Mark's review drew it larger, at 1.2 (12 Nov: "I can hardly read the chapter overview… Can we
 * make that bigger? Maybe the user might even have to scroll"). On a laptop that made the screen
 * scroll, and the scroll box cut the card's shadow at its left edge (Mark, 9 Dec: "It is
 * scrollable and then the shadow cuts off on the left of the element").
 *
 * Two columns then fitted laptops at a larger size (9 Dec), but at the sync on 10 Dec Mark asked
 * for the element as production had it, all its chapters in one column, not scrollable, with the
 * shadow as it is. So from 640px the map keeps the board's one column and takes the height under
 * the heading, up to 1.2 and down to 0.46, where its 10px chapter names are drawn at 4.6px: as
 * small as the report wizard draws the same list on a short window (7px names at its floor of
 * 0.65, mapZoom in WizardReportMap.tsx). Measured 10 Dec: 0.90 on a 1080p screen, 0.70 on a
 * 13-inch laptop, 0.52 at 1366x650; only a window under about 600px tall scrolls, and it draws
 * no scroll bar (see the region below). A screen 500px tall or less (a phone on its side)
 * scrolls at 1.2 with its legend held, as production did. The desktop's zoom is set in
 * --map-zoom, which only the desktop class reads.
 *
 * The card is scaled with a transform, as Hana's board draws it, not with CSS zoom: real iOS
 * Safari does not shrink text under zoom (an iPhone 17e on iOS 18.7, 13 Dec 2026). In a card
 * drawn at 0.7872 its 10px chapter names stayed 10px, five were cut with "…" and four part
 * labels took two lines, where Chrome, Firefox and Playwright's WebKit cut one name. A transform
 * scales the text with the card everywhere. It leaves the card's layout box as it was, so the
 * box around the card takes the drawn size: 214px and the card's own height (--map-h, measured
 * below), each times --map-s.
 */
const MAP_SCALE_CLASS =
  "[--map-s:0.7872] [@media(max-width:374px)]:[--map-s:0.729] sm:[--map-s:var(--map-zoom,1.2)]";
/** From 640px, the 48px under the card, inside its scale, that keep its shadow whole. */
const SHADOW_ROOM = 48;
/**
 * Hana's card is set in Plus Jakarta Sans, as the wizard's map is (WizardReportMap.tsx). Its
 * featured chapters are medium (500), a weight the site's Jakarta faces leave out, so it asks
 * first for the family app/fonts.css declares over the same files' whole range.
 */
const JAKARTA = '"Plus Jakarta Sans Variable", var(--font-jakarta), var(--font-sans)';
export const MAP_ZOOM_MAX = 1.2;
export const MAP_ZOOM_MIN = 0.46;
/**
 * Pixels left spare under the map. A fit to the pixel can round over by one, and the screen then
 * shows a scroll bar with nothing to scroll.
 */
export const FIT_SLACK = 2;
const DESKTOP_QUERY = "(min-width: 640px)";
const SHORT_QUERY = "(max-height: 500px)";

/** The map's zoom for the height `room` left to it, `natural` being its height at zoom 1. */
export function fitMapZoom(room: number, natural: number): number {
  if (!(natural > 0)) return MAP_ZOOM_MAX;
  return Math.min(MAP_ZOOM_MAX, Math.max(MAP_ZOOM_MIN, (room - FIT_SLACK) / natural));
}

const PART_LABEL: CSSProperties = {
  backgroundImage: "linear-gradient(90deg, #dc5a8e, #b46ad6 70%, #a274e8)",
  WebkitBackgroundClip: "text",
  backgroundClip: "text",
};

/**
 * Hana's filled badge on a featured chapter: a violet lock opening in a lilac circle, for the part
 * of the chapter the price opens (her board, "Filled badge = unlocked").
 */
const FilledBadge: FC = () => (
  <span
    role="img"
    aria-label={REPORT_MAP_COPY.featuredTag}
    className="mr-[4.5px] inline-flex h-4 w-4 flex-none items-center justify-center rounded-full bg-[#ece3fd]"
  >
    <svg
      width={9}
      height={9}
      viewBox="0 0 24 24"
      fill="none"
      stroke="#6b5b95"
      strokeWidth="2.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <rect x="5" y="11" width="14" height="10" rx="2" />
      <path d="M8 11V8a4 4 0 0 1 7.5-1.9" />
    </svg>
  </span>
);

/** A lock: light on a chapter of the full report (Hana's board), darker in the legend. */
const GreyLock: FC<{ size: number; color?: string; strokeWidth?: number }> = ({
  size,
  color = "#b5b1be",
  strokeWidth = 2.2,
}) => (
  <svg
    className="flex-none"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke={color}
    strokeWidth={strokeWidth}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    focusable="false"
  >
    <rect x="5" y="11" width="14" height="10" rx="2" />
    <path d="M8 11V8a4 4 0 0 1 8 0v3" />
  </svg>
);

/** Mark's price tag: 11px on the map's rows, 13px in the legend's pill. */
const PriceTag: FC<{ size: number }> = ({ size }) => (
  <svg
    className="flex-none"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="#6b5b95"
    strokeWidth="2.4"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    focusable="false"
  >
    <path d="M12.6 2.6A2 2 0 0 0 11.2 2H4a2 2 0 0 0-2 2v7.2a2 2 0 0 0 .6 1.4l8.7 8.7a2.4 2.4 0 0 0 3.4 0l6.6-6.6a2.4 2.4 0 0 0 0-3.4z" />
    <circle cx="7.5" cy="7.5" r="1.2" />
  </svg>
);

/** A chapter in the Light Report: the price tag in the violet pill the amount was in. */
const ChooseTag: FC = () => (
  <span
    role="img"
    aria-label={REPORT_MAP_COPY.chooseTag}
    className="inline-flex flex-none items-center rounded-full bg-[#f1ebfd] px-[7px] py-[2px]"
  >
    <PriceTag size={11} />
  </span>
);

const CORE_ARCHETYPE_ROW = "core_archetype";

/**
 * A chapter's row as Hana draws it (11 Dec 2026): no outline, every row 28px. The Light Report's
 * chapters dark and semibold with their price tag, the Core Archetype on its tint with its dot;
 * the featured chapters dark with the filled badge; the full report's grey with a light lock,
 * set in a 16px box so the locks stand under the badges.
 */
const MapRow: FC<{ id: string; label: string }> = ({ id, label }) => {
  const kind = mapRowKind(id, MAP_OFFER);
  const base =
    "relative flex h-[28px] items-center justify-between gap-[6px] whitespace-nowrap pl-[16.5px] pr-[7.8px] text-[10px]";
  if (kind === "locked") {
    return (
      <div
        data-map-row={kind}
        data-map-row-id={id}
        className={`${base} font-normal text-[#77727f]`}
      >
        <span className="min-w-0 truncate">{label}</span>
        <span
          role="img"
          aria-label={REPORT_MAP_COPY.lockedTag}
          className="mr-[4.5px] inline-flex w-4 flex-none justify-center"
        >
          <GreyLock size={11} />
        </span>
      </div>
    );
  }
  if (kind === "featured") {
    return (
      <div
        data-map-row={kind}
        data-map-row-id={id}
        className={`${base} font-medium text-[#161021]`}
      >
        <span className="min-w-0 truncate">{label}</span>
        <FilledBadge />
      </div>
    );
  }
  const core = id === CORE_ARCHETYPE_ROW;
  return (
    <div
      data-map-row={kind}
      data-map-row-id={id}
      className={`${base} font-semibold text-[#161021]${core ? " rounded-[9px] bg-[#f6f1fd]" : ""}`}
    >
      {core ? (
        <span
          aria-hidden
          className="absolute left-[6px] top-1/2 -mt-[2px] h-1 w-1 rounded-full bg-[#b48cf0]"
        />
      ) : null}
      <span className="min-w-0 truncate">{label}</span>
      <ChooseTag />
    </div>
  );
};

/** The survey's own footer, its buttons pressed through the screen's guard. */
const MapFooter: FC<{
  progressIndex: number;
  total: number;
  onNext: () => void;
  onPrevious: () => void;
}> = ({ progressIndex, total, onNext, onPrevious }) => {
  const press = useSheetPress();
  return (
    <div className="flex-none bg-white">
      <SurveyNav
        canGoBack
        canGoNext
        hasAnswer
        onPrevious={() => press(onPrevious)}
        onNext={() => press(onNext)}
        progress={<SurveyProgress index={progressIndex} total={total} />}
      />
    </div>
  );
};

interface ReportMapScreenProps {
  open: boolean;
  /** How many questions are left after the one on screen (3). */
  left: number;
  /** The question on screen, for the progress strip. */
  progressIndex: number;
  total: number;
  /** Next: on to the next question. */
  onNext: () => void;
  /** Previous, or Esc: back to the question on screen. */
  onPrevious: () => void;
  onDismiss: (via: SheetDismissVia) => void;
}

/**
 * Sheet 6, when three questions are left: what the report holds, before the price question and
 * the details. Mark's "How to read your report" (#all-loveiq, 8 Dec 2026; his board "Explain ·
 * F2 · Report map legend, choose-your-price funnel") in place of the map that showed a price: the
 * Light Report's chapters carry a price tag, and the legend says the reader chooses the price,
 * even nothing. Since 11 Dec 2026 it is drawn as Hana redesigned it (her board "V1 · option 3 ·
 * Filled badge = unlocked"; Mark: "Can we please go with Hana's design"). Met only while Choose
 * your price runs (CHOOSE_PRICE_SHEETS). A full screen with Previous and Next, as the board draws
 * it. Its moment: the map builds part by part, then the legend.
 */
const ReportMapScreen: FC<ReportMapScreenProps> = ({
  open,
  left,
  progressIndex,
  total,
  onNext,
  onPrevious,
  onDismiss,
}) => {
  const titleId = useId();
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const regionRef = useRef<HTMLDivElement | null>(null);
  const rowRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<HTMLDivElement | null>(null);
  // From 640px the map takes the height left to it (MAP_SCALE_CLASS). It is measured before the
  // screen is painted, and again when the window or the heading changes size (a font arriving
  // can re-wrap the heading). The map itself is not watched: its own scale changes its size. So
  // it is measured again once a font has loaded: the card's own family (JAKARTA) is first asked
  // for when the sheet draws it, and until it arrives a fallback can wrap a part label one line
  // differently (CI's Chrome on Linux, 11 Dec: Jakarta came 65ms after the fit, and the screen
  // had 5px to scroll at 1366x650).
  useLayoutEffect(() => {
    const region = regionRef.current;
    const row = rowRef.current;
    const map = mapRef.current;
    if (
      !open ||
      !region ||
      !row ||
      !map ||
      typeof ResizeObserver === "undefined" ||
      typeof window.matchMedia !== "function"
    ) {
      return;
    }
    const card = map.firstElementChild;
    const fit = () => {
      // The card's own height, which its scale leaves as it is: the box around it is drawn at
      // that height times the scale, at every width (MAP_SCALE_CLASS).
      const natural = card instanceof HTMLElement ? card.offsetHeight : 0;
      if (natural > 0) map.style.setProperty("--map-h", `${natural}px`);
      if (!window.matchMedia(DESKTOP_QUERY).matches || window.matchMedia(SHORT_QUERY).matches) {
        map.style.removeProperty("--map-zoom");
        return;
      }
      const top =
        map.getBoundingClientRect().top - region.getBoundingClientRect().top + region.scrollTop;
      const room =
        region.clientHeight - top - (parseFloat(getComputedStyle(row).marginBottom) || 0);
      map.style.setProperty(
        "--map-zoom",
        String(fitMapZoom(room, natural > 0 ? natural + SHADOW_ROOM : 0))
      );
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(region);
    if (headingRef.current) observer.observe(headingRef.current);
    const fonts: FontFaceSet | undefined = document.fonts;
    fonts?.addEventListener("loadingdone", fit);
    return () => {
      observer.disconnect();
      fonts?.removeEventListener("loadingdone", fit);
    };
  }, [open]);
  const copy = REPORT_MAP_COPY;
  return (
    <SurveySheetShell
      open={open}
      layout="screen"
      rootAttributes={{ "data-survey-sheet": "reportMap" }}
      labelledBy={titleId}
      initialFocusRef={headingRef}
      scrimLabel={copy.previous}
      onDismiss={onDismiss}
      exitOnClose
      noSwipe
    >
      {/* A region the keyboard can reach, so the arrows and Page Down scroll it once focus has
          moved on from the heading (Tab otherwise only cycles Previous and Next). Where the map
          is fitted to the window it draws no scroll bar (Mark at the sync, 10 Dec, seeing one
          that barely moved: "Why is it scrollable again?"): a window shorter than the smallest
          map needs, about 600px, scrolls its last few pixels, and Chrome draws a whole bar for
          them. The wheel, the arrows and Page Down still scroll it. */}
      <div
        ref={regionRef}
        tabIndex={0}
        role="region"
        aria-labelledby={titleId}
        className="min-h-0 flex-1 overflow-y-auto outline-none focus-visible:shadow-[inset_0_0_0_2px_rgba(149,142,246,0.9)] [@media(min-width:640px)_and_(min-height:501px)]:[scrollbar-width:none] [@media(min-width:640px)_and_(min-height:501px)]:[&::-webkit-scrollbar]:hidden"
        data-lenis-prevent
      >
        {/* Short screens (a phone on its side, 200% zoom) drop the band left for the survey's
            top controls, so the legend starts above the footer. A scroll box clips sideways
            too: from 640px the card sits 56px in, where its shadow has faded (it reaches ~53px
            at 1.2), and the heading with it. */}
        <div className="flex flex-col gap-2 px-5 pt-[76px] sm:pl-14 [@media(max-height:500px)]:pt-5">
          <h1
            id={titleId}
            ref={headingRef}
            tabIndex={-1}
            className="sheet-in m-0 font-serif text-[24px] font-medium leading-[1.2] text-[#161021] outline-none"
            style={order(0)}
          >
            {copy.titleLead}
            <GradientText inkAt={450}>{copy.titleEmphasis(left)}</GradientText>
            {copy.titleMid}
            {/* On a desktop "This is waiting:" starts its own line (Mark's review, 12 Nov). */}
            <br aria-hidden className="hidden sm:inline" />
            <GradientText inkAt={520}>{copy.titleEnd}</GradientText>
          </h1>
        </div>
        <div
          ref={rowRef}
          className="mb-3 mt-[10px] flex items-center gap-4 px-5 sm:items-start sm:gap-8 sm:pl-14 [@media(max-height:500px)]:items-start [@media(max-width:374px)]:items-start"
        >
          {/* Hana's 169px slot on a phone: the map drawn at 0.7872 is 168.46px. Under 375px it
              keeps 156px (0.729), so the legend's pill still fits beside it at 360px. From 640px
              the 48px under the card, inside its scale, keep its shadow (10px down, 44px blur)
              above the footer at any size. The box is the card's drawn size; 730px, about the
              card's own height, stands in until it is measured. */}
          <div className="w-[169px] flex-none sm:w-auto [@media(max-width:374px)]:w-[156px]">
            <div
              ref={mapRef}
              data-report-map
              className={`${MAP_SCALE_CLASS} relative h-[calc(var(--map-h,730px)*var(--map-s))] w-[calc(214px*var(--map-s))] sm:h-[calc((var(--map-h,730px)_+_48px)*var(--map-s))]`}
            >
              {/* One column at every width (Mark at the sync, 10 Dec), 214px as Hana draws it:
                  measured with the real fonts from 0.46 to 1.2, no chapter name is cut but "3
                  Highest Scoring Archetypes", as before. */}
              <div
                className="absolute left-0 top-0 box-border w-[214px] origin-top-left overflow-hidden rounded-[20px] border-[1.5px] border-solid border-[#e0d7fe] bg-white pb-[14px] pl-[10.5px] pr-[10px] pt-[13px] shadow-[0_10px_44px_rgba(22,16,33,0.28)] [text-rendering:geometricPrecision] [transform:scale(var(--map-s))]"
                style={{ fontFamily: JAKARTA }}
              >
                {WIZARD_DRAWER.map((part, i) => (
                  <div key={part.part} className="sheet-in" style={order(1 + i)}>
                    <div
                      className={`mb-[2.3px] w-fit max-w-[150px] text-[7.5px] font-bold uppercase leading-[13px] tracking-[0.13em] text-transparent ${
                        i === 0 ? "" : "mt-[12.9px]"
                      }`}
                      style={PART_LABEL}
                    >
                      {`${part.part} · ${part.label}`}
                    </div>
                    {part.rows.map((row) => (
                      <MapRow key={row.id} id={row.id} label={row.label} />
                    ))}
                  </div>
                ))}
              </div>
            </div>
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-5 font-sans sm:sticky sm:top-6 [@media(max-height:500px)]:sticky [@media(max-height:500px)]:top-4">
            <div className="sheet-in font-serif text-[#161021]" style={order(8)}>
              <div className="text-[26px] font-medium leading-[30px]">
                {copy.parts(WIZARD_PART_COUNT)}
              </div>
              <div className="text-[19px] leading-6">{copy.chapters(WIZARD_CHAPTER_COUNT)}</div>
            </div>
            <div className="sheet-in flex flex-col gap-[6px]" style={order(10.4)}>
              {/* The pill alone, as Hana draws it. On the narrowest phones the column beside the
                  map is narrower than the pill and its words wrap, so the screen never scrolls
                  sideways (320px ran 45px past its edge). */}
              <span className="flex">
                <span className="inline-flex min-w-0 items-center gap-[5px] rounded-full bg-[#f1ebfd] px-[9px] py-[3px] text-[11px] font-bold leading-[normal] text-[#6b5b95]">
                  <PriceTag size={13} />
                  {copy.choose}
                </span>
              </span>
              <p className="m-0 text-[13px] leading-[19px] text-[#4a4558]">
                {copy.chooseLead}
                <b className="font-bold text-[#161021]">{copy.chooseEmphasis}</b>
                {copy.chooseEnd}
              </p>
            </div>
            <div className="sheet-in flex flex-col gap-[6px]" style={order(11.6)}>
              <GreyLock size={18} color="#6b6678" strokeWidth={2} />
              <p className="m-0 text-[13px] leading-[19px] text-[#4a4558]">
                {copy.fullLead}
                <b className="font-bold text-[#161021]">{copy.fullEmphasis}</b>
                {copy.fullEnd}
              </p>
            </div>
          </div>
        </div>
      </div>
      <MapFooter
        progressIndex={progressIndex}
        total={total}
        onNext={onNext}
        onPrevious={onPrevious}
      />
    </SurveySheetShell>
  );
};

export default ReportMapScreen;
