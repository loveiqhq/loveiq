/**
 * What a pull request made from a call may change (scripts/jarvis-work.ts, 19 Dec). The request comes
 * from what people said, so the rule is checked in code once Claude Code has run, not only asked for
 * in its prompt.
 */

/** Never changed from a call: CI, secrets, git's own files, Claude's settings and instructions, the
 *  database's migrations, infrastructure and packages. */
const FORBIDDEN =
  /^(?:\.github\/|\.git|\.env|\.claude\/|supabase\/migrations\/|infra\/)|(?:^|\/)(?:package(?:-lock)?\.json|pnpm-lock\.yaml|yarn\.lock|CLAUDE\.md|AGENTS\.md)$/;
const MAX_FILES = 10;
const MAX_LINES = 300;

/** Why a change may not go out, or null when it may. */
export function refuseChange(paths: string[], lines: number): string | null {
  const bad = paths.filter((p) => FORBIDDEN.test(p));
  if (bad.length) return `it touched files a call may not change: ${bad.join(", ")}`;
  if (paths.length > MAX_FILES) return `it changed ${paths.length} files, more than a small fix`;
  if (lines > MAX_LINES) return `it changed ${lines} lines, more than a small fix`;
  return null;
}
