"use client";

import { useState, type ReactNode } from "react";

import { shortDate } from "@features/admin/server/ap/days";
import { EMPTY, fmt } from "@features/admin/server/ap/format";
import type { CohortRow, GuideFigures, MiraPayload } from "@features/admin/server/ap/mira";
import {
  BODY_CONFIDENCE_GUIDE,
  GUIDE_PRICE_CENTS,
  GUIDES,
  guideEuros,
} from "@features/guide-purchase/logic/journey";
import { ANON_FREE_CHATS, MVP_ONLY, NAV_PLACES, type NavPlace } from "@features/mira/server/config";
import { useAdminFetch } from "@features/admin/ui/hooks/useAdminFetch";
import { isProductionSite } from "@shared/env/is-non-prod-deploy";
import { getCsrfToken } from "@shared/http/csrf-client";

import ApFilterBar from "./ApFilterBar";
import ApMiraCoaches from "./ApMiraCoaches";
import { ApMiraFeedback } from "./ApMiraFeedback";
import { RatingsCard } from "./ApMiraRatings";
import { ApMiraJournal } from "./ApMiraJournal";
import { bucketTitles } from "./hover";
import {
  Bar,
  Busy,
  Card,
  Failed,
  KpiTileV2,
  Loading,
  PageHeader,
  RangeLine,
  SectionHead,
  SectionNav,
  StatBox,
  TileGrid,
  useHashScroll,
} from "./kit";
import { useApFilters } from "./useApFilters";

/**
 * Mira (beta): Marcus's four "MVP success" boards (Overview, Engagement & retention, Outcomes &
 * satisfaction, Nudge emails) as sections of one page, in AP's style. Real figures only: what
 * nothing records yet says "Not measured yet" and why, and no target has been set.
 */
type Data = MiraPayload;

const SECTIONS = [
  { id: "overview", label: "Overview" },
  { id: "engagement", label: "Engagement & retention" },
  { id: "outcomes", label: "Outcomes & satisfaction" },
  { id: "nudges", label: "Nudge emails" },
];

const PURPLE = "#795fc8";
const LAVENDER = "#9d8ad7";
const VIOLET = "#4000b6";
const HEAD = "px-3 py-2.5 text-[11px] font-bold uppercase tracking-[0.08em] text-ap-muted";
const NOTE = "m-0 text-xs leading-relaxed text-ap-muted";
const pct = (v: number | null) => fmt("pct", v);
const count = (n: number) => fmt("count", n);
const share = (a: number, b: number) => (b ? a / b : null);
/** What the page says of a part of Mira the MVP hides (features/mira/server/config.ts MVP_ONLY). */
const HIDDEN = "Hidden in the MVP since 2 Dec 2026";
/**
 * A card for a part the MVP hides shows when the range counted something there (never drop a
 * figure); with nothing to count it is one line that says why.
 */
const shown = (...counted: number[]) => !MVP_ONLY || counted.some((n) => n > 0);

export default function ApMira() {
  const { params } = useApFilters();
  const { data, loading, error, refetch } = useAdminFetch<Data>("/api/admin/ap/mira", params);
  useHashScroll(Boolean(data));
  return (
    <>
      <div className="flex flex-col gap-4">
        <PageHeader
          crumbs={["AI coach", "Mira (beta)"]}
          title="Mira (beta)"
          description="How Mira’s beta is doing against the guiding goals: conversion, engagement, therapeutic success, satisfaction, retention and user familiarity."
        />
        <SectionNav label="Mira sections" sections={SECTIONS} ready={Boolean(data)} />
      </div>
      <ApFilterBar
        fixed={["assessment", "funnel", "source", "device", "tier", "visitor"]}
        fixedNote="Mira is a product of her own, so only the period applies: every chat with her counts, signed in or not."
      />
      {loading && !data && <Loading label="the Mira page" />}
      {error && <Failed message={error} onRetry={refetch} />}
      {data && (
        <Busy busy={loading}>
          <RangeLine
            data={data}
            // Staging reads its own database: never call that production's (DATA-8).
            sources={`${isProductionSite() ? "Production database" : "This deployment’s database"} (Mira’s tables)`}
            trend={data.tiles.conversations?.trend}
          />
          <Overview data={data} />
          <Engagement data={data} />
          <Outcomes data={data} />
          <Board
            id="nudges"
            title="Daily nudge emails"
            description="How the daily nudges perform by type: opens, clicks, the conversations they start, how many messages those have, and unsubscribes."
          >
            <p className="m-0 text-sm font-semibold text-ap-ink">
              {data.nudgeStatus.on
                ? `Switched on (MIRA_NUDGES_ENABLED): ${count(data.nudgeStatus.accounts)} ${data.nudgeStatus.accounts === 1 ? "account" : "accounts"} can get one today.`
                : "Switched off on this server (MIRA_NUDGES_ENABLED): no nudge goes out."}{" "}
              <span className="font-normal text-ap-muted">
                An account can get one with nudges on in Settings and its chats remembered, unless
                it stopped or paused them or is under 18; the team is left out.
              </span>
            </p>
            <Tiles
              data={data}
              keys={[
                "nudgesSent",
                "nudgeOpen",
                "nudgeCtr",
                "nudgeStarted",
                "nudgeMessages",
                "nudgeUnsub",
              ]}
            />
            <NudgeTypes data={data} />
          </Board>
          <p className={NOTE}>
            The team is left out: accounts with a team address (ADMIN_TEST_EMAIL_REGEX, @loveiq.org
            by default) and the browsers they signed in from, and, from 20 Nov 2026, team browsers
            (one signed in to AP, marked below, or one of our probes) with every account created or
            signed in from them and all they did before. A team member&rsquo;s browser that was
            never marked can&rsquo;t be told from a visitor&rsquo;s, so it is counted. A deleted
            account&rsquo;s events lose both links: they still count in the totals (thumbs, crises,
            NPS answers) but no longer as a person, and its messages make no conversation.
          </p>
          <TeamBrowser />
        </Busy>
      )}
    </>
  );
}

/**
 * "This browser counts as team": its Mira events and accounts stay out of the numbers
 * (shared/http/team-cookie.ts). The cookie is httpOnly, so the server reads and sets it.
 */
function TeamBrowser() {
  const url = "/api/admin/ap/team-browser";
  const { data } = useAdminFetch<{ team?: boolean }>(url);
  const [saved, setSaved] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const team = saved ?? data?.team === true;
  const toggle = async () => {
    setBusy(true);
    setFailed(false);
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-csrf-token": getCsrfToken() },
      body: JSON.stringify({ team: !team }),
    }).catch(() => null);
    const body = res?.ok
      ? ((await res.json().catch(() => null)) as { team?: boolean } | null)
      : null;
    if (typeof body?.team === "boolean") setSaved(body.team);
    else setFailed(true);
    setBusy(false);
  };
  return (
    <div className="flex flex-col gap-1">
      <label className="flex items-center gap-2 text-sm font-semibold text-ap-ink">
        <input
          type="checkbox"
          className="h-4 w-4 accent-ap-purple"
          checked={team}
          disabled={!data || busy}
          onChange={() => void toggle()}
        />
        This browser counts as team
      </label>
      <p className={NOTE}>
        {failed
          ? "Not saved. Please try again."
          : "Its Mira chats and accounts stay out of these numbers. Every AP sign-in turns it on; turn it off on a browser someone outside the team uses."}
      </p>
    </div>
  );
}

/** A card for a part of Mira the MVP hides, with nothing to count in the range. */
function Hidden({ id, title }: { id: string; title: string }) {
  return (
    <Card id={id} labelledBy={`h-${id}`}>
      <SectionHead
        id={`h-${id}`}
        level={3}
        title={title}
        description={`${HIDDEN}: Mira shows only the chat, the sign-up and Settings (and since 11 Dec 2026 the paid body confidence guide), so there is nothing to count.`}
      />
    </Card>
  );
}

/** One of the design's boards: a heading over its tiles and cards. */
function Board({
  id,
  title,
  description,
  children,
}: {
  id: string;
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <section
      id={id}
      aria-labelledby={`h-${id}`}
      className="flex scroll-mt-20 flex-col gap-4 lg:scroll-mt-6"
    >
      <div className="flex flex-col gap-1.5">
        <h2
          id={`h-${id}`}
          className="m-0 font-serif text-[28px] font-semibold leading-tight text-ap-ink"
        >
          {title}
        </h2>
        <p className="m-0 text-[15px] leading-relaxed text-ap-body">{description}</p>
      </div>
      {children}
    </section>
  );
}

function Tiles({ data, keys }: { data: Data; keys: string[] }) {
  const titles = bucketTitles(data.range.from, data.range.to);
  return (
    <TileGrid min={170}>
      {keys.map((k) => {
        const t = data.tiles[k]!;
        return (
          <KpiTileV2
            key={k}
            tile={t}
            foot
            titles={titles}
            digits={k === "stickiness" ? 2 : undefined}
          />
        );
      })}
    </TileGrid>
  );
}

function Overview({ data }: { data: Data }) {
  return (
    <Board
      id="overview"
      title="Overview"
      description="Conversations, the 10-conversation mark, sign-ups, the way from a first message to an account, and how the guides sell."
    >
      <Tiles data={data} keys={["conversations", "passTen", "signups", "signupRate", "nps"]} />
      <p className={NOTE}>
        Conversations: a person&rsquo;s messages split wherever more than 30 minutes pass between
        two; each part with 3 or more messages is a conversation, counted when its 3rd message is
        sent, signed in or not. Pass 10 conversations: of the people with a conversation in the
        range, the share with 10 or more since the beta began. CVR: of the people who started a chat
        signed out in the range, the share who created a free account after it, by the range&rsquo;s
        last day. Signed-up users: free accounts created in the range; a deleted account drops out.
        NPS: the share of 9&ndash;10 answers minus the share of 0&ndash;6, from &minus;100 to +100.
      </p>
      <Scorecard data={data} />
      <Funnel data={data} />
      <StyleTipCard data={data} />
      <MenuCard data={data} />
      <ToolsCard data={data} />
      <WhatsAppCard data={data} />
      <SignInCard data={data} />
      <Sources data={data} />
      {(data.guides ?? [null]).map((g) => (
        <GuideCard key={g?.id ?? "unread"} data={data} g={g} />
      ))}
    </Board>
  );
}

/** Each place's name as the sidebar shows it. */
const PLACE_NAMES: Record<NavPlace, string> = {
  home: "Home",
  journal: "Daily journal",
  goals: "Challenges & goals",
  assessments: "Assessments",
  recordings: "Voice sessions",
  coaches: "Coaches",
  guide: "Guide",
  settings: "Settings",
};

/**
 * The sidebar and the phone menu (29 Nov 2026): whether signed-in people use it to go back into
 * their chats, start a new one and reach Settings, the MVP's only places (Home and the rest are
 * hidden since 2 Dec 2026).
 */
function MenuCard({ data }: { data: Data }) {
  const m = data.menu;
  return (
    <FunnelCard
      id="menu"
      title="Sidebar & menu"
      description="Whether signed-in people use the sidebar (wide screens) and the menu (phones) to go back into their chats, start a new one and reach Settings: the MVP’s only places since 2 Dec 2026, when Home and the rest were hidden."
      base={m.people}
      rows={[
        [
          "Used the sidebar or menu",
          m.used,
          "Opened a place or a chat from it, or started a new chat there",
        ],
        // The MVP's sidebar lists only the chats and Settings: no other place opens from it.
        ...NAV_PLACES.filter((p) => p === "settings" || shown(m.places[p])).map(
          (p): [string, number, string] => [
            `Opened ${PLACE_NAMES[p]}`,
            m.places[p],
            "From the sidebar or the menu",
          ]
        ),
        ["Went back into a chat", m.chats, "Picked an earlier chat from the list"],
        ["Started a new chat", m.newChats, "With New chat in the sidebar or the menu"],
        ["Opened the phone menu", m.menu, "Phones and tablets, from the chat’s header"],
        ["Closed the sidebar", m.closed, "Wide screens, to its rail of icons"],
        ["Searched their chats", m.search, "Search chats in the sidebar or the menu, or ⌘K"],
        [
          "Signed out: tried a part that needs an account",
          m.guestLocked,
          "Search chats or Your chats, in the sidebar or the menu",
          m.guests,
        ],
        [
          "Signed out: went on to sign up",
          m.guestSignup,
          "Sign up free or Sign in, in the sidebar, the menu or its prompt",
          m.guests,
        ],
        ["Pinned a chat", m.pinned, "From the chat’s ⋯ in the list"],
        ["Renamed a chat", m.renamed, "From the chat’s ⋯ in the list"],
        ["Had a chat named by Mira", m.titled, "Mira names a chat from its first words"],
      ]}
      note={`People: signed-in accounts that opened the chat or used the sidebar or menu in the range; each counts once per row. The two signed-out rows count browsers without an account, of the ${count(m.guests)} that opened the chat or used the sidebar or menu in the range. Recorded from 2 Dec 2026, the sidebar’s release.${MVP_ONLY ? ` ${HIDDEN}: the sidebar lists only the chats and Settings, so no other place opens from it.` : ""}`}
    />
  );
}

/** Mira's reply tools (29 Nov 2026): Stop, Edit, Shorter, More practical, Copy, suggestions. */
function ToolsCard({ data }: { data: Data }) {
  const t = data.tools;
  return (
    <FunnelCard
      id="reply-tools"
      title="Reply tools"
      description="Whether people who write to Mira use the tools around her replies, and her suggestions for what to say next."
      base={t.people}
      rows={[
        ["Stopped a reply", t.stopped, "The Stop button while she writes"],
        ["Edited their message", t.edited, "Edit on their last message (signed in)"],
        ["Asked for it shorter", t.shorter, "Shorter under her last reply (signed in)"],
        [
          "Asked for it more practical",
          t.practical,
          "More practical under her last reply (signed in)",
        ],
        ["Copied a reply", t.copied, "The copy button under a reply"],
        ["Had a reply read aloud", t.readAloud, "Read aloud under a reply"],
        ["Dictated a message", t.dictated, "The microphone in the message box"],
        [
          "Were offered suggestions",
          t.followShown,
          "What they might say next, under her reply (signed in)",
        ],
        ["Used a suggestion", t.followUsed, "Tapped one of them"],
      ]}
      note="People: an account, or a browser before it signs in, that wrote to Mira in the range; each counts once per row. Recorded from 2 Dec 2026, the tools’ release."
    />
  );
}

/** Mira on WhatsApp (1 Jan 2027); nothing to show until somebody uses it. */
function WhatsAppCard({ data }: { data: Data }) {
  const w = data.whatsapp;
  if (w.people === 0) return null;
  return (
    <FunnelCard
      id="whatsapp"
      title="WhatsApp"
      description="How many accounts connect WhatsApp to Mira, and how many write to her there."
      base={w.people}
      rows={[
        ["Asked for a link", w.asked, "Ticked the box in Settings and got a link with a code"],
        ["Connected", w.connected, "Sent the code from their own WhatsApp"],
        ["Wrote to Mira there", w.wrote, "At least one message she answers"],
        ["Disconnected", w.left, "In Settings, or by writing STOP"],
      ]}
      note="People: accounts that did any of this in the range; each counts once per row. Their messages and Mira’s replies there also count in the figures above, as in the web chat."
    />
  );
}

/** The "Make Mira yours" tip on the chat's coaching-style button: shown, opened, a style saved. */
function StyleTipCard({ data }: { data: Data }) {
  const { shown, opened, saved } = data.styleTip;
  return (
    <FunnelCard
      id="style-tip"
      title="“Make Mira yours” tip"
      description="How many people the coaching-style tip reaches, and how many open the panel and save a style."
      base={shown}
      rows={[
        ["Shown the tip", shown, "People who saw the tip after a reply of Mira’s, in the range"],
        ["Opened the panel from it", opened, "Of those shown it, in the range"],
        [
          "Saved a coaching style",
          saved,
          "Of those shown it, after the tip, by the range’s last day",
        ],
      ]}
      note="The tip shows once per browser, after one of Mira’s replies. People: an account, or a browser before it signs in. Saved styles count from either the tip or the header button. Recorded from 2 Dec 2026."
    />
  );
}

/**
 * "Sign-in" (22 Nov 2026): how people sign in (code, Google, passkey), how many accounts have a
 * passkey, how the "Use Face ID next time?" offer lands, and the account-safety moments.
 */
function SignInCard({ data }: { data: Data }) {
  const {
    byMethod,
    passkeys,
    offer,
    signedOutEverywhere,
    emailChanges,
    codesSent,
    chatsDeleted,
    accountsDeleted,
  } = data.signIn;
  const all = byMethod.email + byMethod.google + byMethod.passkey;
  const of = `of ${count(all)} sign-ins in the range`;
  return (
    <Card id="sign-in" labelledBy="h-sign-in">
      <SectionHead
        id="h-sign-in"
        level={3}
        title="Sign-in"
        description="How people sign in, how many use a passkey, and how often they sign out everywhere, change their email, or delete a chat or their account."
      />
      <div
        className="grid gap-3"
        style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(200px, 100%), 1fr))" }}
      >
        <StatBox
          stat={{ label: "With an emailed code", unit: "count", value: byMethod.email, note: of }}
        />
        <StatBox stat={{ label: "With Google", unit: "count", value: byMethod.google, note: of }} />
        <StatBox
          stat={{ label: "With a passkey", unit: "count", value: byMethod.passkey, note: of }}
        />
        <StatBox
          stat={{
            label: "Accounts with a passkey",
            unit: "pct",
            value: passkeys ? share(passkeys.accounts, passkeys.of) : null,
            note: passkeys
              ? `${count(passkeys.accounts)} of ${count(passkeys.of)} accounts, today`
              : "Not measured: the passkeys could not be read",
          }}
        />
        <StatBox
          stat={{
            label: "“Use Face ID next time?” accepted",
            unit: "pct",
            value: share(offer.accepted, offer.shown),
            note: `${count(offer.accepted)} of ${count(offer.shown)} times shown`,
          }}
        />
        <StatBox
          stat={{
            label: "Signed out everywhere",
            unit: "count",
            value: signedOutEverywhere,
            note: "times, in the range",
          }}
        />
        <StatBox
          stat={{
            label: "Changed their email",
            unit: "count",
            value: emailChanges,
            note: "in the range",
          }}
        />
        <StatBox
          stat={{
            label: "Sign-in codes emailed",
            unit: "count",
            value: codesSent,
            note: `to sign up or in; ${count(byMethod.email)} signed in with one`,
          }}
        />
        <StatBox
          stat={{
            label: "Chats deleted",
            unit: "count",
            value: chatsDeleted,
            note: "one at a time",
          }}
        />
        <StatBox
          stat={{
            label: "Accounts deleted",
            unit: "count",
            value: accountsDeleted,
            note: "in the range",
          }}
        />
      </div>
      <p className={NOTE}>
        Every sign-in counts, a returning person&rsquo;s too, so these are sign-ins, not people.
        &ldquo;Use Face ID next time?&rdquo; (Touch ID, Windows Hello, a fingerprint, by device) is
        offered once per browser after a code sign-in on a device that can make a passkey; accepted
        means a passkey was added from it. Chats deleted: one chat at a time, signed in or out
        (Settings&rsquo; &ldquo;delete all&rdquo; isn&rsquo;t counted here). A deleted account keeps
        no link to anyone, so one deleted from a team browser that was never marked counts too. The
        team is left out. Sign-ins with a code or Google, codes emailed and deleted accounts are
        recorded from 20 Nov 2026; passkeys, the Face ID offer, signing out everywhere, email
        changes and deleted chats from 2 Dec 2026.
      </p>
    </Card>
  );
}

/** One funnel as bars: each row's count and its share of `base`. */
/**
 * A row of a label, its bar and its figure. Under 640px the label takes a line of its own above
 * the bar: the three columns need 284px and a 320px phone's card has 246, so the figures ran past
 * it (round 4, 13 Dec 2026).
 */
const BAR_ROW =
  "grid grid-cols-[minmax(0,1fr)_110px] items-center gap-x-3 gap-y-1.5 sm:grid-cols-[minmax(150px,220px)_minmax(0,1fr)_110px]";
const BAR_LABEL = "col-span-2 sm:col-span-1";

function FunnelCard({
  id,
  title,
  description,
  base,
  rows,
  note,
}: {
  id: string;
  title: string;
  description: string;
  base: number;
  /** A row's own base, where it isn't the card's (the signed-out rows' browsers). */
  rows: Array<[label: string, n: number, note: string, base?: number]>;
  note: string;
}) {
  return (
    <Card id={id} labelledBy={`h-${id}`}>
      <SectionHead id={`h-${id}`} level={3} title={title} description={description} />
      <div className="flex max-w-[860px] flex-col gap-3">
        {rows.map(([label, n, rowNote, of = base]) => (
          <div
            key={label}
            className="grid grid-cols-[minmax(0,1fr)_110px] items-center gap-x-3 gap-y-1.5 sm:grid-cols-[minmax(150px,240px)_minmax(0,1fr)_110px]"
          >
            <span className={`${BAR_LABEL} flex flex-col`}>
              <span className="text-sm font-semibold">{label}</span>
              <span className="text-xs leading-snug text-ap-muted">{rowNote}</span>
            </span>
            <Bar pct={share(n, of)} color={PURPLE} />
            <span className="text-right text-sm font-bold tabular-nums">
              {count(n)} <span className="font-medium text-ap-muted">({pct(share(n, of))})</span>
            </span>
          </div>
        ))}
      </div>
      <p className={NOTE}>{note}</p>
    </Card>
  );
}

function Sources({ data }: { data: Data }) {
  const gtc = "minmax(150px,2fr) 110px 120px 140px 110px";
  return (
    <Card id="sources" labelledBy="h-sources">
      <SectionHead
        id="h-sources"
        level={3}
        title="Where people came from"
        description="The people who opened Mira in the range, by the link or site that brought them, and how many of them started a chat and created an account."
      />
      {data.sources.length === 0 ? (
        <p className="m-0 text-sm text-ap-muted">Nobody opened Mira in the range.</p>
      ) : (
        <div
          tabIndex={0}
          role="region"
          aria-label="Where people came from, scrolls sideways"
          className="overflow-x-auto rounded-[14px] border border-ap-line"
        >
          <div role="table" aria-label="Where people came from" style={{ minWidth: 630 }}>
            <div role="row" className="grid bg-ap-ground" style={{ gridTemplateColumns: gtc }}>
              {[
                "Source",
                "Opened Mira",
                "Started a chat",
                "Created an account",
                "Sign-up rate",
              ].map((h, i) => (
                <span key={h} role="columnheader" className={`${HEAD} ${i ? "text-right" : ""}`}>
                  {h}
                </span>
              ))}
            </div>
            {data.sources.map((r) => (
              <div
                key={r.label}
                role="row"
                className="grid items-center border-t border-ap-line"
                style={{ gridTemplateColumns: gtc }}
              >
                <span role="rowheader" className="break-all px-3 py-2.5 text-sm font-bold">
                  {r.label}
                </span>
                {[count(r.opened), count(r.started), count(r.accounts), pct(r.rate)].map((v, i) => (
                  <span key={i} role="cell" className="px-3 py-2.5 text-right text-sm tabular-nums">
                    {v}
                  </span>
                ))}
              </div>
            ))}
          </div>
        </div>
      )}
      <p className={NOTE}>
        A person counts under the first source recorded for them: a tagged link&rsquo;s source
        (utm_source), else the site that linked to Mira, else Direct. Not recorded: nothing was
        recorded before 21 Nov 2026. Started a chat and Created an account count the people who
        opened Mira in the range and did so in it; the sign-up rate is Created an account ÷ Opened
        Mira.
      </p>
    </Card>
  );
}

/** A guide's buy buttons, paywall notices and checkout failures, as its card writes them. */
const GUIDE_WORDS: Record<string, string> = {
  "landing-card": "landing page’s offer card",
  "landing-link": "landing page’s other buttons",
  "unlock-card": "paywall’s card",
  "unlock-sticky": "paywall’s bottom bar",
  "libido-report": "Libido Blueprint report’s card",
  none: "no notice",
  cancelled: "a cancelled checkout",
  invalid: "a link that didn’t open",
  unpaid: "a link to an unpaid checkout",
  refunded: "a link to a refunded purchase",
  error: "an error",
  unavailable: "checkout paused",
  rate_limited: "too many tries",
  expired: "page expired",
  failed: "failed",
  unreachable: "no connection",
  timeout: "no answer in 15 s",
};

/** "a 2 · b 1", most first; "none" when nothing was counted. */
const tallyText = (t: Record<string, number>) =>
  Object.entries(t)
    .sort((a, b) => b[1] - a[1])
    .map(([k, n]) => `${GUIDE_WORDS[k] ?? k} ${count(n)}`)
    .join(" · ") || "none";

/** The first guide's launch check by the team (11 Dec 2026, 22:25 to 22:33 Berlin). */
const LAUNCH_CHECK_DAY = "2026-12-11";

/**
 * One guide: its landing page, the buy buttons, the checkouts and what became of them, the guide
 * opened and, in the body confidence guide (sold since 11 Dec 2026), Mira inside it.
 */
function GuideCard({ data, g }: { data: Data; g: GuideFigures | null }) {
  const first = !g || g.id === BODY_CONFIDENCE_GUIDE;
  const title = GUIDES[g?.id ?? BODY_CONFIDENCE_GUIDE].name;
  const description = `Sold for ${guideEuros(GUIDE_PRICE_CENTS)}${first ? " since 11 Dec 2026" : ""}: how many people see its landing page, press Buy, pay and open the guide, and where a checkout goes wrong.`;
  if (!g) {
    return (
      <Card id="guide" labelledBy="h-guide">
        <SectionHead id="h-guide" level={3} title={title} description={description} />
        <p role="alert" className="m-0 text-sm text-ap-bad-ink">
          The guides&rsquo; events could not be read just now. Reload the page to try again.
        </p>
      </Card>
    );
  }
  const c = g.checkouts;
  const paid: Array<[string, number, string]> = c
    ? [["Paid", c.paid, "Checkouts opened in the range and paid: purchases, not people"]]
    : [];
  const mira: typeof paid = first
    ? [["Wrote to Mira in the guide", g.wroteToMira, "With her card inside the guide"]]
    : [];
  return (
    <FunnelCard
      id={first ? "guide" : `guide-${g.id}`}
      title={title}
      description={description}
      base={g.landing}
      rows={[
        ["Saw the landing page", g.landing, "The page that sells the guide"],
        ["Pressed Buy", g.pressedBuy, `Times, by button: ${tallyText(g.clicks)}`],
        ...paid,
        ["Opened the guide", g.opened, "The guide itself, on any device"],
        ...mira,
      ]}
      note={[
        "People: an account, or a browser before it signs in; the team is left out as everywhere on this page. Shares are of the people who saw the landing page, each row counted on its own.",
        c
          ? `Checkouts opened in the range: ${count(c.opened)} (paid ${count(c.paid)}, paid €0 with a code ${count(c.free)}, refunded ${count(c.refunded)}, expired unpaid ${count(c.expired)}, still open ${count(c.open)}). One from a team address or marked as a test is left out, with the browser it was opened in; an unpaid one has no address, so a team test that expired counts.`
          : "The checkouts could not be read just now: the Paid row is missing, not zero.",
        // The launch check: its checkouts and page views were marked as the team's on 13 Dec 2026.
        first && data.range.from <= LAUNCH_CHECK_DAY && data.range.to >= LAUNCH_CHECK_DAY
          ? "11 Dec 2026, 22:25 to 22:33 (Berlin) was the team's launch check: its checkouts and page views are marked as the team's and left out."
          : null,
        `Checkouts that didn’t open: ${tallyText(g.failures)}. Back on the paywall: ${tallyText(g.notices)}.`,
      ]
        .filter(Boolean)
        .join(" ")}
    />
  );
}

const GOALS: Array<[string, Array<[string, string]>]> = [
  [
    "Conversion",
    [
      ["signupRate", "User sign-up rate"],
      ["subscription", "Subscription rate"],
    ],
  ],
  [
    "Engagement",
    [
      ["passTen", "Pass 10 conversations"],
      ["dau", "DAU %"],
      ["wau", "WAU %"],
      ["timeSpent", "Daily time spent"],
    ],
  ],
  ["Therapeutic success", [["bodyImage", "Body image improvement"]]],
  ["Satisfaction", [["nps", "NPS"]]],
  [
    "Retention",
    [
      ["churn", "Subscriber churn"],
      ["weekFour", "Week-4 return rate"],
    ],
  ],
  ["User familiarity", [["profileDepth", "Profile depth"]]],
];

function Scorecard({ data }: { data: Data }) {
  return (
    <Card id="goals" labelledBy="h-goals">
      <SectionHead
        id="h-goals"
        level={3}
        title="Guiding goals scorecard"
        description="Every guiding goal with its current value. The team hasn’t set the targets yet, so no goal has a status."
      />
      <div
        className="grid gap-4"
        style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(260px, 100%), 1fr))" }}
      >
        {GOALS.map(([group, items]) => (
          <div key={group} className="flex flex-col rounded-[14px] border border-ap-line px-4 py-3">
            <h4 className="m-0 border-b border-ap-line pb-2 font-serif text-lg font-semibold">
              {group}
            </h4>
            {items.map(([key, label]) => {
              const t = data.tiles[key]!;
              return (
                <div
                  key={key}
                  className="flex flex-col gap-1 border-b border-ap-line py-3 last:border-b-0"
                >
                  <span className="text-sm font-bold">{label}</span>
                  <span className="flex flex-wrap items-baseline gap-x-2">
                    <span className="font-serif text-[24px] font-semibold tabular-nums">
                      {t.blocked ? EMPTY : fmt(t.unit, t.value)}
                    </span>
                    <span className="text-xs text-ap-muted">Target not set</span>
                  </span>
                  {t.blocked && <span className="text-xs text-ap-muted">{t.blocked}</span>}
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </Card>
  );
}

function Funnel({ data }: { data: Data }) {
  // The numbers before the bar, as kit's DataTable has them, so a phone shows them first.
  const gtc = "minmax(150px,1.4fr) 130px 100px minmax(180px,2fr)";
  const signups = data.tiles.signups?.value ?? 0;
  return (
    <Card id="funnel" labelledBy="h-funnel">
      <SectionHead
        id="h-funnel"
        level={3}
        title="From first message to subscriber"
        description="Where people drop off between opening Mira and paying. Bars show the share of everyone who opened her."
      />
      <div
        tabIndex={0}
        role="region"
        aria-label="From first message to subscriber, scrolls sideways"
        className="overflow-x-auto rounded-[14px] border border-ap-line"
      >
        <div role="table" aria-label="From first message to subscriber" style={{ minWidth: 640 }}>
          <div role="row" className="grid bg-ap-ground" style={{ gridTemplateColumns: gtc }}>
            <span role="columnheader" className={HEAD}>
              Step
            </span>
            <span role="columnheader" className={`${HEAD} text-right`}>
              People
            </span>
            <span role="columnheader" className={`${HEAD} text-right`}>
              Of step before
            </span>
            <span role="columnheader" className={HEAD}>
              Share of who opened Mira
            </span>
          </div>
          {data.funnel.map((s) => (
            <div
              key={s.key}
              role="row"
              className="grid items-center border-t border-ap-line"
              style={{ gridTemplateColumns: gtc }}
            >
              <span role="rowheader" className="flex flex-col gap-0.5 px-3 py-2.5">
                <span className="text-sm font-bold">{s.label}</span>
                <span className="text-xs leading-snug text-ap-muted">{s.note}</span>
              </span>
              <span role="cell" className="px-3 py-2.5 text-right text-sm font-bold tabular-nums">
                {s.n === null ? (
                  <span className="font-medium text-ap-muted">Not measured yet</span>
                ) : (
                  `${count(s.n)} · ${pct(s.ofFirst)}`
                )}
              </span>
              <span role="cell" className="px-3 py-2.5 text-right text-[13px] tabular-nums">
                {pct(s.ofPrev)}
              </span>
              <span role="cell" className="px-3 py-2.5">
                <Bar pct={s.ofFirst} color={PURPLE} />
              </span>
            </div>
          ))}
        </div>
      </div>
      <div
        className="grid gap-3"
        style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(220px, 100%), 1fr))" }}
      >
        <StatBox
          stat={{
            label: "Shown the sign-up card",
            unit: "count",
            value: data.gate,
            note: `People, each once: signed out, with their ${ANON_FREE_CHATS} free conversations used up (until 2 Dec 2026: 10 free messages)`,
          }}
        />
        <StatBox
          stat={{
            label: "Signed up with email",
            unit: "count",
            value: data.signupsBy.email,
            note: `of ${count(signups)} sign-ups in the range`,
          }}
        />
        <StatBox
          stat={{
            label: "Signed up with Google",
            unit: "count",
            value: data.signupsBy.google,
            note: `of ${count(signups)} sign-ups in the range`,
          }}
        />
      </div>
      <p className={NOTE}>
        People: an account, or a browser before it signs in (one that signs in counts as its
        account). Each step counts the people who also passed every step above it in the range. Gave
        consent: ticked the first-message consent in the range or before, or has an account (signing
        up asks for it). A real conversation: 3 or more messages with no gap of more than 30
        minutes, the 3rd sent in the range. Subscribed: paid plans start after the beta. A
        sign-up&rsquo;s method is that of the account&rsquo;s first sign-in. Chats with Mira from
        inside the body confidence guide record no opening, so they are not in this funnel; the
        guide&rsquo;s card below counts the people who wrote to her there.
      </p>
    </Card>
  );
}

function Engagement({ data }: { data: Data }) {
  const week4 = data.tiles.weekFour!;
  const fromNudges = data.tiles.reactivated!;
  const { coaches: k, goals: g, journal: j, weeklySessions: s } = data;
  return (
    <Board
      id="engagement"
      title="Engagement & retention"
      description="Whether people build a habit with Mira and keep coming back: active users, time spent, the 10-conversation mark and sign-up cohorts."
    >
      <Tiles data={data} keys={["dau", "wau", "stickiness", "timeSpent", "passTen"]} />
      <p className={NOTE}>
        DAU % and WAU %: each day, the share of the accounts open by then that sent a message that
        day, or in the 7 days to it, averaged over the range&rsquo;s days. Stickiness: DAU % ÷ WAU
        %. Daily time spent: each day, an account&rsquo;s time between its messages, counting only
        gaps of 5 minutes or less (a single message counts no time), averaged over the accounts that
        wrote that day, then over the range&rsquo;s days. Each tile&rsquo;s line is its figure per
        point of the range (hover a line to read it).
      </p>
      <PerUser data={data} />
      <Cohorts
        id="cohort-conversations"
        title="Conversations over time by cohort"
        description="How many conversations users have, week by week after signing up."
        rows={data.cohorts}
        read={(c, users) => {
          const avg = c.convos / users;
          return [Math.min(1, avg / 10), fmt("ratio", avg)];
        }}
        note="Average conversations per user so far (3 or more messages with no gap of more than 30 minutes; every one since the beta began, anonymous ones before signing up too), by the end of each week. Weeks run Monday to Sunday, Berlin time; a week shows once it is over."
      />
      <Cohorts
        id="retention"
        title="Retention by sign-up week"
        description="Do people keep coming back after signing up?"
        rows={data.cohorts}
        users
        read={(c, users) => [c.active / users, pct(c.active / users)]}
        note="Share of each sign-up week who sent Mira a message in each week after it (week 0 is the sign-up week). Week 4 is the beta’s retention proxy until paid plans and churn start."
      />
      <Card id="churn" labelledBy="h-churn">
        <SectionHead
          id="h-churn"
          level={3}
          title="Retention and churn"
          description="Churn starts with paid plans; until then, week-4 returns stand in for it."
        />
        <div
          className="grid gap-3"
          style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(220px, 100%), 1fr))" }}
        >
          <StatBox
            stat={{
              label: "Subscriber churn",
              unit: "pct",
              value: null,
              note: "Not measured yet: paid plans start after the beta.",
            }}
          />
          <StatBox
            stat={{
              label: "Week-4 return rate",
              unit: "pct",
              value: week4.value,
              prev: week4.prev,
              note: week4.foot,
            }}
          />
          <StatBox
            stat={{
              label: "Reactivated by nudges",
              unit: "pct",
              value: fromNudges.value,
              prev: fromNudges.prev,
              note: fromNudges.foot,
            }}
          />
        </div>
        <p className={NOTE}>
          Week-4 return rate: of the accounts whose sign-up week&rsquo;s week 4 is over by the
          range&rsquo;s last day, the share who sent a message in it. Reactivated by nudges: of the
          people a nudge sent in the range reached after 7 or more days without a message, the share
          who wrote to Mira within 48 hours of it.
        </p>
      </Card>
      {shown(
        k.roster.views,
        k.finder.started,
        k.picks.views,
        k.emptySearches.home,
        k.emptySearches.roster,
        ...k.notify.map((r) => r.allTime)
      ) ? (
        <ApMiraCoaches k={k} />
      ) : (
        <Hidden id="coaches" title="Coaches & picks" />
      )}
      {/* A failed read still says so: it may be a fault, not just a hidden feature. */}
      {!g || shown(g.people, g.viaMira, g.byHand, g.suggested, g.weekOld, g.weeklyLoggers) ? (
        <GoalsCard data={data} />
      ) : (
        <Hidden id="challenges-goals" title="Challenges & goals" />
      )}
      <VoiceCard data={data} />
      <VersionsCard data={data} />
      {/* The daily journal's card (features/admin/server/ap/mira-journal.ts). */}
      {!j || shown(j.journalers, j.reminders, j.sharing) ? (
        <ApMiraJournal journal={j} />
      ) : (
        <Hidden id="journal" title="Journal" />
      )}
      {shown(s.scheduled, s.active, s.reminders, s.attended, s.cancelled) ? (
        <WeeklySessions data={data} />
      ) : (
        <Hidden id="weekly-sessions" title="Weekly sessions" />
      )}
    </Board>
  );
}

/** Talking to Mira by voice (22 Nov 2026): sessions, people, length, key points read, on-device. */
function VoiceCard({ data }: { data: Data }) {
  const v = data.voice;
  return (
    <Card id="voice" labelledBy="h-voice">
      <SectionHead
        id="h-voice"
        level={3}
        title="Voice"
        description="Talking to Mira out loud: how many sessions and people, how long they talk, whether they come back to a session's key points, and where speech became text."
      />
      <div
        className="grid gap-3"
        style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(200px, 100%), 1fr))" }}
      >
        <StatBox
          stat={{
            label: "Voice sessions",
            unit: "count",
            value: v.sessions,
            note: `by ${count(v.people)} ${v.people === 1 ? "person" : "people"}`,
          }}
        />
        <StatBox
          stat={{
            label: "Median length",
            unit: "mmss",
            value: v.median,
            note: "per session, minutes:seconds",
          }}
        />
        <StatBox
          stat={{
            label: "Key points opened later",
            unit: "pct",
            ...(shown(v.withPoints)
              ? {
                  value: share(v.opened, v.withPoints),
                  note: `${count(v.opened)} of ${count(v.withPoints)} kept sessions with key points`,
                }
              : { value: null, note: `${HIDDEN}: a voice session’s page doesn’t open` }),
          }}
        />
        <StatBox
          stat={{
            label: "Speech on the device",
            unit: "pct",
            value: share(v.device, v.sessions),
            note: "the rest used the browser's speech service",
          }}
        />
      </div>
      <p className={NOTE}>
        A voice session: from Talk to End (or the page closing) with at least one spoken turn,
        counted when it ends in the range, signed in or not. People: an account, or a browser before
        it signs in. Length: from the session&rsquo;s start to its end. Key points opened later: of
        the sessions kept with key points (signed in, &ldquo;Remember our conversations&rdquo; on)
        that ended in the range, the share whose page was opened by the range&rsquo;s last day.
        Speech on the device: Chrome turned speech into text on the device; otherwise the
        browser&rsquo;s own service did (Apple&rsquo;s or Google&rsquo;s). Never audio, never words:
        ids and numbers only. Recorded from 2 Dec 2026, voice&rsquo;s release.
      </p>
    </Card>
  );
}

/** Replies per settings version (2 Dec 2026): what each published version of Mira's settings did. */
function VersionsCard({ data }: { data: Data }) {
  const rows = data.versions;
  return (
    <Card id="versions" labelledBy="h-versions">
      <SectionHead
        id="h-versions"
        level={3}
        title="Replies by settings version"
        description="Which published settings wrote Mira’s replies that are still stored, and how those replies were rated."
      />
      {rows === null ? (
        <p className={NOTE}>Not measured: the replies could not be read.</p>
      ) : rows.length === 0 ? (
        <p className={NOTE}>No replies in this range.</p>
      ) : (
        <div
          tabIndex={0}
          role="region"
          aria-label="Replies by settings version, scrolls sideways"
          className="max-w-[860px] overflow-x-auto"
        >
          <table className="w-full min-w-[420px] border-collapse text-sm tabular-nums">
            <caption className="sr-only">Replies by settings version</caption>
            <thead>
              <tr className="border-b border-ap-line text-left">
                <th scope="col" className={HEAD}>
                  Settings
                </th>
                <th scope="col" className={`${HEAD} text-right`}>
                  Stored replies
                </th>
                <th scope="col" className={`${HEAD} text-right`}>
                  Rated
                </th>
                <th scope="col" className={`${HEAD} text-right`}>
                  Thumbs up
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.version ?? "code"} className="border-b border-ap-line last:border-0">
                  <th scope="row" className="px-3 py-2 text-left font-medium">
                    {r.version === null ? "In code" : `Version ${r.version}`}
                  </th>
                  <td className="px-3 py-2 text-right">{count(r.replies)}</td>
                  <td className="px-3 py-2 text-right">{count(r.rated)}</td>
                  <td className="px-3 py-2 text-right">{pct(share(r.ups, r.rated))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className={NOTE}>
        Mira&rsquo;s replies written in the range that are still stored, the team left out: a chat
        she didn&rsquo;t keep (signed out before 2 Dec 2026, or with &ldquo;Remember our
        conversations&rdquo; off) stores none, and deleting a chat or an account deletes its
        replies, so this is fewer than the replies she gave. Rated: replies with a thumb; thumbs up:
        the share of those. &ldquo;In code&rdquo; is every reply the settings in code wrote, which
        includes all of them before the coach studio. Versions are recorded from 2 Dec 2026, the
        coach studio&rsquo;s release.
      </p>
    </Card>
  );
}

function PerUser({ data }: { data: Data }) {
  return (
    <Card id="per-user" labelledBy="h-per-user">
      <SectionHead
        id="h-per-user"
        level={3}
        title="Conversations per user"
        description="How far the people with a conversation in the range have got with Mira, since the beta began."
      />
      <div className="flex max-w-[860px] flex-col gap-2.5">
        {data.perUser.map((b) => (
          <div
            key={b.label}
            className="grid grid-cols-[minmax(0,1fr)_110px] items-center gap-x-3 gap-y-1.5 sm:grid-cols-[110px_minmax(0,1fr)_110px]"
          >
            <span className={`${BAR_LABEL} text-sm font-semibold`}>{b.label}</span>
            <Bar pct={b.share} color={b.pastTen ? VIOLET : LAVENDER} height={12} />
            <span className="text-right text-sm font-bold tabular-nums">
              {pct(b.share)} <span className="font-medium text-ap-muted">({count(b.n)})</span>
            </span>
          </div>
        ))}
      </div>
      <p className={NOTE}>Darker bars: people past the 10-conversation mark.</p>
    </Card>
  );
}

/**
 * A share 0..1 as the cell's purple. The figures stay ink: white read 3.4:1 even on the darkest
 * cell (#947fd3), ink 5.5:1 there (round 4, 13 Dec 2026).
 */
export function heat(v: number): { background: string; color: string } {
  const a = Math.max(0, Math.min(1, v));
  return { background: `rgba(121,95,200,${(0.08 + a * 0.72).toFixed(2)})`, color: "#161021" };
}

function Cohorts({
  id,
  title,
  description,
  rows,
  read,
  note,
  users = false,
}: {
  id: string;
  title: string;
  description: string;
  rows: CohortRow[];
  /** A cell's shade (0..1) and its figure as written. */
  read: (c: { active: number; convos: number }, users: number) => [number, string];
  note: string;
  users?: boolean;
}) {
  const weeks = rows[0]?.cells.length ?? 8;
  return (
    <Card id={id} labelledBy={`h-${id}`}>
      <SectionHead id={`h-${id}`} level={3} title={title} description={description} />
      {rows.length === 0 ? (
        <p className="m-0 text-sm text-ap-muted">No sign-ups by the range&rsquo;s last day yet.</p>
      ) : (
        <div
          tabIndex={0}
          role="region"
          aria-label={`${title}, scrolls sideways`}
          className="overflow-x-auto rounded-[14px] border border-ap-line"
        >
          <table className="w-full min-w-[720px] border-collapse text-sm">
            <thead className="bg-ap-ground">
              <tr>
                <th scope="col" className={`${HEAD} text-left`}>
                  Sign-up week
                </th>
                {users && (
                  <th scope="col" className={`${HEAD} text-right`}>
                    Users
                  </th>
                )}
                {Array.from({ length: weeks }, (_, k) => (
                  <th key={k} scope="col" className={`${HEAD} text-center`}>
                    Wk {k}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.week} className="border-t border-ap-line">
                  <th scope="row" className="px-3 py-2.5 text-left font-semibold">
                    Week of {shortDate(r.week)}
                  </th>
                  {users && <td className="px-3 py-2.5 text-right tabular-nums">{r.users}</td>}
                  {r.cells.map((c, k) => {
                    if (!c) return <td key={k} />;
                    const [v, text] = read(c, r.users);
                    return (
                      <td key={k} className="px-3 py-2.5 text-center tabular-nums" style={heat(v)}>
                        {text}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className={NOTE}>{note}</p>
    </Card>
  );
}

function Outcomes({ data }: { data: Data }) {
  const b = data.bodyCheck;
  const { checks, supportShown, miraUse } = data.selfChecks;
  return (
    <Board
      id="outcomes"
      title="Outcomes & satisfaction"
      description="Whether Mira actually helps: body-image change, satisfaction, how well she knows each user, and safety."
    >
      <Tiles data={data} keys={["bodyImage", "nps", "helpful", "profileDepth"]} />
      <p className={NOTE}>
        Helpful answers: thumbs up of all the thumbs given on Mira&rsquo;s replies in the range,
        signed in or not; most replies are never rated.
      </p>
      <Chips data={data} />
      <Topics data={data} />
      {shown(b.pairs, b.offered, b.started, b.baselines, b.followUps) ? (
        <Therapeutic data={data} />
      ) : (
        <Hidden id="therapeutic" title="Therapeutic success" />
      )}
      {shown(...checks.flatMap((c) => [c.started, c.finished]), supportShown, miraUse.of) ? (
        <SelfChecks data={data} />
      ) : (
        <Hidden id="self-checks" title="Self-checks" />
      )}
      <Satisfaction data={data} />
      <RatingsCard data={data} />
      <ApMiraFeedback feedback={data.feedback ?? null} />
      <Knows data={data} />
      <SettingsCard data={data} />
      <Safety data={data} />
    </Board>
  );
}

function Chips({ data }: { data: Data }) {
  const gtc = "minmax(150px,2fr) 110px 140px 190px";
  return (
    <Card id="starter-chips" labelledBy="h-starter-chips">
      <SectionHead
        id="h-starter-chips"
        level={3}
        title="Most used starter chips"
        description="Which suggested prompts people tap to start a chat, and which lead to a real conversation."
      />
      <div
        tabIndex={0}
        role="region"
        aria-label="Most used starter chips, scrolls sideways"
        className="overflow-x-auto rounded-[14px] border border-ap-line"
      >
        <div role="table" aria-label="Most used starter chips" style={{ minWidth: 590 }}>
          <div role="row" className="grid bg-ap-ground" style={{ gridTemplateColumns: gtc }}>
            {[
              "Starter chip",
              "Chats opened",
              "Share of new chats",
              "Became a real conversation",
            ].map((h, i) => (
              <span key={h} role="columnheader" className={`${HEAD} ${i ? "text-right" : ""}`}>
                {h}
              </span>
            ))}
          </div>
          {data.chips.map((c) => (
            <div
              key={c.label}
              role="row"
              className="grid items-center border-t border-ap-line"
              style={{ gridTemplateColumns: gtc }}
            >
              <span role="rowheader" className="px-3 py-2.5 text-sm font-bold">
                {c.label}
              </span>
              <span role="cell" className="px-3 py-2.5 text-right text-sm tabular-nums">
                {count(c.chats)}
              </span>
              <span role="cell" className="px-3 py-2.5 text-right text-sm tabular-nums">
                {pct(c.share)}
              </span>
              <span role="cell" className="px-3 py-2.5 text-right text-sm tabular-nums">
                {pct(c.real)}
              </span>
            </div>
          ))}
        </div>
      </div>
      <p className={NOTE}>
        The range&rsquo;s new chats by their first message: a starter chip, or the person&rsquo;s
        own words. A real conversation: 3 or more messages before a gap of more than 30 minutes. A
        chat whose first message was a crisis message records no chip, nor do chats before 20 Nov
        2026: both are left out. A chip from the list Mira offered until 2 Dec 2026 shows with that
        date, only where it opened a chat in the range.
      </p>
    </Card>
  );
}

function Topics({ data }: { data: Data }) {
  const gtc = "minmax(150px,2.2fr) 100px 110px 90px";
  const arrow = (now: number | null, before: number | null) => {
    if (now === null || before === null) return { sign: EMPTY, label: "no earlier period" };
    const d = now - before;
    if (Math.abs(d) < 0.02) return { sign: "→", label: "about the same as before" };
    return d > 0 ? { sign: "↗", label: "up on before" } : { sign: "↘", label: "down on before" };
  };
  return (
    <Card id="prompts" labelledBy="h-prompts">
      <SectionHead
        id="h-prompts"
        level={3}
        title="Most common prompts"
        description="What people bring to Mira in their own words, grouped into topics."
      />
      <div
        tabIndex={0}
        role="region"
        aria-label="Most common prompts, scrolls sideways"
        className="overflow-x-auto rounded-[14px] border border-ap-line"
      >
        <div role="table" aria-label="Most common prompts" style={{ minWidth: 450 }}>
          <div role="row" className="grid bg-ap-ground" style={{ gridTemplateColumns: gtc }}>
            {["Topic", "New chats", "Share", "Trend"].map((h, i) => (
              <span key={h} role="columnheader" className={`${HEAD} ${i ? "text-right" : ""}`}>
                {h}
              </span>
            ))}
          </div>
          {data.topics.map((t) => {
            const a = arrow(t.share, t.prevShare);
            return (
              <div
                key={t.id}
                role="row"
                className="grid items-center border-t border-ap-line"
                style={{ gridTemplateColumns: gtc }}
              >
                <span role="rowheader" className="flex flex-col px-3 py-2.5">
                  <span className="text-sm font-bold">{t.label}</span>
                  {t.example ? (
                    <span className="text-xs text-ap-muted">&ldquo;{t.example}&rdquo;</span>
                  ) : null}
                </span>
                <span role="cell" className="px-3 py-2.5 text-right text-sm tabular-nums">
                  {count(t.chats)}
                </span>
                <span role="cell" className="px-3 py-2.5 text-right text-sm tabular-nums">
                  {pct(t.share)}
                </span>
                <span
                  role="cell"
                  aria-label={a.label}
                  title={a.label}
                  className="px-3 py-2.5 text-right text-sm"
                >
                  {a.sign}
                </span>
              </div>
            );
          })}
        </div>
      </div>
      <p className={NOTE}>
        The range&rsquo;s new chats opened in the person&rsquo;s own words (a starter chip is in the
        table above), by the topic Mira gave the first message; only the topic is kept, never the
        words. The quotes are the design&rsquo;s paraphrased examples, not anyone&rsquo;s message.
        The trend compares each share with the period before, when the page compares; weight and
        shape topics route through Mira&rsquo;s safety rules.{" "}
        {data.untopical
          ? `${count(data.untopical)} own-words ${data.untopical === 1 ? "chat has" : "chats have"} no topic: a crisis first message, a reply without one, or a chat from before 20 Nov 2026.`
          : null}
      </p>
    </Card>
  );
}

function Therapeutic({ data }: { data: Data }) {
  const b = data.bodyCheck;
  const rows: Array<[string, number, string]> = [
    ["Improved", b.improved, `Up ${fmt("count", b.reliableChange, 1)} points or more`],
    ["No clear change", b.pairs - b.improved - b.worse, "Within the scale’s noise"],
    [
      "Worse",
      b.worse,
      `Down ${fmt("count", b.reliableChange, 1)} points or more, reviewed monthly`,
    ],
  ];
  return (
    <Card id="therapeutic" labelledBy="h-therapeutic">
      <SectionHead
        id="h-therapeutic"
        level={3}
        title="Therapeutic success"
        description="Body image after 4 weeks with Mira, compared with each user’s own baseline."
        right={
          <span className="font-serif text-[24px] font-semibold tabular-nums">
            {b.change === null
              ? EMPTY
              : `${b.change >= 0 ? "+" : "−"}${fmt("count", Math.abs(b.change), 2)} avg.`}
          </span>
        }
      />
      <div className="flex max-w-[860px] flex-col gap-3">
        {rows.map(([label, k, note]) => (
          <div key={label} className={BAR_ROW}>
            <span className={`${BAR_LABEL} flex flex-col`}>
              <span className="text-sm font-semibold">{label}</span>
              <span className="text-xs leading-snug text-ap-muted">{note}</span>
            </span>
            <Bar pct={share(k, b.pairs)} />
            <span className="text-right text-sm font-bold tabular-nums">
              {pct(share(k, b.pairs))} ({count(k)})
            </span>
          </div>
        ))}
      </div>
      <p className={NOTE}>
        The body check is the Body Appreciation Scale-2 (Tylka &amp; Wood-Barcalow, 2015): ten
        statements, scored 1 to 5, offered in the chat to signed-up users, only if they start it.
        Counted here: the four-week checks finished in the range ({count(b.pairs)}), each against
        the person&rsquo;s first. A change of {fmt("count", b.reliableChange, 1)} points or more is
        beyond the scale&rsquo;s noise (the reliable change index from its published SD and
        test&ndash;retest reliability). Without a control group this shows change, not cause. In the
        range: offered to {count(b.offered)}, started by {count(b.started)}; first checks{" "}
        {count(b.baselines)}, four-week checks {count(b.followUps)}.
      </p>
    </Card>
  );
}

/** The self-checks (22 Nov 2026): starts, finishes, completion and retakes per check. */
function SelfChecks({ data }: { data: Data }) {
  const { checks, miraUse, supportShown } = data.selfChecks;
  const gtc = "minmax(170px,1.6fr) 90px 90px 110px 90px";
  return (
    <Card id="self-checks" labelledBy="h-self-checks">
      <SectionHead
        id="h-self-checks"
        level={3}
        title="Self-checks"
        description="The anxiety (GAD-7), mood (PHQ-9) and loneliness checks: how many are started, finished and taken again."
      />
      <div
        tabIndex={0}
        role="region"
        aria-label="Self-checks, scrolls sideways"
        className="overflow-x-auto rounded-[14px] border border-ap-line"
      >
        <div role="table" aria-label="Self-checks" style={{ minWidth: 560 }}>
          <div role="row" className="grid bg-ap-ground" style={{ gridTemplateColumns: gtc }}>
            {["Check", "Started", "Finished", "Completion", "Retakes"].map((h, i) => (
              <span key={h} role="columnheader" className={`${HEAD} ${i ? "text-right" : ""}`}>
                {h}
              </span>
            ))}
          </div>
          {checks.map((c) => (
            <div
              key={c.id}
              role="row"
              className="grid items-center border-t border-ap-line"
              style={{ gridTemplateColumns: gtc }}
            >
              <span role="rowheader" className="px-3 py-2.5 text-sm font-bold">
                {c.title}
              </span>
              {[count(c.started), count(c.finished), pct(c.completion), count(c.retakes)].map(
                (v, i) => (
                  <span key={i} role="cell" className="px-3 py-2.5 text-right text-sm tabular-nums">
                    {v}
                  </span>
                )
              )}
            </div>
          ))}
        </div>
      </div>
      <div className="flex flex-wrap gap-x-8 gap-y-2 text-sm">
        <span>
          <strong className="tabular-nums">
            {pct(share(miraUse.on, miraUse.of))} ({count(miraUse.on)} of {count(miraUse.of)})
          </strong>{" "}
          let Mira use their results
        </span>
        <span>
          <strong className="tabular-nums">{count(supportShown)}</strong> support-line{" "}
          {supportShown === 1 ? "panel" : "panels"} opened by the mood check&rsquo;s question 9
        </span>
      </div>
      <p className={NOTE}>
        Started: checks begun in the range (a resumed one counts once). Finished: results saved in
        the range, and completion is finished &divide; started. Retakes: finished results that were
        not the person&rsquo;s first of that check (a check opens again after 14 days, 28 for
        loneliness). Mira may use results: of today&rsquo;s accounts that finished a check, those
        with &ldquo;Mira may use my check results&rdquo; on. Question 9 asks about thoughts of being
        better off dead or of self-harm; any answer above &ldquo;Not at all&rdquo; opens the support
        lines at once, and only that it happened is counted. Answers, scores and bands are never
        logged. Recorded from 22 Nov 2026.
      </p>
    </Card>
  );
}

function Satisfaction({ data }: { data: Data }) {
  const { answers, notNow, promoters, detractors, score } = data.nps;
  const rows: Array<[string, number]> = [
    ["Promoters (9–10)", promoters],
    ["Passives (7–8)", answers - promoters - detractors],
    ["Detractors (0–6)", detractors],
  ];
  return (
    <Card id="satisfaction" labelledBy="h-satisfaction">
      <SectionHead
        id="h-satisfaction"
        level={3}
        title="Satisfaction"
        description="Net Promoter Score, asked after the 3rd conversation and then monthly."
        right={
          <span className="font-serif text-[24px] font-semibold tabular-nums">
            NPS {fmt("count", score)}
          </span>
        }
      />
      <div className="flex max-w-[860px] flex-col gap-3">
        {rows.map(([label, k]) => (
          <div key={label} className={BAR_ROW}>
            <span className={`${BAR_LABEL} text-sm font-semibold`}>{label}</span>
            <Bar pct={share(k, answers)} />
            <span className="text-right text-sm font-bold tabular-nums">
              {pct(share(k, answers))} ({count(k)})
            </span>
          </div>
        ))}
      </div>
      <p className={NOTE}>
        From {count(answers)} scores in the range: the share of promoters minus the share of
        detractors, from &minus;100 to +100. &ldquo;Not now&rdquo; gives no score: it was{" "}
        {pct(share(notNow, answers + notNow))} of the {count(answers + notNow)} replies.
      </p>
    </Card>
  );
}

/**
 * Settings (21 Nov 2026): how today's accounts set Mira up (theme, text size, reply language)
 * and how many changes people make each week.
 */
function SettingsCard({ data }: { data: Data }) {
  const { accounts, theme, textSize, replyLanguage, weeks } = data.settings;
  const groups: Array<[string, typeof theme]> = [
    ["Appearance", theme],
    ["Text size", textSize],
    ["Mira replies in", replyLanguage],
  ];
  return (
    <Card id="settings" labelledBy="h-settings">
      <SectionHead
        id="h-settings"
        level={3}
        title="Settings"
        description="How people set Mira up: the theme, text size and reply language they chose, and how often they change them."
      />
      <div className="grid max-w-[860px] gap-6 md:grid-cols-3">
        {groups.map(([title, rows]) => (
          <div key={title} className="flex flex-col gap-2">
            <h4 className="m-0 text-sm font-bold">{title}</h4>
            {rows.map((r) => (
              <div
                key={r.label}
                className="grid items-center gap-2"
                style={{ gridTemplateColumns: "minmax(0,1fr) 92px" }}
              >
                <span className="flex flex-col gap-1">
                  <span className="text-xs">{r.label}</span>
                  <Bar pct={r.share} color={PURPLE} />
                </span>
                <span className="text-right text-sm font-bold tabular-nums">
                  {pct(r.share)} <span className="font-medium text-ap-muted">({count(r.n)})</span>
                </span>
              </div>
            ))}
          </div>
        ))}
      </div>
      {weeks.length ? (
        <div
          tabIndex={0}
          role="region"
          aria-label="Changes per week, scrolls sideways"
          className="max-w-[860px] overflow-x-auto"
        >
          <table className="w-full min-w-[420px] border-collapse text-sm tabular-nums">
            <caption className="pb-2 text-left text-sm font-bold">Changes per week</caption>
            <thead>
              <tr className="border-b border-ap-line text-left">
                <th scope="col" className={HEAD}>
                  Week of
                </th>
                <th scope="col" className={`${HEAD} text-right`}>
                  Appearance
                </th>
                <th scope="col" className={`${HEAD} text-right`}>
                  Text size
                </th>
                <th scope="col" className={`${HEAD} text-right`}>
                  Reply language
                </th>
              </tr>
            </thead>
            <tbody>
              {weeks.map((w) => (
                <tr key={w.week} className="border-b border-ap-line last:border-0">
                  <th scope="row" className="px-3 py-2 text-left font-medium">
                    {shortDate(w.week)}
                  </th>
                  <td className="px-3 py-2 text-right">{count(w.theme)}</td>
                  <td className="px-3 py-2 text-right">{count(w.textSize)}</td>
                  <td className="px-3 py-2 text-right">{count(w.replyLanguage)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      <p className={NOTE}>
        Shares of today&rsquo;s {count(accounts)} signed-up accounts, whatever the range: an account
        keeps only its current choice, and one that never chose counts under the default. Changes
        count every change made in Settings; the 8 weeks end with the range&rsquo;s last day, and
        none starts before Mira&rsquo;s first record. Recorded from 2 Dec 2026, Settings&rsquo;
        release.
      </p>
    </Card>
  );
}

function Knows({ data }: { data: Data }) {
  const { accounts, style, result, rootCause, baseline, goals } = data.knows;
  const rows: Array<[string, number | null, string]> = [
    [
      "Root-cause screen",
      rootCause,
      "Answered where it shows up and when it started (Mira’s intake questions)",
    ],
    MVP_ONLY && !baseline
      ? ["Baseline scales", null, `${HIDDEN}: the chat offers no body check`]
      : ["Baseline scales", baseline, "Did the first body check (Body Appreciation Scale-2)"],
    ["Goals", goals, "Said what they would do if it felt easier (the intake’s goal question)"],
    ["Preferences", style, "A coaching style saved"],
    [
      "Other LoveIQ assessments",
      result,
      "“Use my LoveIQ result” on, with a finished LoveIQ survey under the account’s address",
    ],
  ];
  return (
    <Card id="knows" labelledBy="h-knows">
      <SectionHead
        id="h-knows"
        level={3}
        title="How well Mira knows each user"
        description="Profile depth across the 5 key areas from the guiding goals: the share of signed-up users for whom Mira knows each."
      />
      <div className="flex max-w-[860px] flex-col gap-3">
        {rows.map(([area, n, note]) => (
          <div key={area} className={BAR_ROW}>
            <span className={`${BAR_LABEL} flex flex-col`}>
              <span className="text-sm font-semibold">{area}</span>
              <span className="text-xs leading-snug text-ap-muted">{note}</span>
            </span>
            {n === null ? (
              <span className="text-[13px] text-ap-muted">Nothing to count</span>
            ) : (
              <Bar pct={share(n, accounts)} />
            )}
            <span className="text-right text-sm font-bold tabular-nums">
              {n === null ? EMPTY : `${pct(share(n, accounts))} (${count(n)})`}
            </span>
          </div>
        ))}
      </div>
      <p className={NOTE}>
        Of today&rsquo;s {count(accounts)} signed-up accounts, whatever the range: an account keeps
        no history of these. An intake answer counts whether it was tapped or typed, signed in or
        before signing up; only which question was answered is kept, never the answer. Profile depth
        is the average share of the five areas Mira knows per account
        {MVP_ONLY ? "; in the MVP the chat offers no body check, so it reaches 80% at most" : ""}.
        Users can ask for a copy or delete it anytime.
      </p>
    </Card>
  );
}

function NudgeTypes({ data }: { data: Data }) {
  const rate = (a: number, b: number) => (b ? fmt("pct", a / b) : EMPTY);
  const gtc = "minmax(150px,2fr) 80px 100px 90px 120px 150px 120px";
  return (
    <Card id="nudge-types" labelledBy="h-nudge-types">
      <SectionHead
        id="h-nudge-types"
        level={3}
        title="Performance by nudge type"
        description="Which nudges people open, click and turn into a conversation, and which make them unsubscribe."
      />
      <div
        tabIndex={0}
        role="region"
        aria-label="Performance by nudge type, scrolls sideways"
        className="overflow-x-auto rounded-[14px] border border-ap-line"
      >
        <div role="table" aria-label="Performance by nudge type" style={{ minWidth: 810 }}>
          <div role="row" className="grid bg-ap-ground" style={{ gridTemplateColumns: gtc }}>
            {[
              "Nudge type",
              "Sent",
              "Open rate",
              "CTR",
              "Conv. started",
              "Avg. messages / conv.",
              "Unsubscribe",
            ].map((h, i) => (
              <span key={h} role="columnheader" className={`${HEAD} ${i ? "text-right" : ""}`}>
                {h}
              </span>
            ))}
          </div>
          {data.nudgeTypes.map((r) => (
            <div
              key={r.type}
              role="row"
              className="grid items-center border-t border-ap-line"
              style={{ gridTemplateColumns: gtc }}
            >
              <span role="rowheader" className="px-3 py-2.5 text-sm font-bold">
                {r.title}
              </span>
              {[
                count(r.sent),
                rate(r.opened, r.delivered),
                rate(r.clicked, r.sent),
                rate(r.started, r.sent),
                r.started ? fmt("ratio", r.messages / r.started) : EMPTY,
                rate(r.stopped, r.delivered),
              ].map((v, i) => (
                <span key={i} role="cell" className="px-3 py-2.5 text-right text-sm tabular-nums">
                  {v}
                </span>
              ))}
            </div>
          ))}
        </div>
      </div>
      <p className={NOTE}>
        Open rate and unsubscribes are counted per nudge delivered, CTR and conversations started
        per nudge sent. Deliveries and opens come from the email provider; Apple Mail opens every
        email it receives to protect its users&rsquo; privacy, and those opens are included, so the
        open rate reads high. A conversation counts when the person writes to Mira within 24 hours
        of clicking; its messages are theirs from then until a gap of more than 30 minutes. An
        unsubscribe is a stop (from the email, its page or Settings) or a pause, counted against the
        last nudge the person got before it. Minutes per conversation aren&rsquo;t measured yet.
      </p>
    </Card>
  );
}

function Safety({ data }: { data: Data }) {
  const { conversations, crisis, declined, minorStops, notHelpful, referred } = data.safety;
  const per = (k: number) => (conversations ? fmt("count", (k / conversations) * 1000, 1) : EMPTY);
  const rows: Array<[string, number | null, string]> = [
    ["Stopped coaching", crisis, "A crisis, with the support lines; the team reviews each"],
    ["Declined replies", declined, "Support lines shown instead of a reply"],
    ["Under-18 stops", minorStops, "Coaching stopped for someone under 18"],
    ["Referred on", referred, "Doctor or therapist suggested, coaching continues"],
    ["Handed over", null, "Not measured yet: other coaches start after the beta"],
    ["Answers rated not helpful", notHelpful, "Sampled weekly to improve prompts and sources"],
  ];
  const gtc = "minmax(150px,1.2fr) 90px 130px minmax(220px,2fr)";
  return (
    <Card id="safety" labelledBy="h-safety">
      <SectionHead
        id="h-safety"
        level={3}
        title="Safety and quality"
        description="Not a goal to grow, but checked every week alongside the goals."
      />
      <div
        tabIndex={0}
        role="region"
        aria-label="Safety and quality, scrolls sideways"
        className="overflow-x-auto rounded-[14px] border border-ap-line"
      >
        <div role="table" aria-label="Safety and quality" style={{ minWidth: 590 }}>
          <div role="row" className="grid bg-ap-ground" style={{ gridTemplateColumns: gtc }}>
            {["Event", "Count", "Per 1,000 conversations", "What happens"].map((h, i) => (
              <span
                key={h}
                role="columnheader"
                className={`${HEAD} ${i === 1 || i === 2 ? "text-right" : ""}`}
              >
                {h}
              </span>
            ))}
          </div>
          {rows.map(([event, n, what]) => (
            <div
              key={event}
              role="row"
              className="grid items-center border-t border-ap-line"
              style={{ gridTemplateColumns: gtc }}
            >
              <span role="rowheader" className="px-3 py-2.5 text-sm font-bold">
                {event}
              </span>
              <span role="cell" className="px-3 py-2.5 text-right text-sm tabular-nums">
                {n === null ? EMPTY : count(n)}
              </span>
              <span role="cell" className="px-3 py-2.5 text-right text-sm tabular-nums">
                {n === null ? EMPTY : per(n)}
              </span>
              <span role="cell" className="px-3 py-2.5 text-[13px] text-ap-body">
                {what}
              </span>
            </div>
          ))}
        </div>
      </div>
      <p className={NOTE}>
        Stopped coaching: the crises in the range (a crisis message, or a reply that raised the stop
        rail), each with the support lines. Support lines shown without a crisis (Mira&rsquo;s
        check-in after a mood check, a declined reply) are not counted as one. Declined replies:
        replies Mira declined, with the support lines shown instead; Under-18 stops: coaching
        stopped because the person is under 18 (both recorded from 20 Nov 2026). Referred on:
        Mira&rsquo;s replies that suggested a therapist, doctor or other professional, at most one
        per person and conversation, from 20 Nov 2026. Per 1,000 of the range&rsquo;s conversations
        (3 or more messages with no gap of more than 30 minutes).
      </p>
    </Card>
  );
}

/**
 * Challenges & goals (22 Nov 2026): who has a goal, how goals are set, whether a new goal is
 * ticked in its first week, and who keeps ticking (features/admin/server/ap/mira-goals.ts).
 */
function GoalsCard({ data }: { data: Data }) {
  const g = data.goals;
  const set = g ? g.viaMira + g.byHand : 0;
  const box = (label: string, unit: "count" | "pct", value: number | null, note: string) => (
    <StatBox stat={{ label, unit, value, note }} />
  );
  return (
    <Card id="challenges-goals" labelledBy="h-challenges-goals">
      <SectionHead
        id="h-challenges-goals"
        level={3}
        title="Challenges & goals"
        description="Whether people set small goals with Mira, and keep ticking them."
      />
      {g ? (
        <div
          className="grid gap-3"
          style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(200px, 100%), 1fr))" }}
        >
          {box(
            "People with a goal",
            "count",
            g.people,
            `${pct(share(g.people, g.accounts))} of ${count(g.accounts)} accounts, by the range’s last day`
          )}
          {box(
            "Set with Mira",
            "pct",
            share(g.viaMira, set),
            `${count(g.viaMira)} of ${count(set)} goals set in the range; ${count(g.byHand)} by hand. Mira suggested ${count(g.suggested)}`
          )}
          {box(
            "Ticked in the first week",
            "pct",
            share(g.tickedInWeek, g.weekOld),
            `${count(g.tickedInWeek)} of ${count(g.weekOld)} goals set in the range and a week old`
          )}
          {box(
            "Weekly goal loggers",
            "count",
            g.weeklyLoggers,
            "people who ticked a goal in the range’s last 7 days"
          )}
        </div>
      ) : (
        <p className="m-0 text-[13px] text-ap-muted">
          Not measured yet: the goal tables can&rsquo;t be read (is migration 20261122010000
          applied?).
        </p>
      )}
      <p className={NOTE}>
        Signed-in people only; the team is left out. Set with Mira: goals added with &ldquo;Add as a
        goal&rdquo; under one of Mira&rsquo;s replies, of all goals set in the range (Mira suggested
        counts her suggestions in the range, signed in or not). Ticked in the first week: of the
        goals set in the range that are at least 7 days old now, the share with a tick within 7 days
        of being set. A deleted goal or account drops out with its ticks. Only ids and times are
        read, never what a goal says. Recorded from 22 Nov 2026.
      </p>
    </Card>
  );
}

/** Weekly sessions (21 Nov 2026): booked, in place, reminders sent, joined on time, cancelled. */
function WeeklySessions({ data }: { data: Data }) {
  const { scheduled, active, reminders, attended, cancelled } = data.weeklySessions;
  return (
    <Card id="weekly-sessions" labelledBy="h-weekly-sessions">
      <SectionHead
        id="h-weekly-sessions"
        level={3}
        title="Weekly sessions"
        description="Whether people book a regular 15 minutes with Mira, keep it, and turn up."
      />
      <div
        className="grid gap-3"
        style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(180px, 100%), 1fr))" }}
      >
        <StatBox
          stat={{ label: "Booked", unit: "count", value: scheduled, note: "People, in the range" }}
        />
        <StatBox
          stat={{
            label: "In place",
            unit: "count",
            value: active,
            note: "Booked and not cancelled, at the range’s end",
          }}
        />
        <StatBox
          stat={{
            label: "Reminders sent",
            unit: "count",
            value: reminders,
            note: "One per session, 30 to 60 minutes before it",
          }}
        />
        <StatBox
          stat={{
            label: "Joined on time",
            unit: "pct",
            value: share(attended, reminders),
            note: `${count(attended)} of ${count(reminders)} reminded sessions`,
          }}
        />
        <StatBox
          stat={{
            label: "Cancelled",
            unit: "count",
            value: cancelled,
            note: "People, in the range",
          }}
        />
      </div>
      <p className={NOTE}>
        Sessions need an account, so people are accounts. Booked: booked a weekly session in the
        range (a later change of time doesn&rsquo;t count again). In place: booked and not
        cancelled, or ended by an under-18 stop, by the range&rsquo;s last day, reminders on or
        paused. Joined on time: of the sessions reminded in the range, the share opened from the
        session&rsquo;s link within 30 minutes of their start. Recorded from 21 Nov 2026.
      </p>
    </Card>
  );
}
