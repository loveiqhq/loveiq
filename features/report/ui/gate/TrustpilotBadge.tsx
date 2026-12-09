"use client";

import type { CSSProperties, FC } from "react";
import {
  getTrustpilotConfig,
  isTrustpilotEnabled,
  TRUSTPILOT_FALLBACK_URL,
} from "@shared/ui/trustpilot/config";
import { EXIT_COPY, trustpilotLabel } from "./exit/exitContent";
import "./trustpilot-badge.css";

/**
 * Trustpilot's score as a link to its page, drawn as Marcus's boards draw it: on the gate's exit
 * page ("Paygate exit pages", Main, 28.10) and, from 9 Dec 2026, under the picker's card on the
 * gate (his boards "copy 3" and "copy 4"). Only with the site's switch on and both numbers
 * configured, never typed in; its place sets its margins (the page's own CSS).
 */
export const TrustpilotBadge: FC = () => {
  if (!isTrustpilotEnabled()) return null;
  const config = getTrustpilotConfig();
  if (!config.score || !config.reviewCount) return null;
  const score = Number.parseFloat(config.score);
  if (!Number.isFinite(score)) return null;
  const label = trustpilotLabel(score);
  return (
    <a
      className="tp-badge"
      href={config.profileUrl ?? TRUSTPILOT_FALLBACK_URL}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={EXIT_COPY.trustpilot.aria(label, config.score, config.reviewCount)}
    >
      <span className="tp-badge__stars" aria-hidden="true">
        {[0, 1, 2, 3, 4].map((i) => {
          const fill = Math.max(0, Math.min(1, score - i));
          const part = fill > 0 && fill < 1;
          return (
            <span
              key={i}
              className={
                part
                  ? "tp-badge__star tp-badge__star--part"
                  : fill === 0
                    ? "tp-badge__star tp-badge__star--empty"
                    : "tp-badge__star"
              }
              style={
                part
                  ? ({ "--tp-badge-fill": `${Math.round(fill * 100)}%` } as CSSProperties)
                  : undefined
              }
            >
              ★
            </span>
          );
        })}
      </span>
      <span className="tp-badge__text">
        <span>
          <strong>{label}</strong> {EXIT_COPY.trustpilot.outOf(config.score)}
        </span>
        <span className="tp-badge__muted">
          {EXIT_COPY.trustpilot.reviews(config.reviewCount)}{" "}
          <strong>{EXIT_COPY.trustpilot.brand}</strong>
        </span>
      </span>
    </a>
  );
};
