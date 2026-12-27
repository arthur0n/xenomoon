#!/usr/bin/env bash
# PreToolUse(Bash) guard: block destructive / working-tree-discarding git for ALL callers
# (subagents AND the main session). A refactor agent once ran `git checkout <file>` + `git stash`
# to "clean the baseline" and destroyed an entire uncommitted build — this prevents a recurrence.
#
# Blocks:  git reset | checkout | restore | stash | clean   (also when rtk-prefixed or in an && chain)
# Allows:  git status | diff | log | show | add | commit | push | pull | fetch | switch | branch ...
#          (commit/push don't discard work; use `git switch -c` to create branches; a forced
#          switch, `-f`/`--force`/`--discard-changes`, is blocked, #264)
# ASKS:    a SINGLE explicit-pathspec `git checkout <file>` / `git restore <file>` — the one
#          legitimate destructive case (restoring a known-noise file like a dirtied lockfile to
#          its committed state). Human approval IS the gate: the command must be the whole line
#          (no chaining), every arg a plain path (no flags, no `.`, no globs). Everything broader
#          stays a hard deny.
# ALLOWS:  the one undo of a staging, `git restore --staged <files>`, with no prompt, only when it
#          is the whole command on one line, every name plain or in single quotes (no option among
#          or after the names, no `.`/`..`, no glob), and in the payload's cwd every named index
#          entry is a plain one (`git ls-files -v` shows only `H `: no assume-unchanged, no
#          skip-worktree, no conflict) whose working copy equals it (`git diff --no-ext-diff
#          --no-textconv --quiet`, fsmonitor off). Then only the index changes and nothing is lost.
#
# #264: the command is also read the way the shell runs it (commit-parse.sh `destroy_facts`, the
# one shell reader): a discarding git is refused in any word order (`git -C <dir> reset`), behind
# any program that runs its words (`xargs`, `find -exec`, `ssh host '…'`), and a forced `switch`.
# The raw pattern below stays the default; the one way out is a plain text line (`text`: one echo,
# printf, grep, git commit or issuekit, the guarded words only in plain quotes; see `plainText`
# in ui/lib/consequential.destroy.js). That check runs LAST, after the undo and the ask above. Without jq, node reads the
# payload; without node, the raw pattern alone (as before); with neither, the guard asks. Node there
# but the reader failed or gave no facts: the raw pattern refuses, anything else asks.
#
# Reads the PreToolUse payload on stdin; emits a decision (exit 0) only on a match.
payload="$(cat)"

# The deny below names `issuekit`, and a terminal session has no prompt block telling it which one.
# Sourcing is best-effort: a missing helper must never cost this guard its deny, so a fallback note
# stands in. (Defined BEFORE the source so the source can override it, not the other way round.)
issuekit_note() { printf ' (`issuekit` means the copy shipped with this framework.)'; }
# shellcheck source=./issuekit-path.sh
. "$(dirname "$0")/issuekit-path.sh" 2>/dev/null || true
# shellcheck source=./commit-parse.sh
. "$(dirname "$0")/commit-parse.sh" 2>/dev/null || true

decision() { # $1 = allow|deny|ask, $2 = reason; without jq its quotes and backslashes are escaped here
  local r
  if ! r="$(printf '%s' "$2" | jq -Rs . 2>/dev/null)" || [[ -z $r ]]; then
    r="${2//\\/\\\\}"
    r="\"${r//\"/\\\"}\""
  fi
  printf '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"%s","permissionDecisionReason":%s}}' \
    "$1" "$r"
}

if ! hook_command "$payload"; then
  decision ask "This command could not be read (neither jq nor node runs here), so the destructive-git guard cannot check it. Confirm only if it discards no uncommitted work."
  exit 0
fi
cmd="$HOOK_CMD"
UNSTAGE_FORM="\`git restore --staged <files>\` alone on one line, each name plain or in single quotes (a name that starts with - after a first --), passes with no prompt when every named file's working copy equals its staged copy"

# The names of the one allowed unstage command, into the array `names`; fails on any other shape.
# Parsed with bash regexes only: nothing is evaluated.
unstage_names() { # $1 = the command
  local rest name quoted dashdash=0 LC_ALL=C
  # Only a plain space separates words, so the names read here are the words bash passes.
  local head_re='^ *(rtk +)?git +restore +--staged(( .*)?)$'
  local tok_re="^ +('([^']*)'|([A-Za-z0-9_./-]+))(.*)$"
  local glob_re='[][*?\\]' # git reads these as a pattern
  names=()
  # Any byte outside printable ASCII anywhere, also in quotes (tab, vertical tab, form feed, CR,
  # newline, DEL, non-ASCII whitespace ...): not this form.
  [[ $1 == *[^[:print:]]* ]] && return 1
  [[ $1 =~ $head_re ]] || return 1
  rest="${BASH_REMATCH[2]}"
  until [[ $rest =~ ^[[:space:]]*$ ]]; do
    [[ $rest =~ $tok_re ]] || return 1
    quoted=0
    [[ ${BASH_REMATCH[1]:0:1} == "'" ]] && quoted=1
    name="${BASH_REMATCH[2]}${BASH_REMATCH[3]}"
    rest="${BASH_REMATCH[4]}"
    if [[ $name == "--" && $quoted == 0 && $dashdash == 0 && ${#names[@]} == 0 ]]; then
      dashdash=1
      continue
    fi
    [[ $dashdash == 0 && $name == -* ]] && return 1
    [[ $name =~ $glob_re || $name =~ ^: || $name =~ ^[./]*$ || $name =~ (^|/)\.\.(/|$) ]] && return 1
    names+=("$name")
  done
  [[ ${#names[@]} -gt 0 ]]
}

# True when the named files' index entries are plain and their working copies equal them.
unstage_is_safe() { # $1 = the cwd; the names are in `names`
  local listed
  [[ -n $1 && -d $1 ]] || return 1
  listed="$(git -C "$1" -c core.fsmonitor=false ls-files -v -- "${names[@]}" 2>/dev/null)" || return 1
  if [[ -n $listed ]] && printf '%s\n' "$listed" | grep -qv '^H '; then return 1; fi
  git -C "$1" -c core.fsmonitor=false diff --no-ext-diff --no-textconv --quiet -- "${names[@]}" >/dev/null 2>&1
}

raw=0
if printf '%s' "$cmd" | grep -Eq '(^|[^[:alnum:]_])git[[:space:]]+(reset|checkout|restore|stash|clean)([[:space:]]|$)'; then
  raw=1
  # The one undo of a staging: only the index changes, and the working copy holds the same content.
  if unstage_names "$cmd" && unstage_is_safe "$(printf '%s' "$payload" | jq -r '.cwd // empty' 2>/dev/null)"; then
    decision allow "Undo of a staging: only the index changes; every named file's working copy equals its staged copy."
    exit 0
  fi
  # Escape hatch: whole command is one checkout/restore with explicit file pathspecs only.
  if printf '%s' "$cmd" | grep -Eq '^[[:space:]]*(rtk[[:space:]]+)?git[[:space:]]+(checkout|restore)([[:space:]]+--)?([[:space:]]+[A-Za-z0-9_./][A-Za-z0-9_./-]*)+[[:space:]]*$' &&
    ! printf '%s' "$cmd" | grep -Eq '[;&|<>]' &&
    ! printf '%s' "$cmd" | grep -Eq '[[:space:]]\.([[:space:]]|$)'; then
    decision ask "Single-file git checkout/restore DISCARDS uncommitted changes to the named path(s), restoring the committed version. This is the one destructive-git form allowed with explicit human approval (e.g. restoring a dirtied lockfile). Confirm only if losing the working-tree edits to these exact files is intended."
    exit 0
  fi
fi

# Refuse a discarding git the reader finds, or the raw match unless the line is plain text. Node is not installed: the raw match alone, as before #264. Node runs but the reader
# failed: the raw match refuses, anything else asks.
if destroy_facts "$cmd"; then
  destroy_fact git || { [[ $raw == 1 ]] && ! destroy_fact text; } || exit 0
elif [[ $raw == 0 ]]; then
  if destroy_unread; then
    decision ask "The shell reader failed on this command (node runs, but gave no answer), so the destructive-git guard cannot fully check it. Confirm only if it discards no uncommitted work."
  fi
  exit 0
fi
decision deny "Destructive git is blocked by Xenomoon Forge safety policy. git reset/checkout/restore/stash/clean and a forced git switch discard or rewrite uncommitted working-tree changes and once wiped an entire uncommitted build. Pipeline work NEVER needs the user's checkout moved — the internal tool carries the convention: stale PR branch → \`issuekit pr update <PR#>\` (merges base in server-side, re-fires checks, touches nothing local); stale local branch → \`issuekit branch sync <name>\` (safe pointer move, refuses when checked out).$(issuekit_note) Only for real conflict resolution: work from origin/<branch> in an isolated worktree (\`issuekit worktree <N> --branch <name>\`). A stale local branch is the human's own concern — mention it as FYI, never escalate it as a blocker. Read-only git, git switch -c, add/commit/push stay allowed; a single un-chained \`git restore <file>\` with explicit paths surfaces a human approval prompt. To undo a staging only: ${UNSTAGE_FORM}; a file edited or deleted again after the staging stays refused (its staged copy would be lost): the owner undoes that staging."
exit 0
