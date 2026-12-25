"use client";

import { useCallback, useEffect, useState } from "react";
import { getCsrfToken } from "@shared/http/csrf-client";
import {
  finalizeReportSession,
  getReportPricingSessionId,
} from "@features/survey/ui/hooks/surveySession";
import type { ReportPriceQuotes } from "@features/pricing/logic/reportPricing";
import type { InitialUnlockSource } from "@features/report/logic/initialUnlock";
import {
  isInitialUnlockGatePayload,
  type InitialUnlockGatePayload,
} from "@features/report/logic/initialUnlockGate";

export interface ReportPracticeTendencyRowData {
  practice: string;
  // Server nulls these on locked rows past index 0 — names tease, numbers stay
  // server-stripped. See `lib/report/contentGating.ts`.
  fantasyPull: number | null;
  actualPleasure: number | null;
  description: string | null;
}

export interface ReportPracticeTendencyGroupForUser {
  title: string;
  rows: ReportPracticeTendencyRowData[];
  totalRowCount: number;
}

export interface ReportPracticeTendencyContentForUser {
  introBlocks: string[];
  groups: ReportPracticeTendencyGroupForUser[];
}

export interface ReportData {
  /** Numeric survey_submission.id — used to attach analytics_event rows. */
  submissionId?: number | null;
  accessPlan: "essentials" | "full_report" | "core" | "all_reports" | null;
  /**
   * The strongest plan across every payment, whichever archetype it was for. `accessPlan`
   * covers the reader's OWN report only, so a single report bought for another archetype
   * leaves it null; this is what "has the reader paid at all" reads.
   */
  purchasedPlan?: "essentials" | "full_report" | "core" | "all_reports" | null;
  /**
   * The initial unlock (EUR 1.99, features/report/logic/initialUnlock.ts): the reader's own
   * card and Summary come whole. Not a plan: `accessPlan`/`purchasedPlan` stay null for it.
   */
  initialUnlock?: boolean;
  /**
   * How the owner holds it: bought ("paid"), or only E07's gift. The full report's exit page
   * words the EUR 10 by it. Absent on older responses and for a recipient.
   */
  initialUnlockSource?: InitialUnlockSource | null;
  /**
   * What the initial unlock cost the owner, in cents, when its payment says (the price test's
   * readers chose it): the full report's exit page's "your €X". Absent before it and for a
   * recipient; the page then says today's EUR 1.99.
   */
  initialUnlockPaidCents?: number | null;
  /** When false, the forced/non-dismissible paywall is paused (report freely viewable). */
  userName: string | null;
  userEmail: string | null;
  ownerFirstName?: string | null;
  ownerToken?: string | null;
  viewMode?: "owner" | "shared";
  primaryArchetype: string;
  /**
   * The archetype the server resolved the Report 2.0 section copy for — the one
   * requested via `?archetype=`, or the primary when that archetype isn't owned.
   */
  contentArchetype?: string;
  percentages: Record<string, number>;
  reportDate: string;
  diagnostics: Record<string, unknown> | null;
  snapshotAnswers: {
    currentSexualSatisfaction: number | null;
    importanceOfSex: number | null;
  } | null;
  pricingQuotes: ReportPriceQuotes | null;
  unlockedArchetypes: string[];
  /**
   * Per-archetype tier the user holds: `{ "Sage": "essentials", "Lover":
   * "full_report" }`. Drives `isSectionUnlockedForPlan` so a user who bought
   * Essentials for Sage but Full Report for Lover sees the right gate on each.
   */
  archetypeTiers: Record<string, "essentials" | "full_report">;
  /**
   * Archetype prose, server-filtered to only include (blockId, archetypeName)
   * pairs the user has paid access to. The previous design imported the whole
   * static map into the client bundle — anyone could read every archetype's
   * premium copy via DevTools regardless of their plan.
   */
  archetypeContent: Record<string, Record<string, string>>;
  /**
   * Practice tendency content, server-filtered. When the practice section is
   * locked we ship only the free-preview row plus the total row count so the
   * locked-state placeholders render correctly without leaking premium scores.
   */
  practiceTendencies: Record<string, ReportPracticeTendencyContentForUser>;
  /**
   * Report 2.0 Snapshot section copy for the primary archetype, resolved
   * server-side (the 634KB copy module is server-only). Null-valued slots for
   * archetypes without a snapshot copy block. Threaded to `SnapshotSection`.
   */
  snapshotCopy: import("../sections/SnapshotSection").SnapshotCopy | null;
  /**
   * Report 2.0 Findings section copy for the primary archetype, resolved
   * server-side and locked-aware: for a user without a paid plan, f3-5 carry
   * ONLY the universal `.locked.` teaser text (`locked: true`). Threaded to
   * `FindingsSection`.
   */
  findingsCopy: import("../sections/FindingsSection").FindingsCopy | null;
  /**
   * Report 2.0 Beliefs ("Typical Beliefs") copy for the primary archetype,
   * resolved server-side and locked-aware. Educational slots are universal; the
   * per-archetype keep/loosen/body payload is only present when unlocked at the
   * essentials tier (`locked: false`). Threaded to `BeliefsSection`.
   */
  beliefsCopy: import("../sections/BeliefsSection").BeliefsCopy | null;
  /**
   * Part II's archetype card for `?v4=1`, half-locked behind the Summary's gate since the
   * slimmed report (16.10). NULL for a name with no card copy: ReportPage keeps V2's card.
   */
  archetypeCard?: import("@/data/report3-archetype-card").Report3CardView | null;
  /**
   * Part II's "Summary of the <archetype>" for `?v4=1`, half-locked since the slimmed
   * report (16.10). NULL for a name with no summary: ReportPage keeps V2's section.
   */
  summaryChapter?: import("@/data/report3-summary").Report3SummaryView | null;
  /**
   * Each V4 chapter's reading time in minutes, by section id (the slimmed report, 16.10):
   * counted on the server from the chapter's full copy, the same for every plan. NULL
   * outside `?v4=1`.
   */
  chapterReadingTimes?: Readonly<Record<string, number>> | null;
  /**
   * The studies behind the claims this reader can read, for "How do you know?". Absent outside
   * `?v4=1`, before the EUR 1.99 gate and while the `report_evidence` switch is off.
   */
  evidence?: readonly import("@features/report/server/evidence").ReaderEvidence[];
  /**
   * Report 3.0's Typical Beliefs chapter, for `?v4=1`. NULL for any archetype the
   * content has not been scaled to yet, which is what ReportPage falls back on.
   */
  typicalBeliefs: import("@/data/report3-typical-beliefs").Report3TypicalBeliefsView | null;
  /** The "Go deeper & learn more" article closing that chapter, already gated. */
  typicalBeliefsArticle: import("@/data/report3-learn-more").V4LearnMoreState | null;
  /**
   * Report 3.0's Accelerator & Brakes chapter, for `?v4=1`. NULL for any archetype
   * the content has not been scaled to yet, which is what ReportPage falls back on.
   */
  accelerators: import("@/data/report3-accelerators").Report3AcceleratorsView | null;
  /** The "Go deeper & learn more" article closing that chapter, already gated. */
  acceleratorsArticle: import("@/data/report3-learn-more").V4LearnMoreState | null;
  /**
   * Report 2.0 Attachment Style copy for the primary archetype, resolved
   * server-side and locked-aware. Universal slots (gate.hook, eyebrow, edu.*,
   * learn.*) are always present; the per-archetype result/row-values/insight/
   * body/plane are only present when unlocked at the essentials tier
   * (`locked: false`). Threaded to `AttachmentPatternsSection`.
   */
  attachmentCopy: import("../sections/AttachmentPatternsSection").AttachmentCopy | null;
  /** Attachment family (secure-anxious | secure-avoidant | avoidant) — drives row labels. */
  attachmentFamily: string | null;
  /** Normalized attachment-plane geometry; null for archetypes without real coords. */
  attachmentPlane: import("../sections/AttachmentPatternsSection").AttachmentPlane | null;
  /**
   * Report 2.0 Accelerators & Brakes copy for the primary archetype, resolved
   * server-side and locked-aware. Educational slots (gate.hook, edu.*, learn.*)
   * are universal; the per-archetype `takeaway` verdict is only present when
   * unlocked at the essentials tier (`locked: false`). Threaded to
   * `AcceleratorsSection`.
   */
  accelCopy: import("../sections/AcceleratorsSection").AccelCopy | null;
  /**
   * Report 2.0 Core Insecurities copy for the primary archetype, resolved
   * server-side and locked-aware. Universal slots (gate.hook, practical.label,
   * learn.*) are always present; the per-archetype takeaway/practical-lines/
   * body are only present when unlocked at the essentials tier
   * (`locked: false`). Threaded to `InsecuritiesSection`.
   */
  insecuritiesCopy: import("../sections/InsecuritiesSection").InsecuritiesCopy | null;
  /** Insecurity cue family (absence | abandonment | evaluation | engulfment | depletion | destabilisation) — drives the cue graph. Null when locked/unknown. */
  insecurityCueFamily: string | null;
  /** Config `insecurity_graph` (highlighted curve + axis overrides); null when locked/absent. */
  insecurityGraph: import("../sections/InsecuritiesSection").InsecurityGraph | null;
  /**
   * Report 2.0 Reward System copy for the primary archetype, resolved
   * server-side. Educational slots + stat are universal; `takeaway` is withheld
   * when locked (`locked: true`). Threaded to `RewardSection`.
   */
  rewardCopy: import("../sections/RewardSection").RewardCopy | null;
  /** Reward config (chemical order/roles/meters); null when locked or absent for the archetype. */
  rewardConfig: import("../sections/RewardSection").RewardConfig | null;
  /**
   * Report 2.0 Energy & Risk copy for the primary archetype, resolved
   * server-side. Educational slots + chartnote are universal; `gate.hook` and
   * `takeaway` are withheld when locked (`locked: true`). Threaded to
   * `EnergySection`.
   */
  energyCopy: import("../sections/EnergySection").EnergyCopy | null;
  /** Energy config (curve family + readout levels); null when locked or absent for the archetype. */
  energyConfig: import("../sections/EnergySection").EnergyConfig | null;
  /**
   * Report 2.0 Arousal Style copy for the primary archetype, resolved
   * server-side. Universal slots (eyebrow, insight.label, edu.*, learn.*) are
   * always shipped; `gate.hook`, `result`, `insight.value`, and the two
   * mini-stats are withheld when locked (`locked: true`). Threaded to
   * `ArousalSection`.
   */
  arousalCopy: import("../sections/ArousalSection").ArousalCopy | null;
  /** Arc config (family + phase-label acts); null when locked or absent for the archetype. */
  arousalConfig: import("../sections/ArousalSection").ArousalConfig | null;
  /**
   * Report 2.0 Initiation Style copy for the primary archetype, resolved
   * server-side. Framing slots (`gate.hook`, `eyebrow`, `row1.label`,
   * `practical.label`, `learn.*`) are universal; the per-archetype
   * result/values/copy/mini-stat are withheld (null) for locked clients. See
   * `InitiationSection`.
   */
  initiationCopy: import("../sections/InitiationSection").InitiationCopy | null;
  /** Timeline-chart config (family + variant); null when locked or absent for the archetype. */
  initiationConfig: import("../sections/InitiationSection").InitiationConfig | null;
  /**
   * Report 2.0 Libido Challenges copy for the primary archetype, resolved
   * server-side. Framing slots (`gate.hook`, `eyebrow`, `row1..4.label`,
   * `practical.label`, `learn.*`) are universal; the per-archetype
   * result/row-values/practical copy are withheld (null) for locked clients.
   * See `LibidoSection`.
   */
  libidoCopy: import("../sections/LibidoSection").LibidoCopy | null;
  /** Named-loop config (name + steps); null when locked or absent for the archetype. */
  libidoConfig: import("../sections/LibidoSection").LibidoConfig | null;
  /**
   * Report 2.0 "Challenges in Partnership" copy for the primary archetype,
   * resolved server-side. Universal framing (`gate.hook`, `eyebrow`,
   * `row1..3.label`, `edu.*`, `learn.*`) always present; per-archetype `result`
   * + `row1..3.value` withheld (null) when locked. See `PartnershipSection`.
   */
  partnershipCopy: import("../sections/PartnershipSection").PartnershipCopy | null;
  partnershipLoop: import("@/data/report2-partnership-loops").PartnershipLoop | null;
  /**
   * Report 3.0's Challenges in Partnerships chapter, for `?v4=1`. NULL for any
   * archetype the content has not been scaled to yet, which is what ReportPage
   * falls back on (V2's section, fed by partnershipCopy above).
   */
  partnership: import("@/data/report3-partnership").Report3PartnershipView | null;
  /**
   * Report 2.0 "Challenges to Enjoy Sex" (Enjoyment) copy for the primary
   * archetype, resolved server-side. Universal framing (`eyebrow`,
   * `row1..3.label`, `insight.label`, `edu.*`, `learn.*`) always present;
   * per-archetype `gate.hook`, `result`, `row1..3.value`, `insight.value`
   * withheld (null) when locked. See `EnjoymentSection`.
   */
  enjoyCopy: import("../sections/EnjoymentSection").EnjoyCopy | null;
  /**
   * Report 2.0 "Growth Potentials" copy for the primary archetype, resolved
   * server-side. Universal framing (`gate.hook`, `learn.*`) always present;
   * per-archetype `takeaway`, `ladder.headline`, `rung1..5.{from,to,move}`,
   * `ladder.close` withheld (null) when locked. See `GrowthSection`.
   */
  growthCopy: import("../sections/GrowthSection").GrowthCopy | null;
  /** `growth_rungs` config hint (elevation-profile step count); null if absent. */
  growthRungs: number | null;
  /**
   * Report 2.0 Reading Recommendations copy for the primary archetype, resolved
   * server-side. Universal gate.hook/book*.tag/closing.lead/learn.* always
   * shipped; per-archetype book*.title/author/blurb + closing.formula withheld
   * (null) when locked. See `ReadingSection`.
   */
  readingCopy: import("../sections/ReadingSection").ReadingCopy | null;
  /**
   * Report 2.0 Power Orientation copy for the primary archetype, resolved
   * server-side. Educational slots (`gate.hook`, `edu.*`, `learn.*`) are
   * universal; `takeaway`, `body.p1`, and `zone` (the reader's power-zone +
   * "You" highlight) are per-archetype and withheld when `locked`.
   */
  powerCopy: import("../sections/PowerSection").PowerCopy | null;
  /**
   * Report 2.0 Fantasy ("Fantasy vs. Reality") copy for the primary archetype,
   * resolved server-side. EVERY slot is universal (hook, edu.*, the two
   * chart-notes, learn.*), so all are always shipped; `locked` only drives
   * whether the client blurs the fantasy map behind the overlay. No per-user
   * fantasy dot data exists — the map draws the Figma's representative layout.
   */
  fantasyCopy: import("../sections/FantasySection").FantasyCopy | null;
  fantasyDots: import("@features/report/server/fantasyMap").FantasyMapDot[] | null;
  /**
   * Report 3.0's Fantasy vs. Reality chapter, for `?v4=1`. NULL for any archetype
   * the content has not been scaled to yet, which is what ReportPage falls back on
   * (V2's section, fed by fantasyCopy above).
   */
  fantasy: import("@/data/report3-fantasy").Report3FantasyView | null;
  /** The "Go deeper & learn more" article closing that chapter, already gated. */
  fantasyArticle: import("@/data/report3-learn-more").V4LearnMoreState | null;
  /**
   * Report 2.0 Curiosity & Relationship Form copy for the primary archetype,
   * resolved server-side. Universal slots (`gate.hook`, `edu.*` incl. the
   * `edu.struct.N` structure list, `learn.*`) are always present; `takeaway` and
   * `body.p1/p2/p3` are per-archetype and withheld when `locked`. Threaded to
   * `CuriositySection`.
   */
  curiosityCopy: import("../sections/CuriositySection").CuriosityCopy | null;
  /** Config `relationship_fit` (structure → 0..3 fit score); null when locked or when the archetype has no fit map (only Spiritual Lover today). */
  relationshipFit: Record<string, number> | null;
  /** Report 2.0 Love Language copy for the primary archetype, resolved server-side; `locked` mirrors the full_report gate. */
  lovelangCopy: import("../sections/LoveLanguageSection").LoveLanguageCopy | null;
  /** Config `love_language_order` (five language slugs in rank order); null when locked or when the archetype has no order. */
  loveLanguageOrder: string[] | null;
  /**
   * Report 2.0 Confidence Level copy for the primary archetype, resolved
   * server-side. All copy slots are universal education; `locked` mirrors the
   * essentials unlock. Threaded to `ConfidenceSection`.
   */
  confidenceCopy: import("../sections/ConfidenceSection").ConfidenceCopy | null;
  /** Config `confidence_strip` (per-archetype result word + dot); null when locked or when the archetype has no strip (only Spiritual Lover today). */
  confidenceStrip: import("../sections/ConfidenceSection").ConfidenceStrip | null;
  /**
   * Report 2.0 Insight Map section copy for the primary archetype, resolved
   * server-side. Only the per-archetype sublines + featured title/sub; the tile
   * labels are universal and hardcoded in `InsightMapSection`. Threaded to
   * `InsightMapSection`.
   */
  mapCopy: import("../sections/InsightMapSection").MapCopy | null;
  /**
   * Report 2.0 Sexual Stage card copy for the primary archetype, resolved
   * server-side. Labels are universal; `result` + row/practical values are
   * per-archetype. Threaded to `SexualStageSection`.
   */
  stageCopy: import("../sections/SexualStageSection").StageCopy | null;
  /**
   * Report 2.0 Constellation ("Other Archetypes") mottos, keyed by archetype
   * name — every one of the 14, resolved server-side. The section lists all
   * archetypes ranked by match %, each showing its own motto. Threaded to
   * `ConstellationSection`. A null value means that archetype has no motto copy.
   */
  constellationMottos: Record<string, string | null>;
  /**
   * Tour first, then the EUR 1.99 gate (sync 30.10): on a gated report's first open the API
   * sends the report under the tour, with who the reader is left out, and the gate's payload
   * here. The page meets the gate as the tour ends (`meetInitialGate`).
   */
  initialGate?: InitialUnlockGatePayload | null;
}

export interface ReportRequestError {
  statusCode: number | null;
  message: string | null;
}

export interface ShareVerificationChallenge {
  recipientEmailHint: string | null;
  ownerFirstName: string | null;
}

type Status =
  | "idle"
  | "loading"
  | "error"
  | "success"
  | "missing"
  | "needs_verification"
  // The EUR 1.99 pre-unlock gate: the API sent its payload (`gate`) in place of the report.
  | "gated";

interface ReportIdentifier {
  sessionId?: string | null;
  token?: string | null;
  /**
   * `?preview=1` — answer from the repository's own copy instead of the database,
   * so the report opens on a machine that has no Supabase credentials. Design and
   * responsiveness work needs the page, not anyone's real answers.
   */
  preview?: boolean;
  /** `?plan=` in preview mode: which purchase to pretend the reader made. */
  previewPlan?: string | null;
  /**
   * `?gate=1` in preview mode: the EUR 1.99 gate, as a reader it stops meets it; `"tour"`
   * (`?gate=tour`): its first open since 30.10, the report under the tour, then the gate.
   */
  previewGate?: boolean | "tour";
  /** `?gift=1` with `?plan=initial` in preview mode: the EUR 1.99 unlock as E07's gift. */
  previewGift?: boolean;
  /** `?reveal=1` with a preview gate: Mark's redesigned page, the archetype on the gate. */
  previewReveal?: boolean;
  /**
   * `?price=` with a preview gate: the picker test's halves (shared/experiments/gatePriceArm.ts),
   * `1` today's picker and `2` Marcus's EUR 3.99 one, or `0` the EUR 1.99 page.
   */
  previewPrice?: "0" | "1" | "2" | null;
  /**
   * Optional override for the pricing session id — threaded from the offer
   * email CTA (?pricingSessionId=...). When provided it takes precedence over
   * the per-report session id read from local storage so the recipient lands
   * on exactly the locked quote the email was built against.
   */
  pricingSessionIdOverride?: string | null;
  /**
   * Raw `?archetype=` slug from the URL, forwarded untouched. The server
   * validates it against the archetypes this reader has bought and resolves the
   * Report 2.0 copy for that archetype, echoing it back as `contentArchetype`.
   * Part of the effect's dependencies, so switching archetype refetches.
   */
  archetypeSlug?: string | null;
  /** `?evidence=1` in preview mode: the studies behind the report's claims, switch or no switch. */
  previewEvidence?: boolean;
  /**
   * The page is Report V4 (`?v4=1`). Only then does the API build V4's chapters: no
   * other version draws them, and a locked reader's copy of them is the real one
   * under the blur since review 26.09. Part of the effect's dependencies.
   */
  v4?: boolean;
}

async function parseErrorResponse(res: Response): Promise<ReportRequestError> {
  try {
    const json = (await res.json()) as { error?: unknown };
    return {
      statusCode: res.status,
      message: typeof json.error === "string" ? json.error : null,
    };
  } catch {
    return {
      statusCode: res.status,
      message: null,
    };
  }
}

export function useReportData(identifier: ReportIdentifier) {
  const {
    sessionId,
    token,
    pricingSessionIdOverride,
    archetypeSlug,
    preview,
    previewPlan,
    previewGate,
    previewGift,
    previewReveal,
    previewPrice,
    previewEvidence,
    v4,
  } = identifier;
  // A preview needs no identifier: there is no reader to identify. Without this
  // the effect never runs on a machine with no session and no token, which is
  // every machine the preview exists for.
  const hasIdentifier = preview || !!(sessionId || token);

  const [state, setState] = useState<{
    data: ReportData | null;
    status: Status;
    error: ReportRequestError | null;
    challenge: ShareVerificationChallenge | null;
    gate: InitialUnlockGatePayload | null;
    refreshKey: number;
  }>({
    data: null,
    status: "idle",
    error: null,
    challenge: null,
    gate: null,
    refreshKey: 0,
  });

  useEffect(() => {
    if (!hasIdentifier) return;

    let cancelled = false;

    async function fetchReport() {
      setState((prev) => ({
        ...prev,
        data: null,
        status: "loading",
        error: null,
        challenge: null,
        gate: null,
      }));

      try {
        const csrfToken = getCsrfToken();
        const params = new URLSearchParams(token ? { token } : { sessionId: sessionId ?? "" });
        const pricingSessionId =
          pricingSessionIdOverride ?? getReportPricingSessionId({ sessionId, token });
        if (pricingSessionId) {
          params.set("pricingSessionId", pricingSessionId);
        }
        if (archetypeSlug) {
          params.set("archetype", archetypeSlug);
        }
        if (v4) {
          params.set("v4", "1");
        }

        // `?preview=1` answers from static copy instead of the database — see
        // app/api/report/preview/route.ts. Nothing else in this hook changes, so
        // the page downstream cannot tell the difference, which is the point.
        const endpoint = preview
          ? `/api/report/preview?${new URLSearchParams({
              archetype: archetypeSlug ?? "",
              plan: previewPlan ?? "",
              ...(v4 ? { v4: "1" } : {}),
              ...(previewGate ? { gate: previewGate === "tour" ? "tour" : "1" } : {}),
              ...(previewGift ? { gift: "1" } : {}),
              ...(previewReveal ? { reveal: "1" } : {}),
              ...(previewPrice ? { price: previewPrice } : {}),
              ...(previewEvidence ? { evidence: "1" } : {}),
            }).toString()}`
          : `/api/report?${params.toString()}`;

        const res = await fetch(endpoint, {
          headers: { "x-csrf-token": csrfToken },
          cache: "no-store",
        });

        if (cancelled) return;

        if (res.status === 401) {
          // Shared-report viewer hasn't passed the email-verification gate yet.
          try {
            const json = (await res.json()) as {
              needsVerification?: boolean;
              recipientEmailHint?: string | null;
              ownerFirstName?: string | null;
            };
            if (json.needsVerification) {
              setState((prev) => ({
                data: null,
                status: "needs_verification",
                error: null,
                challenge: {
                  recipientEmailHint: json.recipientEmailHint ?? null,
                  ownerFirstName: json.ownerFirstName ?? null,
                },
                gate: null,
                refreshKey: prev.refreshKey,
              }));
              return;
            }
          } catch {
            // Fall through to generic error handling below.
          }
        }

        if (!res.ok) {
          const error = await parseErrorResponse(res);
          setState((prev) => ({
            ...prev,
            data: null,
            status: "error",
            error,
            challenge: null,
          }));
          return;
        }

        const json = (await res.json()) as unknown;
        if (sessionId) finalizeReportSession(sessionId);
        // The EUR 1.99 gate: the API holds the report back and sends what the gate shows.
        if (isInitialUnlockGatePayload(json)) {
          setState((prev) => ({
            ...prev,
            data: null,
            status: "gated",
            error: null,
            challenge: null,
            gate: json,
          }));
          return;
        }
        setState((prev) => ({
          ...prev,
          data: json as ReportData,
          status: "success",
          error: null,
          challenge: null,
          gate: null,
        }));
      } catch {
        if (!cancelled) {
          setState((prev) => ({
            ...prev,
            data: null,
            status: "error",
            error: { statusCode: null, message: null },
            challenge: null,
          }));
        }
      }
    }

    void fetchReport();
    return () => {
      cancelled = true;
    };
  }, [
    sessionId,
    token,
    hasIdentifier,
    pricingSessionIdOverride,
    archetypeSlug,
    state.refreshKey,
    preview,
    previewPlan,
    previewGate,
    previewGift,
    previewReveal,
    previewPrice,
    previewEvidence,
    v4,
  ]);

  const retry = () => setState((prev) => ({ ...prev, refreshKey: prev.refreshKey + 1 }));

  /**
   * The tour is over: the gate the report arrived with takes its place at once, and the API is
   * told (`gate=now`), which stamps the gate as seen (E07's clock, AP's "saw the EUR 1.99
   * page") and from then on answers with the gate alone. A preview has nothing to stamp.
   */
  const meetInitialGate = useCallback(() => {
    setState((prev) => {
      const gate = prev.data?.initialGate;
      if (prev.status !== "success" || !gate) return prev;
      return { ...prev, data: null, status: "gated", error: null, challenge: null, gate };
    });
    if (preview || !(sessionId || token)) return;
    const params = new URLSearchParams(token ? { token } : { sessionId: sessionId ?? "" });
    if (v4) params.set("v4", "1");
    params.set("gate", "now");
    void fetch(`/api/report?${params.toString()}`, {
      headers: { "x-csrf-token": getCsrfToken() },
      cache: "no-store",
    }).catch(() => {
      // Unstamped, the next open shows the tour's report again; the tour, seen, then steps
      // straight aside for the gate.
    });
  }, [preview, sessionId, token, v4]);

  if (!hasIdentifier) {
    return {
      data: null,
      status: "missing" as const,
      error: null,
      challenge: null,
      gate: null,
      retry,
      meetInitialGate,
    };
  }

  if (state.status === "idle") {
    return {
      data: null,
      status: "loading" as const,
      error: null,
      challenge: null,
      gate: null,
      retry,
      meetInitialGate,
    };
  }

  return {
    data: state.data,
    status: state.status,
    error: state.error,
    challenge: state.challenge,
    gate: state.gate,
    retry,
    meetInitialGate,
  };
}
