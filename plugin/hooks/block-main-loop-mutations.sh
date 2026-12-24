#!/usr/bin/env bash
# PreToolUse(Bash) ROLE gate: the MAIN LOOP (orchestrator) routes work — it never mutates the
# repo itself. Sub-agents are untouched; they are the ones meant to have this access.
#
# Why a hook when ui-control.js already denies the same class: that deny lives in the SDK
# permission layer (orchestratorGate → canUseTool), which exists ONLY inside a web-UI server
# session. A plain terminal session on a bound project loads the PLUGIN but not the server, so
# the orchestrator there had the full affordance while the spine told it otherwise. Post-mortem
# (2026-08-17): "a rule I have to RECALL loses to a tool that's PRESENT in every turn" — the
# session could recite the prohibition while breaking it a dozen times. This closes the
# affordance at the tool boundary, so there is nothing left to remember.
#
#   main loop + mutating git      → DENY   (push included; the text names ONE next step:
#                                           ui/lib/main-git-route.js, #239)
#   main loop + merge/promote     → policy (moved to consequential-gate.mjs beside this file: it
#                                           reads the project's policy.merge, which a role hook
#                                           deliberately cannot — ask by default, allow by opt-in)
#   main loop + read-only git     → allow  (status/log/diff/show/fetch/ls-remote/rev-parse,
#                                           `branch`/`worktree list` — investigation IS its job)
#   main loop + issuekit (rest)   → allow  (search/new/attempt/resolve/branch/pr are the
#                                           SANCTIONED plumbing path — the line is ROLE, not risk)
#   sub-agent (agent_id present)  → allow  (the developer legitimately does git surgery)
#
# `git add` stays open: the main loop stages its files, then commits with `issuekit commit <N>`.
# A typed `git commit` is denied like every other mutating git (#138).
#
# Reads the PreToolUse payload on stdin; emits a decision (exit 0) only on a match.
payload="$(cat)"
cmd="$(printf '%s' "$payload" | jq -r '.tool_input.command // empty' 2>/dev/null)"
[ -n "$cmd" ] || exit 0

# Sub-agents keep full access — this gate is about the orchestrator's ROLE, not about risk.
agent_id="$(printf '%s' "$payload" | jq -r '.agent_id // empty' 2>/dev/null)"
[ -n "$agent_id" ] && exit 0

decision() { # $1 = deny|ask, $2 = reason
  printf '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"%s","permissionDecisionReason":%s}}' \
    "$1" "$(printf '%s' "$2" | jq -Rs .)"
}

# This gate's whole job is routing the orchestrator to issuekit, and a terminal session has no
# prompt block saying which issuekit. Fallback first, so a missing helper costs the note, never the
# decision.
issuekit_note() { printf ' (`issuekit` means the copy shipped with this framework.)'; }
# shellcheck source=./issuekit-path.sh
. "$(dirname "$0")/issuekit-path.sh" 2>/dev/null || true

# Merge/promote consent moved OUT of this hook (2026-08-21): a role hook reads no config by
# design, so its unconditional ASK could never honor `policy.merge: allow` — which froze every
# autonomous run at the merge step. consequential-gate.mjs (same directory, fires on the same
# PreToolUse) now owns that judgement, policy-aware: ask by default, allow by per-project opt-in,
# and a worker's merge-shaped command stays refused there.

# State-mutating git (or a push), read by the one shell reader through `git_mutates`
# (commit-parse.sh → shell-read.mjs → ui/lib gitMutates, the same definition ui-control.js uses):
# quotes, `sh -c`, `eval`, `$(…)` and run words like `rtk` are read, quoted text is never a command.
rc=2
# shellcheck source=./commit-parse.sh
if . "$(dirname "$0")/commit-parse.sh" 2>/dev/null && command -v git_mutates >/dev/null 2>&1; then
  git_mutates "$cmd"
  rc=$?
fi
rc_read="$rc" # 2: the reader did not run, so no next step can be named
# Reader unavailable (node missing, the helper missing, a broken install): deny only a line naming `git` as a word, and
# let the rest through — no ask storm on every command (same reasoning as commit-gate.sh).
if [ "$rc" -eq 2 ] && printf '%s' "$cmd" | grep -Eq '(^|[^[:alnum:]_.-])git([^[:alnum:]_.-]|$)'; then
  rc=0
fi

# The refusal text with its ONE next step, from ui/lib/main-git-route.js (#239), the text the web
# twin (ui-control.js) writes too. The pass tool is named only in a project session
# (XENOMOON_PROJECT_SESSION=1). Prints nothing when node or that file cannot run. $1 = the command
route_text() {
  command -v node >/dev/null 2>&1 || return 0
  # shellcheck disable=SC2016 # the JS below is single-quoted on purpose
  printf '%s' "$1" | node --input-type=module -e '
const { pathToFileURL } = await import("node:url");
const { resolve } = await import("node:path");
const { mainGitRoute } = await import(pathToFileURL(resolve(process.argv[1])).href);
let cmd = "";
for await (const c of process.stdin) cmd += c;
process.stdout.write(mainGitRoute(cmd, { projectSession: process.env.XENOMOON_PROJECT_SESSION === "1" }));
' "$(dirname "$0")/../../ui/lib/main-git-route.js" 2>/dev/null
}

if [ "$rc" -eq 0 ]; then
  text=""
  [ "$rc_read" = 0 ] && text="$(route_text "$cmd")"
  if [ -n "$text" ]; then
    case "$text" in *issuekit*) text="$text$(issuekit_note)" ;; esac
    decision deny "$text"
  else
    decision deny "Mutating git is refused for the main session (read-only git stays open). The command reader could not run, so no next step can be named for this command."
  fi
fi
exit 0
