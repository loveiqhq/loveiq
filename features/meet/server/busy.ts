import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/**
 * One call at a time on the Studio: the bot has one Chrome profile, so a calendar meeting and
 * the daily self-test take turns. The lock file holds the owner's process id; a lock whose
 * process is gone is stale and can be taken.
 */
const LOCK = join(homedir(), ".local", "share", "jarvis-meet", "busy");

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

export function claimCall(who: string): boolean {
  if (existsSync(LOCK)) {
    const [pid] = readFileSync(LOCK, "utf8").split(" ");
    if (Number(pid) !== process.pid && alive(Number(pid))) return false;
  }
  mkdirSync(join(LOCK, ".."), { recursive: true });
  writeFileSync(LOCK, `${process.pid} ${who}`);
  return true;
}

export function releaseCall(who: string) {
  if (existsSync(LOCK) && readFileSync(LOCK, "utf8") === `${process.pid} ${who}`) rmSync(LOCK);
}
