/**
 * What a pull request made from a call may change (scripts/jarvis-work.ts, 19 Dec). The request comes
 * from what people said, so the rule is checked in code once Claude Code has run, not only asked for
 * in its prompt.
 */

/** Where a call may change files: the product's own code, data and docs, and the README. */
const ALLOWED = /^(?:(?:app|features|shared|data|docs|public)\/.+|README\.md|CHANGELOG\.md)$/;
/** Never, wherever they sit and in any case (macOS does not tell Claude.md from CLAUDE.md): CI,
 *  secrets, git and its hooks, Claude's settings, instructions agents read, migrations,
 *  infrastructure, packages and the site's security code. */
const FORBIDDEN =
  /(?:^|\/)(?:\.env[^/]*|\.git[^/]*|\.husky|\.claude|\.mcp\.json|\.npmrc|\.vscode|package(?:-lock)?\.json|pnpm-lock\.yaml|yarn\.lock|(?:claude|agents?)[^/]*\.md)(?:$|\/)|^(?:supabase\/migrations|infra|shared\/(?:http|auth))\//i;
/** A name git did not have to quote: no quotes, no control characters. */
// eslint-disable-next-line no-control-regex -- control characters are what it looks for
const PLAIN = /^[^"\u0000-\u001f\u007f]+$/;
const MAX_FILES = 10;
const MAX_LINES = 300;

/** Why a change may not go out, or null when it may. */
export function refuseChange(paths: string[], lines: number): string | null {
  const bad = paths.filter((p) => !PLAIN.test(p) || FORBIDDEN.test(p) || !ALLOWED.test(p));
  if (bad.length) return `it touched files a call may not change: ${bad.join(", ")}`;
  if (paths.length > MAX_FILES) return `it changed ${paths.length} files, more than a small fix`;
  if (lines > MAX_LINES) return `it changed ${lines} lines, more than a small fix`;
  return null;
}
