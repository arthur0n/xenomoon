#!/usr/bin/env bash
# check-spine-agnostic.sh — fails when a project's name is written into the framework.
# The framework (domains/, plugin/, ui/server/) ships to every project, so a project's
# name there is a leak: it belongs in the project's own CLAUDE.md. The match ignores case.
#
#   --project <term>   check this term (an ERE; "a|b" checks several)
#   --no-project       skip the check
#
# With no flag the terms come from every project of this install (.xenomoon.json), through
# installTerms() in ui/server/cli/known-projects.js, the same terms the contamination gate
# uses. No project bound -> no terms, and the check does not run.
#
# Exit 0 = clean. Exit 1 = leak (printed). Exit 2 = usage error.
set -euo pipefail
cd "$(dirname "$0")/.."

usage() { echo "usage: check-spine-agnostic.sh [--project <term>] [--no-project]" >&2; exit 2; }
PROJECT=""
SKIP_PROJECT=0
while [ $# -gt 0 ]; do
  case "$1" in
    --project) [ -n "${2:-}" ] || usage; PROJECT="$2"; shift 2 ;;
    --no-project) SKIP_PROJECT=1; shift ;;
    *) usage ;;
  esac
done

DERIVED=0
if [ -z "$PROJECT" ] && [ "$SKIP_PROJECT" = 0 ] && [ -f .xenomoon.json ] && command -v node >/dev/null 2>&1; then
  # An ERE alternation of the proper nouns of EVERY project this install serves ("acme|acme-web|
  # beta"), or empty — the same installTerms() the contamination gate uses.
  PROJECT="$(node --input-type=module -e '
import { installTerms } from "./ui/server/cli/known-projects.js";
const { denylist } = installTerms(".");
if (denylist.length) console.log(denylist.join("|"));
' 2>/dev/null || true)"
  [ -n "$PROJECT" ] && DERIVED=1
fi

leak=0

# Case-INSENSITIVE: the terms arrive lowercased, and a leak writes the project's name the way
# prose does ("Acme"). NO EXCLUSIONS: everything under domains/, plugin/ and ui/server/ ships to
# every project; if one of them ever needs an example, it uses a made-up name.
if [ "$SKIP_PROJECT" = 0 ] && [ -n "$PROJECT" ] &&
   git grep -nIEi "$PROJECT" -- domains plugin ui/server >/dev/null 2>&1; then
  echo "FAIL: project term '$PROJECT' hardcoded into the framework (it belongs in the project's own CLAUDE.md) —" >&2
  git grep -nIEi "$PROJECT" -- domains plugin ui/server >&2 || true
  leak=1
fi

if [ "$leak" = 0 ]; then
  # Plain `if`s, not `[ x ] && y` chains: under `set -e` a false test at the end of the list
  # exits the script before the ok line ever prints (it did, silently, until this comment).
  scope="no project hardcoding"
  if [ "$SKIP_PROJECT" = 1 ]; then
    scope="project check SKIPPED (--no-project)"
  elif [ -n "$PROJECT" ]; then
    if [ "$DERIVED" = 1 ]; then
      scope="$scope (terms: '$PROJECT', auto-derived from .xenomoon.json)"
    else
      scope="$scope (terms: '$PROJECT')"
    fi
  else
    scope="$scope (NO project bound — the check did not run)"
  fi
  echo "ok — framework names no project: $scope."
fi
exit "$leak"
