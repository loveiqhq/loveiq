/**
 * What the buttons on the report's last pages do (Your next step, Track your change). Every press is
 * a named event; a request that makes a promise (a reminder, "notify me", the guide that isn't
 * written yet) is stored against this report (POST /api/libido-blueprint/request), so the promise
 * can be kept once the emails are on. The report is found by its own address, nothing else.
 */
import { track } from "@features/analytics/client";
import type { UnlockReason } from "@features/unlock-feedback/logic/reasons";
import { getCsrfToken } from "@shared/http/csrf-client";
import { fetchWithTimeout } from "@shared/http/fetch-with-timeout";
import { siteUrl } from "@shared/seo/site-url";

import { safeReportPath } from "../../logic/payment";
import type { NextStepAction } from "./screens/NextStep";

/** "Explore our assessments": LoveIQ's own test (how you love and connect), tagged as from here. */
export const EXPLORE_ASSESSMENTS = `${siteUrl}/?utm_source=libido_blueprint&utm_medium=report&utm_campaign=next_step_explore`;

type RequestBody =
  | { kind: "retake_reminder"; on: boolean; remindOn?: string }
  | { kind: "stress_guide" | "therapist" | "novelty_guide"; on: boolean }
  | { kind: "held_back"; answer: UnlockReason };

/** Stores one request for the report on this page; false when it couldn't be (postRequest, or no link). */
export async function sendRequest(body: RequestBody): Promise<boolean> {
  const path = safeReportPath(window.location.pathname);
  return !!path && postRequest(path.slice(path.lastIndexOf("/") + 1), body);
}

/**
 * Stores one request for the report behind a private link's token; false when it couldn't be (offline,
 * refused, no answer in 15 seconds). Leaving the page doesn't stop it.
 */
export async function postRequest(token: string, body: RequestBody): Promise<boolean> {
  const res = await fetchWithTimeout("/api/libido-blueprint/request", {
    timeoutMs: 15_000,
    keepalive: true,
    method: "POST",
    headers: { "Content-Type": "application/json", "x-csrf-token": getCsrfToken() },
    body: JSON.stringify({ token, ...body }),
  }).catch(() => null);
  return Boolean(res?.ok);
}

/** Each coming-soon card's request. */
export const SOON_REQUEST = { A: "therapist", B: "stress_guide", NP: "novelty_guide" } as const;

/** Answers false when a "notify me" couldn't be stored. */
export async function nextStepAction(a: NextStepAction): Promise<boolean> {
  if (a.kind === "guide") {
    // Its card opens the checkout. The price is the guide's own; the reader's identity never goes
    // with the event. PostHog keeps one type per property name: `price` and `card` are numbers
    // there, so a text sent under either reads as empty. The guide follows from a reason the report
    // found, so Google doesn't get it.
    track("libido_next_step_guide", undefined, { guide: a.guide, amount_cents: a.cents });
  } else if (a.kind === "soon") {
    const kind = SOON_REQUEST[a.key];
    // Which card it was follows from the report (the therapist's, say), so Google doesn't get it.
    track("libido_next_step_notify", { on: a.on }, { kind });
    return sendRequest({ kind, on: a.on });
  } else {
    track("libido_next_step_explore");
    window.location.assign(EXPLORE_ASSESSMENTS);
  }
  return true;
}

/** The day as the server stores it, in the reader's own calendar. */
export const isoDay = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** Answers false when the reminder couldn't be stored, or taken off. */
export function remindAction(date: Date | null): Promise<boolean> {
  track("libido_retake_reminder", { set: Boolean(date) });
  return sendRequest(
    date
      ? { kind: "retake_reminder", on: true, remindOn: isoDay(date) }
      : { kind: "retake_reminder", on: false }
  );
}
