#!/usr/bin/env bash
# check-docs-impact.sh - Blocking check for documentation freshness.
#
# Fails when high-risk code or config changes land without either:
# 1. a markdown documentation update in the same PR, or
# 2. an explicit checked "No doc impact" box in the PR body.
#
# Also fails a PR that changes product code AP-Analytics may read without its
# "AP-Analytics checked" line filled in (CLAUDE.md, "AP-Analytics check before
# every push").
#
# Usage:
#   scripts/check-docs-impact.sh            # compares HEAD against origin/main
#   scripts/check-docs-impact.sh <base_ref> # compares HEAD against a custom base

set -euo pipefail

BASE_REF="${1:-origin/main}"
PR_BODY="${PR_BODY:-}"

# A FULL fetch, never --depth=1. A shallow fetch marks main's tip as having no
# parents, which (1) breaks the three-dot diff below whenever main has moved
# since this branch's base, so it fell back to comparing whole TREES and every
# change merged to main since then counted as this PR's (a false failure on
# PR #253, and a false pass for any PR whose base carried someone else's doc
# edit); and (2) run locally, made the shared clone shallow, which broke
# `git rebase` in every worktree beside it — blamed for weeks on "another
# terminal".
git fetch origin main 2>/dev/null || true

if CHANGED_FILES=$(git diff --name-only "$BASE_REF"...HEAD 2>/dev/null); then
  :
else
  # No merge base with the base ref. Say so: the tree comparison below also
  # counts changes that landed on the base side, which is a different check.
  echo "[docs-impact] no merge base with $BASE_REF; comparing trees instead" >&2
  CHANGED_FILES=$(git diff --name-only "$BASE_REF" HEAD 2>/dev/null || echo "")
fi

if [ -z "$CHANGED_FILES" ]; then
  echo "[docs-impact] No changed files detected. Nothing to check."
  exit 0
fi

FAILURES=0
MD_CHANGES=$(echo "$CHANGED_FILES" | grep -E '\.md$' || true)
DOCS_UPDATED_CHECKED=0
NO_DOC_IMPACT_CHECKED=0

if printf '%s\n' "$PR_BODY" | grep -qiE '^[[:space:]]*-[[:space:]]*\[[xX]\][[:space:]]+Documentation updated\b'; then
  DOCS_UPDATED_CHECKED=1
fi

if printf '%s\n' "$PR_BODY" | grep -qiE '^[[:space:]]*-[[:space:]]*\[[xX]\][[:space:]]+No doc impact\b'; then
  NO_DOC_IMPACT_CHECKED=1
fi

print_failure() {
  if [ "$FAILURES" -eq 0 ]; then
    echo ""
    echo "============================================================"
    echo "  Documentation Impact Failures"
    echo "============================================================"
  fi

  FAILURES=$((FAILURES + 1))
  echo ""
  echo "  FAILURE #${FAILURES}: $1"
  echo "  -> $2"
}

check_requires_docs() {
  local title="$1"
  local pattern="$2"
  local guidance="$3"
  local matches

  matches=$(echo "$CHANGED_FILES" | grep -E "$pattern" || true)
  if [ -n "$matches" ] && [ -z "$MD_CHANGES" ] && [ "$NO_DOC_IMPACT_CHECKED" -ne 1 ]; then
    print_failure "$title changed without a documentation update" \
"Changed files:
$(echo "$matches" | sed 's/^/           /')
         $guidance"
  fi
}

if [ "$DOCS_UPDATED_CHECKED" -eq 1 ] && [ "$NO_DOC_IMPACT_CHECKED" -eq 1 ]; then
  print_failure "PR body is contradictory" \
"Check either 'Documentation updated' or 'No doc impact', not both."
fi

if [ -n "$MD_CHANGES" ] && [ "$NO_DOC_IMPACT_CHECKED" -eq 1 ]; then
  print_failure "'No doc impact' was checked but markdown files changed" \
"Markdown changes were detected:
$(echo "$MD_CHANGES" | sed 's/^/           /')"
fi

if [ -z "$MD_CHANGES" ] && [ "$DOCS_UPDATED_CHECKED" -eq 1 ]; then
  print_failure "'Documentation updated' was checked but no markdown files changed" \
"Update the docs in this PR or switch the checkbox to 'No doc impact'."
fi

check_requires_docs \
  "Admin surface" \
  '^(features/admin/|app/admin/|app/api/admin/)' \
  "Update docs/admin-api.md, README.md, docs/runbooks/DEVELOPMENT.md, or another canonical markdown file."

check_requires_docs \
  "Public API surface" \
  '^app/api/(contact/|health/|invite/|invite-tracking/|staging-login/|staging-logout/|survey/|survey-partial/|survey-tracking/|waitlist/)' \
  "Update docs/api.md or another canonical markdown file."

check_requires_docs \
  "Security and middleware surface" \
  '^(proxy\.ts|shared/http/csrf\.ts|shared/http/ratelimit\.ts)' \
  "Update docs/runbooks/SECURITY.md, docs/runbooks/DEVELOPMENT.md, or the relevant API documentation."

# The PR template's "AP-Analytics checked" line, ticked and saying what AP now
# shows differently, or "no AP impact" and why, whenever the PR changes product
# code AP may read. The product files are the push check's: PRODUCT, less AP_OWN
# and NEVER, in scripts/ap-push-check.mjs. Keep these patterns in step with it.
AP_PRODUCT='^(features/|shared/|app/|data/|supabase/migrations/|proxy\.ts$|vercel\.json$)'
AP_OWN='^(features/admin/|app/admin/|app/api/admin/)'
AP_PLACEHOLDER='updated in this PR, or no AP impact (say which, and why)'
AP_FILES=$(echo "$CHANGED_FILES" | grep -E "$AP_PRODUCT" | grep -vE "$AP_OWN" |
  grep -viE '\.(md|mdx|css|scss|png|jpe?g|gif|svg|webp|avif|ico|woff2?)$' |
  grep -vE '(^|/)(tests?|__tests__|__snapshots__|__mocks__)/' |
  grep -vE '\.(test|spec)\.[cm]?[jt]sx?$' || true)
AP_LINE=$(printf '%s\n' "$PR_BODY" |
  grep -iE '^[[:space:]]*-[[:space:]]*\[[xX]\][[:space:]]+AP-Analytics checked' | head -n 1 || true)
AP_SAID=$(printf '%s' "${AP_LINE#*[Cc]hecked}" | sed -E 's/^[[:space:]:]+//; s/[[:space:]]+$//')
if [ -n "$AP_FILES" ] && { [ -z "$AP_SAID" ] || [ "$AP_SAID" = "$AP_PLACEHOLDER" ]; }; then
  print_failure "Product code AP-Analytics may read changed without the 'AP-Analytics checked' line filled in" \
"Changed files:
$(echo "$AP_FILES" | sed 's/^/           /')
         Tick '- [x] AP-Analytics checked:' in the PR description and write after it what
         AP-Analytics now shows differently, or 'no AP impact' and why (CLAUDE.md,
         \"AP-Analytics check before every push\")."
fi

check_requires_docs \
  "Toolchain and environment surface" \
  '^(package\.json|package-lock\.json|\.env\.example|\.github/workflows/|scripts/check-docs-truth\.mjs|scripts/check-docs-impact\.sh)' \
  "Update README.md, docs/runbooks/DEVELOPMENT.md, docs/versions.md, or the relevant workflow/docs references."

echo ""
if [ "$FAILURES" -gt 0 ]; then
  echo "============================================================"
  echo "  ${FAILURES} documentation impact failure(s) found."
  echo "  Fix each one above in the PR or its description."
  echo "============================================================"
  exit 1
fi

echo "[docs-impact] All checks passed."
echo ""
