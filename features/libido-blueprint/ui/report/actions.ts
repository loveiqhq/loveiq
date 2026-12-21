/**
 * What the buttons on the report's last pages do (Your next step, Track your change). Every press is
 * a named event; a request that makes a promise (a reminder, "notify me", the guide that isn't
 * written yet) is stored against this report (POST /api/libido-blueprint/request), so the promise
 * can be kept once the emails are on. The report is found by its own address, nothing else.
 */
import { getGaMeasurementContext, track } from "@features/analytics/client";
import { GUIDE_CHECKOUT_API, type GuideCheckoutResponse } from "@features/guide-purchase/logic/api";
import {
  BODY_CONFIDENCE_GUIDE as BODY_CONFIDENCE_GUIDE_ID,
  GUIDE_PATH,
  GUIDE_PRICE_CENTS,
} from "@features/guide-purchase/logic/journey";
import { getCsrfToken } from "@shared/http/csrf-client";
import { getStoredUtm } from "@shared/url/utm";

import { safeReportPath } from "../../logic/payment";
import type { NextStepAction } from "./screens/NextStep";

/** The Body Confidence guide that exists today, tagged so its page knows the reader came from here. */
export const BODY_CONFIDENCE_GUIDE =
  "/guides/body-confidence?utm_source=libido_blueprint&utm_medium=report&utm_campaign=next_step";
/** "Explore our assessments": LoveIQ's own test (how you love and connect), tagged the same way. */
export const EXPLORE_ASSESSMENTS =
  "/?utm_source=libido_blueprint&utm_medium=report&utm_campaign=next_step_explore";

type RequestBody =
  | { kind: "retake_reminder"; on: boolean; remindOn?: string }
  | { kind: "stress_guide" | "therapist"; on: boolean }
  | { kind: "novelty_guide"; on: boolean };

/** Stores one request for the report on this page; false when it couldn't be (no link, offline). */
export async function sendRequest(body: RequestBody): Promise<boolean> {
  const path = safeReportPath(window.location.pathname);
  if (!path) return false;
  const token = path.slice(path.lastIndexOf("/") + 1);
  const res = await fetch("/api/libido-blueprint/request", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-csrf-token": getCsrfToken() },
    body: JSON.stringify({ token, ...body }),
  }).catch(() => null);
  return Boolean(res?.ok);
}

/**
 * The Body Confidence guide at its one price, straight to its checkout (Mark, 21 Dec 2026, M1),
 * through the same route its own page uses. Anything but a checkout (a refusal, a changed price,
 * no answer) opens that page instead, which shows the price and its own checkout.
 */
async function buyBodyConfidenceGuide(): Promise<void> {
  const ga = getGaMeasurementContext();
  const res = await fetch(GUIDE_CHECKOUT_API, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-csrf-token": getCsrfToken() },
    body: JSON.stringify({
      guide: BODY_CONFIDENCE_GUIDE_ID,
      displayedPriceCents: GUIDE_PRICE_CENTS,
      gaClientId: ga.clientId,
      gaSessionId: ga.sessionId,
      gaConsent: ga.consent,
      utmTracker: getStoredUtm(),
    }),
  }).catch(() => null);
  const answer = res?.ok
    ? ((await res.json().catch(() => null)) as GuideCheckoutResponse | null)
    : null;
  if (answer?.state === "redirect") window.location.assign(answer.url);
  else if (answer?.state === "paid") window.location.assign(GUIDE_PATH);
  else window.location.assign(BODY_CONFIDENCE_GUIDE);
}

const SOON_REQUEST = { A: "therapist", B: "stress_guide", NP: "novelty_guide" } as const;

export function nextStepAction(a: NextStepAction): void {
  if (a.kind === "guide") {
    // The price is the guide's own; the reader's identity never goes with the event.
    track("libido_next_step_guide", { guide: a.guide, price: a.price });
    void buyBodyConfidenceGuide();
  } else if (a.kind === "soon") {
    track("libido_next_step_notify", { card: a.key, on: a.on });
    void sendRequest({ kind: SOON_REQUEST[a.key], on: a.on });
  } else {
    track("libido_next_step_explore");
    window.location.assign(EXPLORE_ASSESSMENTS);
  }
}

/** The day as the server stores it, in the reader's own calendar. */
const isoDay = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export function remindAction(date: Date | null): void {
  track("libido_retake_reminder", { set: Boolean(date) });
  void sendRequest(
    date
      ? { kind: "retake_reminder", on: true, remindOn: isoDay(date) }
      : { kind: "retake_reminder", on: false }
  );
}
