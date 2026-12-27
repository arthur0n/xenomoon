#!/usr/bin/env bash
# Commit detection for the commit gate (PreToolUse), sourced by commit-gate.sh.
# The command is read by the one shell reader (ui/lib/shell-read.js, #138), never by a regex here:
# a regex read quoted text as a commit and missed `sh -c`, `eval` and `$(…)`.

# The folder of this file, taken when it is sourced, so has_commit finds shell-read.mjs beside it.
COMMIT_PARSE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# Run shell-read.mjs beside this file on stdin $1, with the mode $2 ("" for none), into READER_LINE.
# Returns 2 when node is not installed, 3 when node runs but the reader fails (a non-zero exit, or
# output that does not match the case pattern $3). Needs no jq.
reader_line() {
  READER_LINE=""
  command -v node >/dev/null 2>&1 || return 2
  READER_LINE="$(printf '%s' "$1" | node "$COMMIT_PARSE_DIR/shell-read.mjs" ${2:+"$2"} 2>/dev/null)" || return 3
  # shellcheck disable=SC2254 # $3 is a pattern on purpose
  case "$READER_LINE" in
    $3) return 0 ;;
    *) return 3 ;;
  esac
}

# Ask the one shell reader (ui/lib/shell-read.js through shell-read.mjs, #138), which reads quotes,
# `sh -c`, `eval`, `$(…)` and wrappers like `rtk`, for its one JSON line. Sets SHELL_FACTS; returns
# 2 when the reader is unavailable (node missing, a non-zero exit, or output that is not that line).
# Needs no jq. $1 = the command
shell_facts() {
  reader_line "$1" "" '{*"commit":*"gitMutate":*}' || return 2
  SHELL_FACTS="$READER_LINE"
}

# The destructive guards' facts (#264: ui/lib/consequential.destroy.js through shell-read.mjs
# --destroy) into DESTROY_FACTS. 2 when node is not installed: the guard keeps its raw patterns
# alone. 3 when node runs but the reader fails or answers something that is not its facts: the
# guard asks once its raw patterns had their chance to refuse (destroy_unread). Only exactly one
# record with the four fields as booleans, in this order, counts as facts. $1 = the command
destroy_facts() {
  local b='(true|false)'
  local facts_re="^\\{\"git\":$b,\"del\":$b,\"device\":$b,\"text\":$b\\}\$"
  DESTROY_FACTS=""
  DESTROY_UNREAD=1
  reader_line "$1" --destroy '*'
  case $? in
    0) ;;
    2) DESTROY_UNREAD=0 && return 2 ;;
    *) return 3 ;;
  esac
  [[ $READER_LINE =~ $facts_re ]] || return 3
  DESTROY_FACTS="$READER_LINE"
  DESTROY_UNREAD=0
}

# True when the last destroy_facts had node but no facts: the guard must ask, never pass.
destroy_unread() { [[ ${DESTROY_UNREAD:-0} == 1 ]]; }

# One boolean of DESTROY_FACTS: 0 = true, 1 = false. $1 = the field
destroy_fact() {
  case "$DESTROY_FACTS" in
    *"\"$1\":true"*) return 0 ;;
    *) return 1 ;;
  esac
}

# The command of a PreToolUse payload into HOOK_CMD: read by jq, or by node when jq is missing.
# Returns 2 when neither can read it (the guard then asks). $1 = the payload
hook_command() {
  HOOK_CMD=""
  if command -v jq >/dev/null 2>&1; then
    HOOK_CMD="$(printf '%s' "$1" | jq -r '.tool_input.command // empty' 2>/dev/null)" && return 0
  fi
  reader_line "$1" --command '*' || return 2
  HOOK_CMD="$READER_LINE"
}

# Reads one boolean field of the reader's line. $1 = the command, $2 = the field.
# Returns 0 = true, 1 = false, 2 = the reader is unavailable.
shell_fact() {
  shell_facts "$1" || return 2
  case "$SHELL_FACTS" in
    *"\"$2\":true"*) return 0 ;;
    *"\"$2\":false"*) return 1 ;;
    *) return 2 ;;
  esac
}

# Does a segment the shell runs commit (`git [global options] commit`)? 0 = yes, 1 = no, 2 = the
# reader is unavailable. $1 = the command
has_commit() { shell_fact "$1" commit; }

# Does a segment the shell runs mutate the repo or push (ui/lib gitMutates + push)? 0 = yes,
# 1 = no, 2 = the reader is unavailable. $1 = the command
git_mutates() { shell_fact "$1" gitMutate; }
