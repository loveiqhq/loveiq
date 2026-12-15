/**
 * AP-Analytics · Traffic: "Networks" (Eman, 14 Dec 2026: "leave out visits from cloud-hosting
 * networks, after a week of measuring per network"). Which networks the visit log's visits come
 * from, so the cloud networks that send scrapers stand out from people's own internet providers
 * before any is left out. Nothing is left out here, or anywhere yet.
 *
 * The visit log (funnel_event's unique_visitor rows) keeps each visit's network, its AS number,
 * and its country from the release that added them (migration 20261214230000: CloudFront's
 * CloudFront-Viewer-ASN and -Country). CloudFront tells the site no network's name, so a few
 * large ones are named here. PostHog records no network either: its visits are set beside the
 * visit log's over all networks, never per network.
 */
import { fetchAllRows, supabaseFetch } from "../supabase";
import type { Column } from "./common";
import { classifySource } from "./facts";
import { rangeLabel } from "./filters";
import type { PostHogResult, SessionGroup } from "./posthog";
import { REDIRECT_HOSTS } from "./referrers";
import { countedVisits, type Part, type VisitReferral } from "./search-ai";

/** The first day a visit could carry a network: the day its columns were added. */
const COLUMNS_FROM = "2026-12-14";

/** A visit-log row as Search & AI reads it, with the visitor's network and country. */
export interface NetworkVisit extends VisitReferral {
  asn: number | null;
  country: string | null;
}

export interface NetworkRead {
  /** The first day a visit carried a network (its release day), or null while none has. */
  first: string | null;
  /** The range's visits from that day on. */
  visits: NetworkVisit[];
}

/**
 * The first day a visit carried a network, and the range's visits from that day on; null when
 * the visit log can't be read.
 *
 * ponytail: pages through every visit row since the first measured day (about 3,000 a week);
 * count in SQL (an RPC) if ranges of months grow slow.
 */
export async function fetchVisitNetworks(from: string, to: string): Promise<NetworkRead | null> {
  const res = await supabaseFetch(
    `/rest/v1/funnel_event?select=day&event_type=eq.unique_visitor&asn=not.is.null` +
      `&day=gte.${COLUMNS_FROM}&order=day.asc&limit=1`
  );
  if (!res.ok) return null;
  const first = ((await res.json()) as Array<{ day: string }>)[0]?.day ?? null;
  if (!first || to < first) return { first, visits: [] };
  const rows = await fetchAllRows<{
    day: string;
    utm_source: string | null;
    utm_medium: string | null;
    referrer_host: string | null;
    utm_campaign: string | null;
    landing_variant: string | null;
    asn: number | null;
    country: string | null;
  }>(
    `/rest/v1/funnel_event?select=day,utm_source,utm_medium,referrer_host,utm_campaign,landing_variant,asn,country` +
      `&event_type=eq.unique_visitor&day=gte.${from < first ? first : from}&day=lte.${to}` +
      `&order=day.asc,visitor_id.asc`
  );
  return (
    rows && {
      first,
      visits: rows.map((r) => ({
        day: r.day,
        src: r.utm_source,
        med: r.utm_medium,
        ref: r.referrer_host,
        camp: r.utm_campaign,
        arm: r.landing_variant,
        asn: r.asn,
        country: r.country,
      })),
    }
  );
}

/**
 * Large cloud and hosting networks by AS number, as their registry records name them (checked on
 * RIPEstat, 14 Dec 2026), and the relays people browse through. Any other shows its number.
 */
const NETWORK_NAMES = new Map<number, string>([
  [16509, "Amazon (AWS)"],
  [14618, "Amazon (AWS)"],
  [132203, "Tencent Cloud"],
  [45090, "Tencent Cloud (China)"],
  [24940, "Hetzner"],
  [212317, "Hetzner Cloud"],
  [396982, "Google Cloud"],
  [15169, "Google"],
  [8075, "Microsoft (Azure)"],
  [45102, "Alibaba Cloud"],
  [37963, "Alibaba Cloud (China)"],
  [136907, "Huawei Cloud"],
  [31898, "Oracle Cloud"],
  [14061, "DigitalOcean"],
  [16276, "OVHcloud"],
  [63949, "Akamai (Linode)"],
  [20473, "Vultr"],
  [51167, "Contabo"],
  [12876, "Scaleway"],
  // People's relays, not servers: Apple's iCloud Private Relay leaves through these three.
  [13335, "Cloudflare (WARP, iCloud Private Relay)"],
  [36183, "Akamai (iCloud Private Relay)"],
  [54113, "Fastly (iCloud Private Relay)"],
]);

/** How many networks get a row of their own. */
const TOP = 20;

export interface NetworkSection {
  /** Why the filters leave the whole section blank, or null. */
  blocked: string | null;
  /** The visit log's visits since it kept their network, and PostHog's over the same days. */
  kpis: { visits: number | null; sessions: number | null; perSession: number | null };
  /** Since when the network is measured, and why a figure is blank. */
  note: string;
  byNetwork: Part;
}

const COL = (label: string, unit: Column["unit"]): Column => ({
  label,
  unit,
  info: "traffic.netVisits",
});

/** Where most of a network's visits came from, and in how many other countries ("SG +1"). */
function mainCountry(countries: Map<string, number>): string | null {
  const [top] = [...countries].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return top ? `${top[0]}${countries.size > 1 ? ` +${countries.size - 1}` : ""}` : null;
}

export function buildNetworks(input: {
  from: string;
  to: string;
  blocked: string | null;
  /** The visit log's networks (fetchVisitNetworks), or null when they couldn't be read. */
  read: NetworkRead | null;
  /** PostHog's visits of the range (fetchSessionGroups), or null when it wasn't read. */
  sessions: PostHogResult<SessionGroup[]> | null;
}): NetworkSection {
  const blank = (why: string | null): NetworkSection => ({
    blocked: input.blocked,
    kpis: { visits: null, sessions: null, perSession: null },
    note: "",
    byNetwork: { table: null, why },
  });
  if (input.blocked) return blank(null);
  if (!input.read) return blank("The visit log could not be read just now.");
  const { first } = input.read;
  if (!first)
    return blank(
      "No visit has a network yet: the visit log keeps it from the release that added it."
    );
  const since = rangeLabel(first, first);
  if (input.to < first)
    return blank(
      `The visit log keeps each visit's network from ${since}: pick a range that reaches it.`
    );

  // ---- visits per network, counted as the page counts visits (our redirect domains' are none)
  const cut = input.from < first;
  const visits = countedVisits(input.read.visits, cut ? first : input.from, input.to).filter(
    (v) => !REDIRECT_HOSTS.includes(v.ref ?? "")
  );
  const byAsn = new Map<number, { n: number; countries: Map<string, number> }>();
  let unrecorded = 0;
  for (const v of visits) {
    if (v.asn === null) {
      unrecorded++;
      continue;
    }
    const g = byAsn.get(v.asn) ?? { n: 0, countries: new Map<string, number>() };
    g.n++;
    if (v.country) g.countries.set(v.country, (g.countries.get(v.country) ?? 0) + 1);
    byAsn.set(v.asn, g);
  }
  const share = (n: number) => n / visits.length;
  const ranked = [...byAsn].sort((a, b) => b[1].n - a[1].n || a[0] - b[0]);
  const rest = ranked.slice(TOP).reduce((n, [, g]) => n + g.n, 0);

  // ---- PostHog's visits: read for the whole range, so set beside a range measured whole only
  const ph = !input.sessions
    ? { n: null, why: "PostHog was not read for this range." }
    : !input.sessions.ok
      ? { n: null, why: input.sessions.error }
      : cut
        ? {
            n: null,
            why: `PostHog visits: pick a range from ${since} on to set them beside the visit log's.`,
          }
        : {
            n: input.sessions.value
              .filter((g) => classifySource(g) !== "test")
              .reduce((n, g) => n + g.sessions, 0),
            why: null,
          };

  return {
    blocked: null,
    kpis: {
      visits: visits.length,
      sessions: ph.n,
      perSession: ph.n ? visits.length / ph.n : null,
    },
    note: [
      `Measuring since ${since}, when the visit log began keeping each visit's network (that day only in part). Nothing is left out yet.`,
      cut ? `Visits are counted from ${since}.` : null,
      ph.why,
    ]
      .filter(Boolean)
      .join(" "),
    byNetwork: {
      why: null,
      table: {
        columns: [
          { label: "Network", unit: "text" },
          COL("Visits", "count"),
          COL("Share", "pct"),
          COL("Country", "text"),
        ],
        rows: [
          ...ranked.slice(0, TOP).map(([asn, g]) => ({
            label: NETWORK_NAMES.has(asn) ? `AS${asn} · ${NETWORK_NAMES.get(asn)}` : `AS${asn}`,
            values: [g.n, share(g.n), mainCountry(g.countries)],
          })),
          ...(rest
            ? [
                {
                  label: `Other networks (${ranked.length - TOP})`,
                  values: [rest, share(rest), null],
                },
              ]
            : []),
          ...(unrecorded
            ? [{ label: "No network recorded", values: [unrecorded, share(unrecorded), null] }]
            : []),
        ],
        note: `A network is its AS number; we name a few large cloud and hosting ones, and the relays people browse through. The ${TOP} with the most visits get a row. Country: where most of a network's visits came from, and in how many other countries. No network recorded: CloudFront named none.`,
      },
    },
  };
}
