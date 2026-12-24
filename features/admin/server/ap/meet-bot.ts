import { supabaseFetch } from "@features/admin/server/supabase";
import { meetBotKpis, type MeetCall } from "@features/meet/server/calls";
import { readFeatureFlag } from "@shared/flags/system-flags";

export type MeetBotCall = MeetCall & { ended_at: string };
/** What the bot is doing right now (meet_bot_status), as it last reported. */
export type MeetBotLive = {
  state: string;
  meeting: string | null;
  detail: string | null;
  since: string;
  updated_at: string;
  /** Quiet for longer than it reports: 6 minutes in a call (it reports every 2), 15 otherwise (5). */
  stale: boolean;
};
export type MeetBotPayload = {
  days: number;
  /** AP's off switch: null when it could not be read. */
  switchOn: boolean | null;
  kpis: ReturnType<typeof meetBotKpis>;
  calls: MeetBotCall[];
  /** Null until the bot has reported, or when it can't be read. */
  live: MeetBotLive | null;
};

const COLUMNS =
  "started_at,ended_at,meeting,questions,answers,median_first_sound_ms,remarks,liked,disliked,errors,version";

/** AP's Meet bot page: the calls the bot joined in the last `days`, its numbers and its off switch. */
export async function loadMeetBot(days = 30, now = new Date()): Promise<MeetBotPayload> {
  const from = new Date(now.getTime() - days * 86_400_000).toISOString();
  const res = await supabaseFetch(
    `/rest/v1/meet_bot_call?select=${COLUMNS}&started_at=gte.${encodeURIComponent(from)}&order=started_at.desc&limit=500`
  );
  if (!res.ok) throw new Error(`meet_bot_call: HTTP ${res.status}`);
  const rows = (await res.json()) as MeetBotCall[];
  return {
    days,
    switchOn: await readFeatureFlag("meet_bot", true),
    kpis: meetBotKpis(rows),
    calls: rows.slice(0, 25),
    live: await readLive(now),
  };
}

/**
 * What #ops should hear about the bot, once a day: quiet past its reporting limit means the Mac
 * Studio or its runner is down, which nothing on the Studio can say itself (20 Dec); "stuck" is
 * what the runner reports when it can't work. Nothing while AP's switch has it off.
 */
export function meetBotAlert(
  live: MeetBotLive | null,
  switchOn: boolean | null,
  now = new Date()
): { kind: "silent" | "stuck"; text: string } | null {
  if (!live || switchOn === false) return null;
  const berlin = (iso: string) =>
    new Date(iso).toLocaleString("en-GB", {
      timeZone: "Europe/Berlin",
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    });
  if (live.stale) {
    const mins = Math.round((now.getTime() - Date.parse(live.updated_at)) / 60_000);
    return {
      kind: "silent",
      text: `*Jarvis (the Meet bot) has gone quiet*: no report from the Mac Studio for ${mins} minutes (last: ${live.state}, ${berlin(live.updated_at)}). Check the Studio's power and network, then AP › Meet bot.`,
    };
  }
  if (live.state === "stuck")
    return {
      kind: "stuck",
      text: `*Jarvis (the Meet bot) is stuck* since ${berlin(live.since)}: ${live.detail ?? "no detail"}.`,
    };
  return null;
}

export async function readLive(now: Date): Promise<MeetBotLive | null> {
  try {
    const res = await supabaseFetch(
      "/rest/v1/meet_bot_status?select=state,meeting,detail,since,updated_at&id=eq.1"
    );
    if (!res.ok) return null;
    const [r] = (await res.json()) as Omit<MeetBotLive, "stale">[];
    if (!r) return null;
    const quietMs = now.getTime() - Date.parse(r.updated_at);
    return { ...r, stale: quietMs > (r.state === "in_call" ? 6 : 15) * 60_000 };
  } catch {
    return null;
  }
}
