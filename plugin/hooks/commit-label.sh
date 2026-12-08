#!/usr/bin/env bash
# PostToolUse(Bash) — DETERMINISTIC deploy-gate labelling. CORE, and the FALLBACK half of a pair:
# `issuekit commit` stamps these labels in the same call as the commit it records, which is where
# the bookkeeping belongs. This hook exists because a commit made BY HAND is still permitted — and
# an unstamped commit leaves the fix merged and its issue open forever, which is exactly what
# happened to #43/#45/#47 when this was a model step. Companion to commit-gate.sh (PreToolUse). The pipeline's promise ("a committed fix auto-closes on deploy")
# depends on the issue carrying `fixed-pending-deploy` — the ONLY label close-deployed-issues.yml
# reads. Leaving that to a model step (commit step 6) orphaned #43/#45/#47: the fix merged but the
# label never flipped, so the issue never closed. This hook re-derives the label from the commit
# itself, the instant it lands, for ALL callers — no prompt discipline.
#
#   git commit cites its issue AND that commit is now HEAD  → stamp `committed` +
#       `fixed-pending-deploy`, drop `needs-deploy` on #N. Idempotent, non-fatal, never blocks
#       (PostToolUse — the commit already ran; we only reconcile labels).
#   commit failed / HEAD cites no issue / gh unreachable → silent no-op (never surface noise).
#
# Keys on the SAME reference as commit-gate (commit-parse.sh commit_issue: the project's form, `(#N)`
# or `(issue N)`, parenthesised in the subject). A `Closes #N` non-gated commit does
# NOT match — those close on merge by keyword and must not be deploy-gated. Loads in bound-project
# sessions for every caller; reads the PostToolUse payload on stdin.
payload="$(cat)"
cmd="$(printf '%s' "$payload" | jq -r '.tool_input.command // empty' 2>/dev/null)"
payload_cwd="$(printf '%s' "$payload" | jq -r '.cwd // empty' 2>/dev/null)"

# Command parsing is SHARED with the gate — see commit-parse.sh. Answering "is this a commit" and
# "which issue" with a second regex is how this hook fell behind when the gate learned `git -C`.
# shellcheck source=./commit-parse.sh
. "$(dirname "$0")/commit-parse.sh"
is_commit "$cmd" || exit 0

# Read ONCE here, in the hook's own shell: each $(commit_issue …)/$(commit_dir …) below is a
# subshell, and a cache filled inside one dies with it, so a second read that failed gave an empty
# folder = this repo. No reading → no stamp.
commit_load "$cmd" "$payload_cwd"
[ -n "$COMMIT_READ_JSON" ] || exit 0

n="$(commit_issue "$cmd")"
[ -z "$n" ] && exit 0
# The reference in the project's form and the issues repo, both decided by the reader (node).
ref="$(commit_ref "$cmd")"
issues_repo="$(commit_issues_repo "$cmd")"

not_stamped() { # $1 = why the folder is not known
  msg="commit-label: deploy-gate labels for $ref were NOT stamped — $1. Stamp them with \`issuekit commit\`, or commit as \`git -C <child> commit\`."
  jq -cn --arg m "$msg" '{hookSpecificOutput:{hookEventName:"PostToolUse",additionalContext:$m}}'
}

# The folder the commit ran in: the reader's, the same one the gate judged (commit_dir after the
# command's own `cd`s and -C, relative to the payload's cwd). A folder the reader cannot follow is
# not "here": stamping the hook's own repo would label an issue in a repo that never committed.
base="${payload_cwd:-$PWD}"
dir_why="$(commit_dir_why "$cmd")"
if [ -n "$dir_why" ]; then
  not_stamped "the folder this commit ran in could not be read ($dir_why)"
  exit 0
fi
cdir="$(commit_dir "$cmd")"
case "$cdir" in
  "") repo_dir="$base" ;;
  /*) repo_dir="$cdir" ;;
  *) repo_dir="$base/$cdir" ;;
esac
# Multi-repo workspace (ui/lib/workspace.js, probe #35 item 17): a plain `git commit` at the workspace
# PARENT is not in a repo — `git log` is empty and the labels would silently never be stamped. Inside
# a workspace, say so to the agent instead of a silent no-op.
ws_root() { d="$1"; while [ "$d" != "/" ]; do [ -f "$d/.xenomoon/workspace.json" ] && { echo "$d"; return; }; d="$(dirname "$d")"; done; }
if ! git -C "$repo_dir" rev-parse --git-dir >/dev/null 2>&1; then
  ws="$(ws_root "$base")"
  [ -n "$ws" ] && not_stamped "the hook runs at the workspace parent ($ws), not in a repo, and could not tell which child repo committed"
  exit 0
fi

# Confirm the commit actually landed: HEAD's subject must cite the same reference, in the project's
# form. Guards against a failed/empty commit (nothing staged, hook-denied, pre-commit failure) where
# HEAD didn't move.
head_subject="$(git -C "$repo_dir" log -1 --pretty=%s 2>/dev/null || true)"
printf '%s' "$head_subject" | grep -qF "$ref" || exit 0

# Reconcile the deploy-gate labels. Idempotent, so running after `issuekit commit` (which already
# stamped them) is a no-op rather than a conflict. Best-effort — never fail the turn if gh is down.
# …and label the issue of THAT repo: `gh` resolves the repo from its working directory, so running
# it here would stamp whatever repo the hook happens to sit in; a project whose issues live in another
# repo names it with -R.
gh_repo=()
[ -n "$issues_repo" ] && gh_repo=(-R "$issues_repo")
(
  cd "$repo_dir" 2>/dev/null || exit 0
  gh issue edit "$n" "${gh_repo[@]}" \
    --add-label committed \
    --add-label fixed-pending-deploy \
    --remove-label needs-deploy >/dev/null 2>&1
) || exit 0

exit 0
