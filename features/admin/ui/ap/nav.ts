/**
 * AP-Analytics' navigation, as the design's sidebar lists it. Links keep the filters, so
 * moving between reports keeps the period and the narrowing.
 */
export interface NavItem {
  key: string;
  label: string;
  href: string;
  level: 1 | 2;
  badge?: "live" | "soon";
  /** A section of a page, reached by its anchor. */
  anchor?: string;
}

export interface NavGroup {
  title: string;
  items: NavItem[];
}

export const AP_BASE = "/admin/ap";
export const ASSESSMENT_A = `${AP_BASE}/assessment-a`;
export const MIRA = `${AP_BASE}/mira`;

export const NAV: NavGroup[] = [
  {
    title: "Reports",
    items: [
      { key: "focus", label: "Dashboard", href: AP_BASE, level: 1 },
      { key: "emails", label: "Emails", href: `${AP_BASE}/emails`, level: 1 },
      // Marcus's board "Reports › User opt-ins" (8 Dec 2026): who lets us reach them again.
      { key: "optins", label: "User opt-ins", href: `${AP_BASE}/opt-ins`, level: 1 },
      // The AI that joins our Meet calls (features/meet): its numbers and its off switch.
      { key: "meetbot", label: "Meet bot", href: `${AP_BASE}/meet-bot`, level: 1 },
      // The Libido Blueprint (features/libido-blueprint): the survey and its paid report.
      { key: "libido", label: "Libido Blueprint", href: `${AP_BASE}/libido-blueprint`, level: 1 },
      // Marcus's board for one-off campaigns and newsletters: none has been sent yet. Until one is,
      // a send under its own stage tag shows on Emails, under "Not tied to an assessment".
      { key: "promo", label: "Promotional emails", href: "", level: 1, badge: "soon" },
    ],
  },
  {
    title: "Assessments",
    items: [
      { key: "a", label: "Assessment A", href: ASSESSMENT_A, level: 1, badge: "live" },
      { key: "a-dashboard", label: "Dashboard", href: ASSESSMENT_A, level: 2 },
      { key: "a-traffic", label: "Traffic", href: `${ASSESSMENT_A}/traffic`, level: 2 },
      { key: "a-landing", label: "Landing page", href: `${ASSESSMENT_A}/landing`, level: 2 },
      {
        key: "a-page",
        label: "Assessment page",
        href: `${ASSESSMENT_A}/landing`,
        anchor: "assessment-page",
        level: 2,
      },
      { key: "a-survey", label: "Survey", href: `${ASSESSMENT_A}/survey`, level: 2 },
      { key: "a-report", label: "Report", href: `${ASSESSMENT_A}/report`, level: 2 },
      { key: "a-payment", label: "Payment", href: `${ASSESSMENT_A}/payment`, level: 2 },
      {
        key: "a-pay-to-start",
        label: "Funnel and paywall",
        href: `${ASSESSMENT_A}/pay-to-start`,
        level: 2,
      },
      {
        key: "a-unlock",
        label: "Unlock feedback",
        href: `${ASSESSMENT_A}/unlock-feedback`,
        level: 2,
      },
      { key: "a-emails", label: "Emails", href: `${ASSESSMENT_A}/emails`, level: 2 },
      { key: "b", label: "Assessment B", href: "", level: 1, badge: "soon" },
      { key: "c", label: "Assessment C", href: "", level: 1, badge: "soon" },
    ],
  },
  {
    // Marcus's "MVP success" boards, as sections of one page.
    title: "AI coach",
    items: [
      { key: "mira", label: "Mira (beta)", href: MIRA, level: 1 },
      { key: "mira-overview", label: "Overview", href: MIRA, anchor: "overview", level: 2 },
      {
        key: "mira-engagement",
        label: "Engagement & retention",
        href: MIRA,
        anchor: "engagement",
        level: 2,
      },
      {
        key: "mira-outcomes",
        label: "Outcomes & satisfaction",
        href: MIRA,
        anchor: "outcomes",
        level: 2,
      },
      { key: "mira-nudges", label: "Nudge emails", href: MIRA, anchor: "nudges", level: 2 },
      // Board 09: the coaches' settings, edited and published (1 Dec 2026).
      { key: "mira-studio", label: "Coach studio", href: `${MIRA}/studio`, level: 1 },
    ],
  },
  {
    title: "Data sources",
    items: [
      { key: "sources", label: "Catalog", href: `${AP_BASE}/sources`, level: 1 },
      {
        key: "s-prod",
        label: "Production",
        href: `${AP_BASE}/sources?source=production`,
        level: 2,
      },
      { key: "s-ph", label: "PostHog", href: `${AP_BASE}/sources?source=posthog`, level: 2 },
      { key: "s-ga", label: "Google Analytics", href: `${AP_BASE}/sources?source=ga4`, level: 2 },
      { key: "s-ads", label: "Google Ads", href: `${AP_BASE}/sources?source=ads`, level: 2 },
      {
        key: "s-gsc",
        label: "Search Console",
        href: `${AP_BASE}/sources?source=gsc`,
        level: 2,
      },
      { key: "explorer", label: "Raw data explorer", href: `${AP_BASE}/explorer`, level: 1 },
    ],
  },
];

/** A data source's own item under Data sources (`?source=`). */
const SOURCE_KEYS: Record<string, string> = {
  production: "s-prod",
  posthog: "s-ph",
  ga4: "s-ga",
  ads: "s-ads",
  gsc: "s-gsc",
};

/** Which page a path is, for the sidebar's highlight; on the catalog, which source it shows. */
export function activeKey(pathname: string, source?: string | null): string {
  const p = pathname.replace(/\/+$/, "");
  if (p === AP_BASE) return "focus";
  if (p === `${AP_BASE}/emails`) return "emails";
  if (p === `${AP_BASE}/opt-ins`) return "optins";
  if (p === `${AP_BASE}/meet-bot`) return "meetbot";
  if (p === `${AP_BASE}/libido-blueprint`) return "libido";
  if (p === `${ASSESSMENT_A}/emails`) return "a-emails";
  if (p === ASSESSMENT_A) return "a-dashboard";
  if (p === `${ASSESSMENT_A}/traffic`) return "a-traffic";
  if (p === `${ASSESSMENT_A}/payment`) return "a-payment";
  if (p === `${ASSESSMENT_A}/pay-to-start`) return "a-pay-to-start";
  if (p === `${ASSESSMENT_A}/unlock-feedback`) return "a-unlock";
  if (p === `${ASSESSMENT_A}/landing`) return "a-landing";
  if (p === `${ASSESSMENT_A}/survey`) return "a-survey";
  if (p === `${ASSESSMENT_A}/report`) return "a-report";
  if (p === MIRA) return "mira";
  if (p === `${MIRA}/studio`) return "mira-studio";
  if (p === `${AP_BASE}/sources`) return (source && SOURCE_KEYS[source]) || "sources";
  if (p === `${AP_BASE}/explorer`) return "explorer";
  return "";
}

/** A link to a report page with the current filters; data pages take no filters. */
export function navHref(item: NavItem, filterQuery: string): string {
  if (!item.href) return "";
  const keepsFilters =
    !item.href.startsWith(`${AP_BASE}/sources`) && !item.href.startsWith(`${AP_BASE}/explorer`);
  return `${item.href}${keepsFilters ? filterQuery : ""}${item.anchor ? `#${item.anchor}` : ""}`;
}
