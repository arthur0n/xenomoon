#!/usr/bin/env bash
# Shared commit-command parsing for the commit gate (PreToolUse) and the label stamp (PostToolUse).
#
# These two hooks MUST agree on three questions — is this a commit, how many commits are in the
# line, and which issue does the commit cite. When each answered them with its own regex they
# drifted: the gate learned to recognise `git -C <path> commit` while the stamp did not, so a
# hand-made commit in that shape landed gated but UNSTAMPED — the fix merged, the issue open.
# One parser, sourced by both, is the only version of this that stays true.

# Every shape the main-loop carve-outs allow through: an optional `rtk` wrapper is covered by the
# leading non-word class, and `-C <path>` / `-c key=value` may repeat before the subcommand.
# A `-C` path may be QUOTED, and a real one often is: `git -C "repo with spaces" commit` was not
# recognised as a commit at all, so the gate exited silently and the stamp never ran — a hand commit
# landing entirely outside the pipeline. Both quote styles and the bare form are accepted.
GIT_OPT='[[:space:]]+-[cC][[:space:]]+("[^"]*"|'"'"'[^'"'"']*'"'"'|[^[:space:]]+)'
COMMIT_TOKEN="(^|[^[:alnum:]_])git(${GIT_OPT})*[[:space:]]+commit([[:space:]]|$)"

# Is there a commit in this command at all?
# $1 = the command
is_commit() { printf '%s' "$1" | grep -Eq "$COMMIT_TOKEN"; }

# The folder of this file, taken when it is sourced, so commit_read finds commit-message.mjs beside it.
COMMIT_PARSE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# How many `git commit` tokens the line holds. `grep -c` counts LINES, and a chained command is one
# line, so the matches themselves are counted. Used only when the message reader cannot run.
# $1 = the command
commit_token_count() { printf '%s' "$1" | grep -Eo "$COMMIT_TOKEN" | wc -l | tr -d ' '; }

# The reader's shape, checked on the slurped output: exactly ONE JSON object with a whole commit count,
# a list of string `dirs`, a string `dir` (or null with a string `dirWhy`), a string `issuesRepo`, a
# non-empty string `ref`, and one of the three states with its own field.
COMMIT_SHAPE='length == 1 and (.[0] | type == "object"
  and (.commits | type == "number" and . >= 0 and . == floor)
  and (.dirs | type == "array" and all(.[]; type == "string"))
  and ((.dir | type == "string") and .dirWhy == null or .dir == null and (.dirWhy | type == "string"))
  and (.issuesRepo | type == "string")
  and (.ref | type == "string" and length > 0)
  and ((.state == "issue" and (.issue | type == "number" and . >= 0 and . == floor))
    or .state == "none"
    or (.state == "unreadable" and (.why | type == "string"))))'

# The cached reading: the command it was read for, and the reader's JSON line ("" = it could not run).
COMMIT_READ_FOR=""
COMMIT_READ_JSON=""
COMMIT_READ_DONE=""

# Read the command ONCE through the quote-aware reader (ui/lib/commit-message.js through
# commit-message.mjs) into the cache above. Call it directly, not inside $(…), so the cache outlives
# the call: commit_read, commit_dir and commit_dir_count then reuse it and node starts once. The
# output must be exactly one line holding one JSON object of COMMIT_SHAPE; anything else (node
# missing, a non-zero exit, two lines, malformed JSON, jq missing) leaves no reading.
# The first load of a command fixes its folder and issue; later calls with the same command reuse it.
# $1 = the command, $2 = the folder it starts in (the hook payload's cwd; "" = the hook's own),
# $3 = an issue number handed over directly (issuekit commit), rendered into commit_ref
commit_load() {
  if [ -n "$COMMIT_READ_DONE" ] && [ "$COMMIT_READ_FOR" = "$1" ]; then return 0; fi
  local out=""
  if command -v node >/dev/null 2>&1; then
    out="$(printf '%s' "$1" | node "$COMMIT_PARSE_DIR/commit-message.mjs" "${2:-}" "${3:-}" 2>/dev/null)" || out=""
  fi
  case "$out" in *$'\n'*) out="" ;; esac
  if [ -n "$out" ] && ! printf '%s' "$out" | jq -se "$COMMIT_SHAPE" >/dev/null 2>&1; then out=""; fi
  COMMIT_READ_FOR="$1"
  COMMIT_READ_JSON="$out"
  COMMIT_READ_DONE=1
}

# The reading as ONE line: `issue <N> <commits>`, `none <commits>` or `unreadable <commits> <why>`.
# When the reader cannot run the line is `unreadable <token count> the message reader could not run`:
# unreadable, never "no issue", and the count falls back to commit_token_count so the one-commit rule
# still holds.
# $1 = the command
commit_read() {
  commit_load "$1"
  if [ -n "$COMMIT_READ_JSON" ]; then
    printf '%s' "$COMMIT_READ_JSON" | jq -r '
      if .state == "issue" then "issue \(.issue) \(.commits)"
      elif .state == "none" then "none \(.commits)"
      else "unreadable \(.commits) \(.why | gsub("\\s+"; " ") | ltrimstr(" ") | rtrimstr(" ")
        | if . == "" then "no reason given" else . end)"
      end'
  else
    printf 'unreadable %s the message reader could not run\n' "$(commit_token_count "$1")"
  fi
}

# How many commits does this command run? The reader's count (the token count when it cannot run).
# $1 = the command
commit_count() {
  local state a b
  read -r state a b _ <<<"$(commit_read "$1")"
  if [ "$state" = issue ]; then printf '%s' "$b"; else printf '%s' "$a"; fi
}

# The issue this COMMIT cites: the reference in the project's form (`(#N)`, or `(issue N)` when it
# names issues that way, e.g. a two-repo project, see commit_ref) in the SUBJECT (first line of the first -m) of the first
# commit in the line, read with shell quoting by ui/lib/commit-message.js. A reference elsewhere in
# the line, in another option or in the body does not count. Prints N, or nothing when there is no
# reference OR the command cannot be read for sure; each caller decides what nothing means.
# $1 = the command
commit_issue() {
  local state n
  read -r state n _ <<<"$(commit_read "$1")"
  if [ "$state" = issue ]; then printf '%s' "$n"; fi
}

# The repo `gh` must target with -R for this commit's issue: the project's `github.issuesRepo` when it
# is not the code repo. Nothing = the code repo (no -R, as before), or no reading. Decided in node
# (commit-message.mjs), never here.
# $1 = the command
commit_issues_repo() {
  commit_load "$1"
  [ -n "$COMMIT_READ_JSON" ] || return 0
  printf '%s' "$COMMIT_READ_JSON" | jq -j '.issuesRepo'
}

# The issue's reference in the project's form, rendered in node: `(#56)` or `(issue 56)`, with `N`
# for the number when the commit cites none. Nothing when there is no reading.
# $1 = the command
commit_ref() {
  commit_load "$1"
  [ -n "$COMMIT_READ_JSON" ] || return 0
  printf '%s' "$COMMIT_READ_JSON" | jq -j '.ref'
}

# The directory the commit actually runs in. `git -C <path> commit` and `cd <child> && git commit`
# commit in ANOTHER repo, so a caller that checks HEAD — or edits an issue — in the hook's own cwd is
# inspecting the wrong tree and can label an issue in a repo that never committed. Prints nothing
# when the commit runs here, which every caller reads as "here"; a relative folder is relative to
# the hook's cwd.
#
# The folder is the reader's `dir`: its leading `cd`s and `-C` values in order, decoded with shell
# quoting (ui/lib/commit-message.js folderAt). It used to be sed over the raw command, which is
# line-based: a message whose SECOND line starts `-C /other` gave `/other`. When the reader cannot
# run, or the folder cannot be read (commit_dir_why), this prints nothing and never falls back to
# scanning the text; the gate asks on both.
# $1 = the command
commit_dir() {
  commit_load "$1"
  [ -n "$COMMIT_READ_JSON" ] || return 0
  printf '%s' "$COMMIT_READ_JSON" | jq -j '.dir // ""'
}

# Why the commit's folder cannot be read (a `cd "$X"`, pushd, a cd in a pipe…), or nothing.
# $1 = the command
commit_dir_why() {
  commit_load "$1"
  [ -n "$COMMIT_READ_JSON" ] || return 0
  printf '%s' "$COMMIT_READ_JSON" | jq -j '.dirWhy // ""'
}

# How many `-C` options does the git invocation that commits carry? The length of the reader's
# `dirs`, so a `-C` in the message, or in another command of the line, does not count, and
# `-c key=value` is not counted. 0 when the reader cannot run.
# $1 = the command
commit_dir_count() {
  commit_load "$1"
  if [ -n "$COMMIT_READ_JSON" ]; then
    printf '%s' "$COMMIT_READ_JSON" | jq -r '.dirs | length'
  else
    printf '0'
  fi
}
