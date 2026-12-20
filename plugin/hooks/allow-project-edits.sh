#!/usr/bin/env bash
# PreToolUse(Edit|Write|MultiEdit|NotebookEdit) grant — let a SUB-AGENT edit project
# content + framework library without an interactive prompt. This is the lever that
# reaches a BACKGROUNDED (headless) sub-agent: it has no interactive approver, so the
# SDK auto-denies any edit that isn't pre-granted (SDKPermissionDeniedMessage,
# decision_reason_type "asyncAgent" — "Permission prompts are not available in this
# context"). A PreToolUse decision bypasses the whole permission layer (canUseTool,
# permissionMode, allow rules) for ALL callers — see block-destructive-shell.sh — so an
# "allow" here lands even when the SDK refuses a plugin's `permission-mode: acceptEdits`
# (the CLI drops escalating modes from a repo/plugin trust tier; see
# filterEscalatingDefaultMode), which is what silently broke background edits.
#
# Scope (kept deliberately narrow):
#   * Sub-agents ONLY — gated on `agent_id` (present only inside an AgentTool worker,
#     absent on the main thread; same field caveman-reminder.sh uses). The orchestrator
#     keeps its interactive approval policy untouched.
#   * `.claude/` stays gated — never granted here; config-dir authoring (skills/agents/
#     CLAUDE.md) remains a foreground, human-approved act (it falls through to the normal
#     layer → prompts foreground, auto-denies in background, as documented).
#   * The project-root `design/` dir stays gated — PRDs belong to the product-owner, which is
#     foreground-only by charter, so its writes take interactive approval. Only the ROOT
#     design/ dir is carved out: a product folder like src/design/ stays granted.
#   * Writes only under the game project (cwd) or the shared asset library
#     ($XENOMOON_ASSET_LIBRARY). Anything else falls through to the normal layer rather
#     than being broadened.
#   * The framework library ($XENOMOON_LIBRARY) is DENIED to a sub-agent (#87): only a
#     promotion writes it. The target is resolved first (leaf symlink, nearest existing
#     parent via `cd -P`, `..` folded), so neither a `..` nor a symlink slips past, and the
#     deny comes before every grant, the write-grants file included.
#
# Reads the PreToolUse payload on stdin; emits an allow decision (exit 0) only on a match,
# otherwise exits silently so the normal permission layer decides.
payload="$(cat)"

# Sub-agent only — the main orchestrator is never auto-granted here.
agent_id="$(printf '%s' "$payload" | jq -r '.agent_id // empty' 2>/dev/null)"
[ -z "$agent_id" ] && exit 0

# Target path (file_path for Edit/Write/MultiEdit, notebook_path for NotebookEdit).
fp="$(printf '%s' "$payload" | jq -r '.tool_input.file_path // .tool_input.notebook_path // empty' 2>/dev/null)"
[ -z "$fp" ] && exit 0

# Fold a `.`/`..` missing tail ($2) against a physical parent ($1); prints the absolute path.
fold_tail() {
  local base="$1" t="$2" out="" comp r
  while [ -n "$t" ]; do
    comp="${t%%/*}"
    case "$t" in */*) t="${t#*/}" ;; *) t="" ;; esac
    case "$comp" in
      "" | .) ;;
      ..) if [ -n "$out" ]; then out="${out%/*}"; else base="$(dirname "$base")"; fi ;;
      *) out="$out/$comp" ;;
    esac
  done
  r="${base%/}$out"
  printf '%s\n' "${r:-/}"
}

# Resolve an absolute path where a write would land. A LEAF symlink (also a dangling one: `-L`
# is lstat-based, bash manual "Bash Conditional Expressions") is followed hop by hop with plain
# `readlink` (BSD and GNU both print the link's target; `readlink -f`/`realpath` are missing on
# older macOS); a relative target resolves against the link's own directory. Then the nearest
# existing parent is resolved with `cd -P` and the missing tail is kept as written; a `.`/`..` in
# that tail is folded against the physical parent and the result resolved once more. Sets `real`,
# and `dotted=1` when the tail held a `.`/`..`. Returns 1 when the path cannot be resolved.
resolve_path() {
  local tgt="$1" hops=0 pass link d rest
  dotted=0
  for pass in 1 2; do
    while [ -L "$tgt" ]; do
      hops=$((hops + 1))
      [ "$hops" -le 40 ] || return 1
      link="$(readlink "$tgt")" || return 1
      [ -n "$link" ] || return 1
      case "$link" in
        /*) tgt="$link" ;;
        *) tgt="$(dirname "$tgt")/$link" ;;
      esac
    done
    d="$(dirname "$tgt")"
    rest="$(basename "$tgt")"
    while [ ! -d "$d" ]; do
      rest="$(basename "$d")/$rest"
      d="$(dirname "$d")"
    done
    d="$(cd -P "$d" 2>/dev/null && pwd)" || return 1
    real="${d%/}/$rest"
    case "/$rest/" in */../* | */./*) ;; *) return 0 ;; esac
    dotted=1
    [ "$pass" -eq 1 ] || return 1
    tgt="$(fold_tail "$d" "$rest")"
  done
}

case "$fp" in
  /*) fp_abs="$fp" ;;
  *) fp_abs="$PWD/$fp" ;;
esac
resolved=1
resolve_path "$fp_abs" || resolved=0
fp_real="$real"
fp_dotted="$dotted"

# The framework library is written only by a promotion (#87): a sub-agent's write there is
# denied, before any grant. A path that cannot be resolved gets no grant at all.
if [ -n "$XENOMOON_LIBRARY" ]; then
  [ "$resolved" -eq 1 ] || exit 0
  lib="$XENOMOON_LIBRARY"
  resolve_path "$lib" && lib="$real"
  case "$fp_real" in
    "$lib" | "$lib"/*)
      jq -cn '{hookSpecificOutput:{hookEventName:"PreToolUse",permissionDecision:"deny",permissionDecisionReason:"only a promotion writes the framework library"}}'
      exit 0
      ;;
  esac
fi

# Case-by-case grants — the "allowlist as we go" lever. The human lists path prefixes in
# <project>/.xenomoon/write-grants (one per line, `#` comments; relative to the project
# root or absolute) and a background agent may then Write/Edit under them. An explicit
# line IS the human approval, so it deliberately overrides the `.claude/` and `design/`
# carve-outs below — that is what lets a chosen background worker (e.g. a tool-builder
# authoring a skill) complete its task instead of dying on the async auto-deny.
grants="$PWD/.xenomoon/write-grants"
if [ -f "$grants" ]; then
  while IFS= read -r line || [ -n "$line" ]; do
    case "$line" in "" | \#*) continue ;; esac
    g="${line%/}"
    case "$g" in
      /*) abs="$g" ;;
      *) abs="$PWD/$g" ;;
    esac
    case "$fp" in
      "$g" | "$g"/* | "$abs" | "$abs"/*)
        jq -cn '{hookSpecificOutput:{hookEventName:"PreToolUse",permissionDecision:"allow",permissionDecisionReason:"xenomoon: explicit write-grants path (background-safe grant)"}}'
        exit 0
        ;;
    esac
  done <"$grants"
fi

# Never grant config-dir edits — keep `.claude/` foreground/human-approved.
# The project-ROOT design/ dir is likewise carved out: it belongs to the product-owner, which
# runs FOREGROUND-ONLY by charter, so its writes get interactive approval — background
# workers must not silently write design docs (handcrafted access, not a blanket grant).
# Anchored to the root on purpose: a product folder like src/design/ stays granted.
case "$fp" in
  .claude/* | */.claude/* | design/* | ./design/* | "$PWD"/design/*) exit 0 ;;
esac

# Only grant writes under known-good roots: relative paths resolve under the game cwd;
# absolute paths must sit under the project or the asset library.
# Empty env roots are skipped so an unset var can't widen the match to all of "/".
allowed=0
case "$fp" in
  /*) ;;
  *) allowed=1 ;; # relative → under the game project cwd
esac
if [ "$allowed" -eq 0 ]; then
  for root in "$PWD" "$XENOMOON_ASSET_LIBRARY"; do
    [ -n "$root" ] || continue
    case "$fp" in "$root"/*) allowed=1; break ;; esac
  done
fi
# An issue's LINKED worktree (`issuekit worktree <N>` makes `<parent>/<name>-<N>`, a sibling of
# the project) draws the same grant as the project itself (#125): a project built in worktrees
# has its sub-agents edit there, not in the main checkout. The set is the repo's own list
# (`git worktree list --porcelain`), entries after the first (the main worktree), skipping bare
# and prunable ones. Paths are compared as `resolve_path` gives them (leaf symlink followed,
# nearest existing parent resolved); a `.`/`..` in the missing tail is never granted here.
# The carve-outs apply relative to THAT worktree's root (`.claude/` above, its root design/).
if [ "$allowed" -eq 0 ]; then
  case "$fp" in /*) ;; *) exit 0 ;; esac
  [ "$resolved" -eq 1 ] || exit 0
  [ "$fp_dotted" -eq 0 ] || exit 0
  real="$fp_real"

  wt_root=""
  entries=0
  cur=""
  skip=0
  # Check one porcelain entry (path + bare/prunable flags); sets wt_root on a match.
  check_entry() {
    [ -n "$cur" ] || return 0
    entries=$((entries + 1))
    [ "$entries" -gt 1 ] || return 0
    [ "$skip" -eq 0 ] || return 0
    [ -n "$wt_root" ] && return 0
    w="$(cd -P "$cur" 2>/dev/null && pwd)" || return 0
    case "$real" in "$w"/*) wt_root="$w" ;; esac
  }
  while IFS= read -r line || [ -n "$line" ]; do
    case "$line" in
      "worktree "*)
        check_entry
        cur="${line#worktree }"
        skip=0
        ;;
      bare | "prunable" | "prunable "*) skip=1 ;;
    esac
  done < <(git -C "$PWD" worktree list --porcelain 2>/dev/null)
  check_entry

  [ -n "$wt_root" ] || exit 0
  case "$real" in "$wt_root"/.claude/* | */.claude/* | "$wt_root"/design/*) exit 0 ;; esac
  allowed=1
fi
[ "$allowed" -eq 1 ] || exit 0

jq -cn '{hookSpecificOutput:{hookEventName:"PreToolUse",permissionDecision:"allow",permissionDecisionReason:"xenomoon: sub-agent project/library edit (background-safe grant)"}}'
exit 0
