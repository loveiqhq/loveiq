/**
 * What the list adds up to (Eman, 29 Nov 2026): which single step would unlock the most money,
 * which programmes are worth Ajna's time first, and how applications are going. Pure: the sync
 * writes the two Sheet tabs, the scout's Monday report adds the results line.
 */
import { effectiveStatus } from "./merge";
import { label } from "./sheet";
import { DONE_STATUSES, isRuledOut, type OpportunityRow } from "./types";

type Cell = string | number;

/** The steps that open programmes up, matched in this order on the radar's "Fits once" text. */
export const UNLOCK_STEPS: readonly { step: string; match: RegExp }[] = [
  {
    step: "A company in Bosnia and Herzegovina",
    match: /\bbih\b|bosni|d\.o\.o|sarajevo|fbih|republika srpska/i,
  },
  { step: "A company in Portugal", match: /portug|madeira|azore|\blda\b|iapmei|iefp/i },
  { step: "A company or site in Austria", match: /austria|österreich|vienna|\bwien\b/i },
  {
    step: "A company in another country",
    match:
      /serbia|montenegro|kosovo|albania|north macedonia|\bus entity|delaware|united states|\buk\b/i,
  },
  {
    step: "Clinical validation or a medical device",
    match: /clinical|medical device|\bmdr\b|\bdiga\b|validat|hospital|certif/i,
  },
  { step: "The Patient Hub", match: /patient hub/i },
  { step: "New Mira features", match: /\bmira\b|voice mode|ai coach/i },
  { step: "Open-sourcing a component", match: /open[- ]?source/i },
  {
    step: "A research partner (university)",
    match: /universit|research partner|academic|hochschul|research institut/i,
  },
  {
    step: "A nonprofit partner",
    match: /non-?profit|\bngo\b|charity|gemeinnützig|ggmbh|\bverein\b|foundation partner/i,
  },
  {
    step: "A partner company in another country",
    match: /consortium|second country|transnational|eurostars|partner in another/i,
  },
  {
    step: "Staff on German payroll",
    match: /employ|payroll|\bhir(e|es|ing)\b|staff|arbeitnehm|beschäftig/i,
  },
];

/** Equity is never an option (Eman, 29 Nov 2026): such "unlocks" are left out. */
const EQUITY = /investor|equity|seed round|funding round|shares|venture/i;

const live = (r: OpportunityRow, now: Date) =>
  effectiveStatus(r, now) !== "closed" &&
  r.category !== "equity_investment" &&
  r.eligibility !== "not_eligible";

const eur = (n: number) => `€${Math.round(n).toLocaleString("en-GB")}`;

/**
 * The unlock map: for each step, the programmes it would open, their total (the funders' own
 * maximums, so an upper bound) and the biggest of them. Biggest total first.
 */
export function unlockMap(rows: readonly OpportunityRow[], now: Date) {
  const soon = now.getTime() + 183 * 86_400_000;
  const groups = new Map<string, OpportunityRow[]>();
  for (const r of rows) {
    const text = r.unlocked_by?.trim();
    if (!text || !live(r, now) || EQUITY.test(text)) continue;
    const step = UNLOCK_STEPS.find((s) => s.match.test(text))?.step ?? "Something else";
    groups.set(step, [...(groups.get(step) ?? []), r]);
  }
  return [...groups.entries()]
    .map(([step, list]) => {
      const byValue = [...list].sort((a, b) => (b.value_eur_max ?? 0) - (a.value_eur_max ?? 0));
      return {
        step,
        count: list.length,
        total: list.reduce((s, r) => s + (r.value_eur_max ?? 0), 0),
        soon: list.filter((r) => r.deadline_at && Date.parse(r.deadline_at) < soon).length,
        biggest: byValue.slice(0, 5).map((r) => r.name),
      };
    })
    .sort((a, b) => b.total - a.total || b.count - a.count);
}

export function unlockValues(rows: readonly OpportunityRow[], now: Date): Cell[][] {
  return [
    ["Step", "Programmes it opens", "Up to, all together", "Closing within 6 months", "Biggest"],
    ...unlockMap(rows, now).map((g) => [
      g.step,
      g.count,
      g.total ? eur(g.total) : "",
      g.soon,
      g.biggest.join("; "),
    ]),
  ];
}

/** How often a kind of support is won, roughly: an entitlement almost always, a prize rarely. */
const CHANCE: Record<string, number> = {
  tax_credit: 0.9,
  cloud_ai_credits: 0.8,
  software_perks: 0.8,
  voucher: 0.6,
  subsidy: 0.5,
  loan: 0.5,
  grant: 0.25,
  research_collaboration: 0.25,
  accelerator_non_dilutive: 0.15,
  competition_prize: 0.1,
  other: 0.3,
};
const CAN_APPLY: Record<string, number> = {
  clear: 1,
  likely: 0.8,
  gated: 0.5,
  unknown: 0.4,
  needs_other_entity: 0.2,
};
const EFFORT: Record<string, number> = { low: 1, medium: 2, high: 4 };

/** The chance of getting it: the kind of support times whether we can apply. */
export const chanceOf = (r: OpportunityRow) =>
  (CHANCE[r.category] ?? 0.3) * (CAN_APPLY[r.eligibility] ?? 0);

/**
 * A rough worth in euros per unit of effort: the funder's maximum times the chance of getting it
 * times fit, over the effort. Only for ranking; null when the amount is unknown.
 */
export function roughValue(r: OpportunityRow): number | null {
  if (!r.value_eur_max || r.category === "equity_investment") return null;
  const fit = (r.fit_score ?? 5) / 10;
  return (r.value_eur_max * chanceOf(r) * fit) / (EFFORT[r.effort ?? "medium"] ?? 2);
}

/** The Best value tab: what is on the Radar, open and not done, worth the most per effort first. */
export function bestValueValues(rows: readonly OpportunityRow[], now: Date): Cell[][] {
  const ranked = rows
    .filter(
      (r) =>
        r.active &&
        !isRuledOut(r) &&
        effectiveStatus(r, now) !== "closed" &&
        !DONE_STATUSES.has(r.ajna_status ?? "") &&
        r.ajna_status !== "Ruled out"
    )
    .map((r) => ({ r, v: roughValue(r) }))
    .filter((x): x is { r: OpportunityRow; v: number } => x.v !== null && x.v > 0)
    .sort((a, b) => b.v - a.v)
    .slice(0, 60);
  return [
    [
      "Programme",
      "Worth per effort (rough €)",
      "Up to",
      "Chance (rough)",
      "Effort",
      "Deadline",
      "Can we apply?",
      "Your status",
      "Link",
      "ID",
    ],
    ...ranked.map(({ r, v }) => [
      r.name,
      eur(v),
      eur(r.value_eur_max!),
      `${Math.round(chanceOf(r) * 100)}%`,
      label(r.effort) || "",
      r.deadline_at ? r.deadline_at.slice(0, 10) : label(r.deadline_kind),
      label(r.eligibility),
      r.ajna_status ?? "",
      r.apply_url || r.source_url || "",
      r.id,
    ]),
  ];
}

/**
 * How applications are going, for the Monday report: what was applied for, won and rejected.
 * Amounts are the funders' maximums until the amounts actually won are recorded.
 */
export function resultsLine(rows: readonly OpportunityRow[]): string {
  const by = (s: string) => rows.filter((r) => r.ajna_status === s);
  const sum = (list: OpportunityRow[]) => list.reduce((s, r) => s + (r.value_eur_max ?? 0), 0);
  const submitted = by("Submitted");
  const won = by("Won");
  const rejected = by("Rejected");
  const decided = won.length + rejected.length;
  const applied = [...submitted, ...won, ...rejected];
  return `Results: applied for ${applied.length} (up to ${eur(sum(applied))}), won ${won.length} (up to ${eur(sum(won))}), rejected ${rejected.length}, waiting ${submitted.length}${
    decided ? `, win rate ${Math.round((won.length / decided) * 100)}%` : ""
  }.`;
}
