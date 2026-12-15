import { snippetsForPrompt, type BrainClient } from "./brain";

/**
 * What Claude reads before the call, so most answers need no search during it: the last
 * three months of dashboard numbers, the open next steps from the last two weeks of
 * meetings, and the records closest to the meeting's topic. Each part is capped and a part
 * that fails is left out, so the brief stays a few thousand characters and always loads.
 */
export async function buildBrief(
  brain: Pick<BrainClient, "call" | "search">,
  today: string,
  topic?: string
): Promise<string> {
  const d = new Date(today + "T12:00:00Z");
  const since = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 2, 1))
    .toISOString()
    .slice(0, 10);
  const twoWeeksAgo = new Date(d.getTime() - 14 * 86_400_000).toISOString().slice(0, 10);
  const [nums, promises, records] = await Promise.allSettled([
    brain.call("get_business_numbers", { since, until: today, group_by: ["month"] }),
    brain.call("meeting_promises", { since: twoWeeksAgo }),
    brain.search(topic || "decisions and priorities this week", { limit: 5 }),
  ]);
  const cut = (s: string, n: number) => s.trim().slice(0, n);
  const parts: string[] = [];
  if (nums.status === "fulfilled")
    parts.push("DASHBOARD NUMBERS BY MONTH:\n" + cut(nums.value, 1_500));
  if (promises.status === "fulfilled")
    parts.push("OPEN NEXT STEPS FROM MEETINGS (last 14 days):\n" + cut(promises.value, 2_500));
  if (records.status === "fulfilled" && records.value.length)
    parts.push("RECORDS ON THE TOPIC:\n" + snippetsForPrompt(records.value, 300));
  return parts.join("\n\n");
}
