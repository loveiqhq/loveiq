"use client";

import { useId, useRef, type CSSProperties, type FC } from "react";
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
 * The board draws the map at 198px and shows it at 156px on a phone. From 640px it is drawn
 * larger, 238px (Mark's review, 12 Nov: "I can hardly read the chapter overview… Can we make
 * that bigger? Maybe the user might even have to scroll"): the screen's body scrolls.
 */
const MAP_ZOOM_CLASS = "[zoom:0.7872] sm:[zoom:1.2]";

const PART_LABEL: CSSProperties = {
  backgroundImage: "linear-gradient(90deg, #dc5a8e, #b46ad6 70%, #a274e8)",
  WebkitBackgroundClip: "text",
  backgroundClip: "text",
};

/** A featured chapter's lock on the map: its opening is in the Light Report. */
const GradientLock: FC<{ size: number; id: string }> = ({ size, id }) => (
  <svg
    className="flex-none"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke={`url(#${id})`}
    strokeWidth="2.3"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    focusable="false"
  >
    <defs>
      <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#fe6839" />
        <stop offset="0.5" stopColor="#bf66d9" />
        <stop offset="1" stopColor="#958ef6" />
      </linearGradient>
    </defs>
    <rect x="5" y="11" width="14" height="10" rx="2" />
    <path d="M8 11V8a4 4 0 0 1 8 0" />
  </svg>
);

/** The legend's lock beside "You choose the price", its shackle lifting (Mark's board). */
const OpeningLock: FC<{ id: string }> = ({ id }) => (
  <svg
    className="flex-none"
    width={18}
    height={18}
    viewBox="0 0 24 24"
    fill="none"
    stroke={`url(#${id})`}
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    focusable="false"
  >
    <defs>
      <linearGradient id={id} x1="0" x2="1" y1="0" y2="1">
        <stop offset="0" stopColor="#fe6839" />
        <stop offset="1" stopColor="#958ef6" />
      </linearGradient>
    </defs>
    <rect x="5" y="11" width="14" height="10" rx="2" />
    <path d="M8 11V8a4 4 0 0 1 7.5-1.9" />
  </svg>
);

const GreyLock: FC<{ size: number; color?: string; strokeWidth?: number }> = ({
  size,
  color = "#8a8695",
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
    className="inline-flex flex-none items-center gap-[1px] rounded-full bg-[#f1ebfd] px-[7px] py-[2px]"
  >
    <PriceTag size={11} />
  </span>
);

const CORE_ARCHETYPE_ROW = "core_archetype";

const MapRow: FC<{ id: string; label: string; gradientId: string }> = ({
  id,
  label,
  gradientId,
}) => {
  const kind = mapRowKind(id, MAP_OFFER);
  const base =
    "relative my-[1px] -mr-[1px] flex items-center justify-between gap-[6px] whitespace-nowrap pl-[16.5px] text-[10px] font-normal text-[#3f3a4d]";
  if (kind === "locked") {
    return (
      <div data-map-row={kind} data-map-row-id={id} className={`${base} h-[29.22px] pr-[7.8px]`}>
        <span className="min-w-0 truncate">{label}</span>
        <span role="img" aria-label={REPORT_MAP_COPY.lockedTag} className="inline-flex flex-none">
          <GreyLock size={11} />
        </span>
      </div>
    );
  }
  // The Core Archetype keeps its tinted row and dot, its dashes violet like the rest.
  const core = id === CORE_ARCHETYPE_ROW;
  const dashed = core
    ? "rounded-[9px] border-[0.8px] border-dashed border-[#c9b6f2] bg-[#f6f1fd]"
    : "rounded-[7px] border-[0.8px] border-dashed border-[#c9b6f2]";
  return (
    <div
      data-map-row={kind}
      data-map-row-id={id}
      className={`${base} h-[27.22px] pr-[7px] ${dashed}`}
    >
      {core ? (
        <span
          aria-hidden
          className="absolute left-[6px] top-1/2 -mt-[2px] h-1 w-1 rounded-full bg-[#b48cf0]"
        />
      ) : null}
      <span className="min-w-0 truncate">{label}</span>
      {kind === "featured" ? (
        <span role="img" aria-label={REPORT_MAP_COPY.featuredTag} className="inline-flex flex-none">
          <GradientLock size={12} id={gradientId} />
        </span>
      ) : (
        <ChooseTag />
      )}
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
 * even nothing. Met only while Choose your price runs (CHOOSE_PRICE_SHEETS). A full screen with
 * Previous and Next, as the board draws it. Its moment: the map builds part by part, then the
 * legend.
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
  // An id SVG's url(#…) can point at: useId's own characters are not all safe there.
  const gradientBase = `map${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const headingRef = useRef<HTMLHeadingElement | null>(null);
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
          moved on from the heading (Tab otherwise only cycles Previous and Next). */}
      <div
        tabIndex={0}
        role="region"
        aria-labelledby={titleId}
        className="min-h-0 flex-1 overflow-y-auto outline-none focus-visible:shadow-[inset_0_0_0_2px_rgba(149,142,246,0.9)]"
        data-lenis-prevent
      >
        {/* Short screens (a phone on its side, 200% zoom) drop the band left for the survey's
            top controls, so the legend starts above the footer. */}
        <div className="flex flex-col gap-2 px-5 pt-[76px] [@media(max-height:500px)]:pt-5">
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
        <div className="mb-3 mt-[10px] flex items-center gap-4 px-5 sm:items-start sm:gap-8 [@media(max-height:500px)]:items-start [@media(max-width:374px)]:items-start">
          {/* The board's 156px slot on a phone: the map drawn at 0.7872 is 155.87px, and the
              legend beside it should wrap where the board's does. */}
          <div className="w-[156px] flex-none sm:w-auto">
            <div data-report-map className={MAP_ZOOM_CLASS}>
              <div className="relative box-border w-[198px] overflow-hidden rounded-[20px] border-[1.5px] border-solid border-[#e0d7fe] bg-white py-[13px] pl-[10.5px] pr-[10px] shadow-[0_10px_44px_rgba(22,16,33,0.28)]">
                {WIZARD_DRAWER.map((part, i) => (
                  <div key={part.part} className="sheet-in" style={order(1 + i)}>
                    <div
                      className={`mb-[2.3px] w-fit max-w-[156px] text-[7.5px] font-bold uppercase leading-[13px] tracking-[0.13em] text-transparent ${
                        i === 0 ? "" : "mt-[12.9px]"
                      }`}
                      style={PART_LABEL}
                    >
                      {`${part.part} · ${part.label}`}
                    </div>
                    {part.rows.map((row) => (
                      <MapRow
                        key={row.id}
                        id={row.id}
                        label={row.label}
                        gradientId={`${gradientBase}-${row.id}`}
                      />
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
              {/* Below 390px the column beside the map is narrower than the pill and its lock:
                  the lock goes under the pill, and on the narrowest phones the pill's words wrap,
                  so the screen never scrolls sideways (320px ran 45px past its edge). */}
              <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="inline-flex min-w-0 items-center gap-[5px] rounded-full bg-[#f1ebfd] px-[9px] py-[3px] text-[11px] font-bold leading-[normal] text-[#6b5b95]">
                  <PriceTag size={13} />
                  {copy.choose}
                </span>
                <OpeningLock id={`${gradientBase}-legend`} />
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
