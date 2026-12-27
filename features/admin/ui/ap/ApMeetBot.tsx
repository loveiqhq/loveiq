"use client";

import { useState } from "react";

import type { MeetBotPayload } from "@features/admin/server/ap/meet-bot";
import { useAdminFetch } from "@features/admin/ui/hooks/useAdminFetch";
import { getCsrfToken } from "@shared/http/csrf-client";

import { Card, Failed, Loading, PageHeader, SectionHead, TileGrid } from "./kit";

const seconds = (ms: number | null) => (ms === null ? "–" : `${(ms / 1000).toFixed(1)} s`);
const when = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
const HEAD = "px-3 py-2.5 text-left text-[11px] font-bold tracking-[0.04em] text-ap-muted";
const CELL = "px-3 py-2.5 text-sm text-ap-ink";

function Tile({
  label,
  value,
  note,
  bad,
}: {
  label: string;
  value: string;
  note?: string;
  bad?: boolean;
}) {
  return (
    <div className="flex flex-col gap-1 rounded-2xl border border-ap-line bg-white p-4">
      <span className="text-[13px] text-ap-muted">{label}</span>
      <span className={`text-2xl font-semibold ${bad ? "text-ap-bad" : "text-ap-ink"}`}>
        {value}
      </span>
      {note && <span className="text-xs text-ap-muted">{note}</span>}
    </div>
  );
}

const NOW: Record<string, string> = {
  idle: "Idle",
  paused: "Paused",
  joining: "Joining",
  in_call: "In a call",
  stuck: "Stuck",
};

/** What the bot is doing right now, from its last report; a quiet bot reads "No signal". */
function nowTile(live: MeetBotPayload["live"]) {
  if (!live) return { value: "Unknown", note: "No report from the bot yet" };
  if (live.stale)
    return { value: "No signal", note: `Last heard ${when(live.updated_at)}`, bad: true };
  return {
    value: NOW[live.state] ?? live.state,
    note: [live.meeting, live.detail, `since ${when(live.since)}`].filter(Boolean).join(" · "),
    bad: live.state === "stuck",
  };
}

/** AP's off switch for the bot: it asks before joining a call, so a flip takes effect within a minute. */
function Switch({ on, onChange }: { on: boolean | null; onChange: (next: boolean) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const flip = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/system-flags", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", "x-csrf-token": getCsrfToken() ?? "" },
        body: JSON.stringify({ key: "meet_bot", enabled: !on }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      onChange(!on);
    } catch {
      setError("Could not change it. Try again.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex items-center gap-3">
      <span className="text-sm text-ap-muted">Joins calls</span>
      <button
        type="button"
        aria-pressed={on === true}
        disabled={busy || on === null}
        onClick={() => void flip()}
        className={`rounded-full px-4 py-1.5 text-sm font-semibold ${on ? "bg-ap-good/10 text-ap-good-ink" : "bg-ap-track text-ap-label"}`}
      >
        {on === null ? "Unknown" : on ? "On" : "Off"}
      </button>
      {error && <span className="text-xs text-ap-bad">{error}</span>}
    </div>
  );
}

export default function ApMeetBot() {
  const { data, error, loading, refetch } = useAdminFetch<MeetBotPayload>("/api/admin/ap/meet-bot");
  const [switchOn, setSwitchOn] = useState<boolean | null | undefined>(undefined);
  if (loading && !data) return <Loading label="Loading the Meet bot page" />;
  if (error || !data)
    return <Failed message={error ?? "Unable to load the Meet bot page."} onRetry={refetch} />;
  const k = data.kpis;
  const on = switchOn === undefined ? data.switchOn : switchOn;
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        crumbs={["Reports", "Meet bot"]}
        title="Meet bot"
        description="The AI that joins our Google Meet calls when teamwork@ is invited: what it was asked, how much it answered, how fast, and the remarks it made unasked. Counts only, never anything anyone said."
        actions={<Switch on={on} onChange={setSwitchOn} />}
      />
      <TileGrid>
        <Tile label="Right now" {...nowTile(data.live)} />
        <Tile label={`Calls, last ${data.days} days`} value={String(k.calls)} />
        <Tile
          label="Questions answered"
          value={`${k.answers} of ${k.questions}`}
          note={k.answerRate === null ? undefined : `${Math.round(k.answerRate * 100)}%`}
        />
        <Tile
          label="Time to first words"
          value={seconds(k.medianFirstSoundMs)}
          note="median, from the end of the question"
        />
        <Tile
          label="Remarks made unasked"
          value={String(k.remarks)}
          note={`${k.liked} welcomed, ${k.disliked} waved off`}
        />
        <Tile label="Failed answers" value={String(k.errors)} />
      </TileGrid>
      <Card labelledBy="meet-bot-calls">
        <SectionHead id="meet-bot-calls" title="Recent calls" />
        {data.calls.length === 0 ? (
          <p className="m-0 text-sm text-ap-muted">
            No calls yet. Invite teamwork@loveiq.org to a meeting you organize and the bot joins it.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse">
              <thead>
                <tr className="border-b border-ap-line">
                  <th className={HEAD}>When</th>
                  <th className={HEAD}>Meeting</th>
                  <th className={HEAD}>Answered</th>
                  <th className={HEAD}>First words</th>
                  <th className={HEAD}>Remarks</th>
                  <th className={HEAD}>Failed</th>
                </tr>
              </thead>
              <tbody>
                {data.calls.map((c) => (
                  <tr
                    key={c.started_at + c.meeting}
                    className="border-b border-ap-line last:border-0"
                  >
                    <td className={CELL}>{when(c.started_at)}</td>
                    <td className={CELL}>{c.meeting}</td>
                    <td className={CELL}>{`${c.answers} of ${c.questions}`}</td>
                    <td className={CELL}>{seconds(c.median_first_sound_ms)}</td>
                    <td
                      className={CELL}
                    >{`${c.remarks} (${c.liked} welcomed, ${c.disliked} waved off)`}</td>
                    <td className={CELL}>{c.errors}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
