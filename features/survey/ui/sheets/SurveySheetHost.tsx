"use client";

import type { FC } from "react";
import type { LightMapOffer } from "@features/report/logic/lightReportMap";
import type { SurveySheetId } from "@features/survey/surveySheets";
import {
  DesireSheet,
  ExpertSheet,
  HalfwaySheet,
  ScienceSheet,
  TrustpilotSheet,
} from "./InfoSheets";
import ReportMapScreen from "./ReportMapScreen";
import type { SheetDismissVia } from "./SurveySheetShell";
import UpsellScreen from "./UpsellScreen";

interface SurveySheetHostProps {
  /** The sheets this visit may show (their switches, or a staging preview). */
  enabled: readonly SurveySheetId[];
  /** The one open now, if any. */
  open: SurveySheetId | null;
  /**
   * Which EUR 1.99 page follows this run, in Mark's 50/50: his new one (`light`) or today's
   * (`price`). The halfway sheet tells the offer in its words.
   */
  offer: LightMapOffer;
  /** Minutes left after the question on screen, as the progress strip counts them. */
  minutesLeft: number;
  /** The question on screen, for the full screens' progress strip. */
  progressIndex: number;
  total: number;
  /** The whole survey's minutes, for the upsell's strip: Survey 2.0's own, classic when absent. */
  totalMinutes?: number;
  /** The survey's own top row on the upsell: the reader's Auto-advance setting and Pause. */
  autoAdvance: boolean;
  onToggleAutoAdvance: () => void;
  /** Pause from the upsell: the survey's Pause dialog opens over it. */
  onSheetPause: () => void;
  /** The survey's Pause dialog is up (over the upsell, the one sheet it can open over). */
  paused: boolean;
  onKeepGoing: (extra?: { ticked?: boolean }) => void;
  onDismiss: (via: SheetDismissVia) => void;
  /** A full screen's Previous (and its Esc): back to the question on screen. */
  onMapPrevious: () => void;
}

/**
 * Every sheet this visit may show, each drawn only while open (and while it slides away), so
 * closing one can play over the next question. SurveyEngine decides which is open.
 */
const SurveySheetHost: FC<SurveySheetHostProps> = ({
  enabled,
  open,
  offer,
  minutesLeft,
  progressIndex,
  total,
  totalMinutes,
  autoAdvance,
  onToggleAutoAdvance,
  onSheetPause,
  paused,
  onKeepGoing,
  onDismiss,
  onMapPrevious,
}) => {
  const handlers = { onKeepGoing, onDismiss };
  return (
    <>
      {enabled.map((id) => {
        const isOpen = open === id;
        switch (id) {
          case "science":
            return <ScienceSheet key={id} open={isOpen} {...handlers} />;
          case "trustpilot":
            return <TrustpilotSheet key={id} open={isOpen} {...handlers} />;
          case "expert":
            return <ExpertSheet key={id} open={isOpen} {...handlers} />;
          case "halfway":
            return (
              <HalfwaySheet
                key={id}
                open={isOpen}
                minutesLeft={minutesLeft}
                offer={offer}
                {...handlers}
              />
            );
          case "desire":
            return <DesireSheet key={id} open={isOpen} {...handlers} />;
          case "reportMap":
            return (
              <ReportMapScreen
                key={id}
                open={isOpen}
                // The screens after the one it opens over: 3 in the classic survey, where it opens
                // when three are left; in Survey 2.0, after 17002, 2 with today's details page
                // (17003, the page), 4 in version A of its last questions, 3 in version B.
                left={Math.max(1, total - 1 - progressIndex)}
                progressIndex={progressIndex}
                total={total}
                onNext={() => onKeepGoing()}
                onPrevious={onMapPrevious}
                onDismiss={() => onMapPrevious()}
              />
            );
          case "upsell":
            return (
              <UpsellScreen
                key={id}
                open={isOpen}
                progressIndex={progressIndex}
                total={total}
                totalMinutes={totalMinutes}
                autoAdvance={autoAdvance}
                onToggleAutoAdvance={onToggleAutoAdvance}
                onPause={onSheetPause}
                paused={isOpen && paused}
                // Picking premium and pressing Next is the sheet's click-through on AP.
                onNext={(premium) => onKeepGoing({ ticked: premium })}
                onPrevious={onMapPrevious}
                onDismiss={() => onMapPrevious()}
              />
            );
          default: {
            // A sheet with no case here would hold the survey with nothing on screen: typecheck
            // fails instead.
            const unhandled: never = id;
            void unhandled;
            return null;
          }
        }
      })}
    </>
  );
};

export default SurveySheetHost;
