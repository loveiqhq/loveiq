import { HISTORY_TURNS } from "./config";
import type { MiraTurn } from "./model";

/** What the model is sent of the earlier turns: the newest ones that fit. */
const MAX_HISTORY_CHARS = 24_000;

/** A chat's messages as the model's turns, for the web chat and WhatsApp alike. */
export function cleanHistory(history: MiraTurn[]): MiraTurn[] {
  const turns: MiraTurn[] = [];
  for (const t of history) {
    if (!t.content.trim()) continue;
    const last = turns.at(-1);
    // Mira's first reply and the intake invitation are two messages on screen, one turn here.
    if (last?.role === t.role) last.content += `\n\n${t.content}`;
    else turns.push({ role: t.role, content: t.content });
  }
  const recent = turns.slice(-HISTORY_TURNS);
  // A long chat keeps its newest turns: the oldest go until the rest fits.
  let chars = recent.reduce((n, t) => n + t.content.length, 0);
  while (recent.length > 1 && chars > MAX_HISTORY_CHARS) chars -= recent.shift()!.content.length;
  // The model's conversation must open with the person; Mira's greeting is UI, not history.
  while (recent[0]?.role === "assistant") recent.shift();
  return recent;
}
