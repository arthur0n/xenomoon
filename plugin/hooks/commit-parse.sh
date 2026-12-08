#!/usr/bin/env bash
# Commit detection for the commit gate (PreToolUse), sourced by commit-gate.sh.
# The command is read by the one shell reader (ui/lib/shell-read.js, #138), never by a regex here:
# a regex read quoted text as a commit and missed `sh -c`, `eval` and `$(…)`.

# The folder of this file, taken when it is sourced, so has_commit finds shell-read.mjs beside it.
COMMIT_PARSE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# Ask the one shell reader (ui/lib/shell-read.js through shell-read.mjs, #138), which reads quotes,
# `sh -c`, `eval`, `$(…)` and wrappers like `rtk`, for its one JSON line. Sets SHELL_FACTS; returns
# 2 when the reader is unavailable (node missing, a non-zero exit, or output that is not that line).
# Needs no jq. $1 = the command
shell_facts() {
  SHELL_FACTS=""
  command -v node >/dev/null 2>&1 || return 2
  SHELL_FACTS="$(printf '%s' "$1" | node "$COMMIT_PARSE_DIR/shell-read.mjs" 2>/dev/null)" || return 2
  case "$SHELL_FACTS" in
    '{'*'"commit":'*'"gitMutate":'*'}') return 0 ;;
    *) return 2 ;;
  esac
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
