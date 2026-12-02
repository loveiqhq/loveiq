"use client";

import { createContext, useContext, type ReactNode } from "react";

import miraConfig from "@features/mira/content/mira-config.json";

/**
 * The coach studio's published settings that the chat screen shows (starter chips, the intake
 * invitation and its buttons, the questions' answers, the coaching-style scales, the disclaimer),
 * handed down by app/mira/layout.tsx from server/coach-config.ts. Without a provider (tests, a
 * page outside the layout) the settings in code. Only these few fields reach the browser.
 */
export type MiraScreenSettings = {
  starterChips: string[];
  intakeInvitation: string;
  /** Every wording the invitation may have had, to recognise it in a chat written earlier. */
  invitationTexts: string[];
  intakeReplyButtons: [string, string];
  questions: Array<{ id: string; question: string; answerType: string; options?: string[] }>;
  styleScales: Array<{ key: string; label: string; left: string; right: string }>;
  disclaimer: string;
};

export const SCREEN_SETTINGS_IN_CODE: MiraScreenSettings = {
  starterChips: miraConfig.starterChips,
  intakeInvitation: miraConfig.intakeInvitation,
  invitationTexts: [miraConfig.intakeInvitation],
  intakeReplyButtons: [miraConfig.intakeReplyButtons[0]!, miraConfig.intakeReplyButtons[1]!],
  questions: miraConfig.intakeQuestions,
  styleScales: miraConfig.styleScales,
  disclaimer:
    "Mira is an AI coach by Applied Psychometrics, a supportive, educational tool for self-understanding. Mira does not provide medical advice, diagnosis, or treatment. If you’re struggling, please reach out to a qualified professional.",
};

const Settings = createContext<MiraScreenSettings>(SCREEN_SETTINGS_IN_CODE);

export function MiraScreenSettingsProvider({
  value,
  children,
}: {
  value: MiraScreenSettings;
  children: ReactNode;
}) {
  return <Settings.Provider value={value}>{children}</Settings.Provider>;
}

export const useMiraScreenSettings = () => useContext(Settings);
