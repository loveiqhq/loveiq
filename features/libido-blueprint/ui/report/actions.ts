/**
 * What the buttons on the report's last pages do (Your next step, Track your change). Every press is
 * a named event; a request that makes a promise (a reminder, "notify me", the guide that isn't
 * written yet) is stored against this report (POST /api/libido-blueprint/request), so the promise
 * can be kept once the emails are on. The report is found by its own address, nothing else.
 */
import { track } from "@features/analytics/client";
import { getCsrfToken } from "@shared/http/csrf-client";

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
  | { kind: "novelty_guide"; on: true; price: string };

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

export function nextStepAction(a: NextStepAction): void {
  if (a.kind === "guide") {
    // The price the reader chose is the signal; their identity never goes with it.
    track("libido_next_step_guide", { guide: a.guide, price: a.price });
    if (a.guide === "BC") window.location.assign(BODY_CONFIDENCE_GUIDE);
    else void sendRequest({ kind: "novelty_guide", on: true, price: a.price });
  } else if (a.kind === "soon") {
    track("libido_next_step_notify", { card: a.key, on: a.on });
    void sendRequest({ kind: a.key === "A" ? "therapist" : "stress_guide", on: a.on });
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
