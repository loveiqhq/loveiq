"use client";

import { useState, useCallback } from "react";

const STORAGE_KEY = "loveiq-survey-autoadvance";

export function useAutoAdvance() {
  const [enabled, setEnabled] = useState(() => {
    if (typeof window === "undefined") return false;
    try {
      return localStorage.getItem(STORAGE_KEY) === "true";
    } catch {
      return false;
    }
  });

  // Stored only when the reader uses the switch: before that there is no choice to keep.
  const toggle = useCallback(() => {
    setEnabled(!enabled);
    try {
      localStorage.setItem(STORAGE_KEY, String(!enabled));
    } catch {
      // Storage full or blocked
    }
  }, [enabled]);

  return { autoAdvance: enabled, toggleAutoAdvance: toggle } as const;
}
