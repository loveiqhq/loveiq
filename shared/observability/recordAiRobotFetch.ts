import { fetchWithTimeout } from "@shared/http/fetch-with-timeout";
import { AI_ROBOTS, aiRobotPath } from "@shared/http/ai-robot";
import { reportingDay } from "@shared/time/reporting-day";
import logger from "@shared/observability/logger";
import { supabaseRestUrl } from "@shared/env/supabase-urls";

const ROBOT_NAMES: ReadonlySet<string> = new Set(AI_ROBOTS.map(([name]) => name));

/**
 * One more fetch on an AI robot's count for a page and day (`record_ai_robot_fetch`, migration
 * 20261130120000): which pages the AI tools read, and how often, for AP-Analytics. proxy.ts calls
 * it after the response. Best-effort like the visit rows: a failure is a warning in the logs,
 * never the request's. The robot and the path are checked again here, the write's one door, so
 * the table only ever holds a known robot and a path as aiRobotPath counts it (no token).
 */
export async function recordAiRobotFetch(
  robot: string,
  path: string,
  day = reportingDay()
): Promise<void> {
  const supabaseUrl = supabaseRestUrl();
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceRoleKey || !ROBOT_NAMES.has(robot)) return;
  try {
    const res = await fetchWithTimeout(`${supabaseUrl}/rest/v1/rpc/record_ai_robot_fetch`, {
      method: "POST",
      headers: {
        apikey: serviceRoleKey,
        Authorization: `Bearer ${serviceRoleKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ p_day: day, p_robot: robot, p_path: aiRobotPath(path) }),
      timeoutMs: 3000,
    });
    if (!res.ok) {
      const body = await res
        .clone()
        .text()
        .catch(() => "");
      logger.warn(
        { status: res.status, body: body.slice(0, 200), robot },
        "recordAiRobotFetch non-2xx"
      );
    }
  } catch (err) {
    logger.warn({ err, robot }, "recordAiRobotFetch failed");
  }
}
