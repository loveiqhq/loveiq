"use client";

import { useRef, type ReactNode } from "react";
import { useScrollTabStop } from "./useScrollTabStop";

/**
 * A strip that swipes sideways on narrow screens. Drawn as a tab stop, so it is one before the
 * page's script runs; useScrollTabStop takes the stop away wherever the strip doesn't scroll.
 */
export function ScrollStrip({ className, children }: { className: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useScrollTabStop(ref);
  return (
    <div ref={ref} className={className} tabIndex={0}>
      {children}
    </div>
  );
}
