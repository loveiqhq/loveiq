"use client";

import { useRef, type ReactNode } from "react";
import { useScrollTabStop } from "./useScrollTabStop";

/**
 * A strip that swipes sideways on narrow screens. Drawn as a tab stop, so it is one before the
 * page's script runs; useScrollTabStop takes the stop away wherever the strip doesn't scroll.
 * Given a label, it is a named group, so a keyboard landing on it hears which strip it is.
 */
export function ScrollStrip({
  className,
  label,
  children,
}: {
  className: string;
  label?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useScrollTabStop(ref);
  return (
    <div
      ref={ref}
      className={className}
      tabIndex={0}
      role={label ? "group" : undefined}
      aria-label={label}
    >
      {children}
    </div>
  );
}
