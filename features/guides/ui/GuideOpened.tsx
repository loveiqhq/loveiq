"use client";

import { useEffect } from "react";
import { trackGuide } from "./track";

/** Counts the guide opened, once a load (features/guides/events.ts: "opened"). Draws nothing. */
export function GuideOpened() {
  useEffect(() => trackGuide("opened"), []);
  return null;
}
