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
#     absent on the main thread; same field rtk-usage-log.sh uses). The orchestrator
#     keeps its interactive approval policy untouched.
#   * `.claude/` stays gated — never granted here; config-dir authoring (skills/agents/
#     CLAUDE.md) remains a foreground, human-approved act (it falls through to the normal
#     layer → prompts foreground, auto-denies in background, as documented).
#   * The project-root `design/` dir stays gated — PRDs belong to the product-owner, which is
#     foreground-only by charter, so its writes take interactive approval. Only the ROOT
#     design/ dir is carved out: a product folder like src/design/ stays granted.
#   * Writes only under the game project (cwd) or the shared asset library
#     ($XENOMOON_ASSET_LIBRARY). Anything else falls through to the normal layer rather
#     than being broadened. Every grant is judged on the resolved (real) path, never on the
#     path as typed; a path with a go-up step, or one that cannot be resolved, gets no allow (#266).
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

# Lower-case a path: the closed places are compared without regard to letter case, because a
# case-insensitive file system (the macOS default) reaches the same folder under any case.
lc() { printf '%s' "$1" | tr '[:upper:]' '[:lower:]'; }

# Every grant and deny below is judged on the path `resolve_path` gives (the real path), never
# on the path as typed: the typed path can only take an allow away, never give one.
case "$fp" in
  /*) fp_abs="$fp" ;;
  *) fp_abs="$PWD/$fp" ;;
esac
resolved=1
resolve_path "$fp_abs" || resolved=0
fp_real="$real"
fp_lc="$(lc "$fp_real")"

# The framework library is written only by a promotion (#87): a sub-agent's write there is
# denied, before any grant, in any letter case. A path that cannot be resolved gets no grant at all.
if [ -n "$XENOMOON_LIBRARY" ]; then
  [ "$resolved" -eq 1 ] || exit 0
  lib="$XENOMOON_LIBRARY"
  resolve_path "$lib" && lib="$real"
  lib_lc="$(lc "$lib")"
  case "$fp_lc" in
    "$lib_lc" | "$lib_lc"/*)
      jq -cn '{hookSpecificOutput:{hookEventName:"PreToolUse",permissionDecision:"deny",permissionDecisionReason:"only a promotion writes the framework library"}}'
      exit 0
      ;;
  esac
fi

# No allow for a path that cannot be resolved, or that has a go-up step anywhere as typed.
[ "$resolved" -eq 1 ] || exit 0
case "/$fp/" in */../*) exit 0 ;; esac

# The project root, resolved the same way. The write-grants file itself is closed: no grants
# line and no root grant opens it: by name, and by its resolved identity, so a write-grants file
# that is a link closes the file it points to as well.
resolve_path "$PWD" || exit 0
proj="$real"
proj_lc="$(lc "$proj")"
case "$fp_lc" in "$proj_lc/.xenomoon/write-grants") exit 0 ;; esac
if resolve_path "$proj/.xenomoon/write-grants"; then
  case "$fp_lc" in "$(lc "$real")") exit 0 ;; esac
fi

# Case-by-case grants — the "allowlist as we go" lever. The human lists path prefixes in
# <project>/.xenomoon/write-grants (one per line, `#` comments; relative to the project
# root or absolute) and a background agent may then Write/Edit under them. An explicit
# line IS the human approval, so it deliberately overrides the `.claude/` and `design/`
# carve-outs below — that is what lets a chosen background worker (e.g. a tool-builder
# authoring a skill) complete its task instead of dying on the async auto-deny. A line is
# joined to the resolved project root and resolved like the target, so it also works when
# the project is reached through a symlink.
grants="$proj/.xenomoon/write-grants"
if [ -f "$grants" ]; then
  while IFS= read -r line || [ -n "$line" ]; do
    case "$line" in "" | \#*) continue ;; esac
    g="${line%/}"
    case "$g" in
      /*) abs="$g" ;;
      *) abs="$proj/$g" ;;
    esac
    resolve_path "$abs" || continue
    case "$fp_real" in
      "$real" | "$real"/*)
        jq -cn '{hookSpecificOutput:{hookEventName:"PreToolUse",permissionDecision:"allow",permissionDecisionReason:"xenomoon: explicit write-grants path (background-safe grant)"}}'
        exit 0
        ;;
    esac
  done <"$grants"
fi

# The owner's order in the chat (#334): a file of the repo's own folder that it opened for THIS
# chat (`session_id`) until the turn ends is granted, also .claude/CLAUDE.md and a root design/
# text file. The open files are listed, as real paths, in <project>/.xenomoon/own-folder-changes.json
# (written only by the server, ui/lib/own-folder-changes.js).
# A file below an opened folder (docs/library) is granted only as a text file, never code: the
# extensions of OWN_TEXT_EXT, the same list as TEXT_EXTENSIONS in ui/lib/own-folder-changes.js
# (a test compares the two).
OWN_TEXT_EXT="md mdx markdown txt"
own_text() {
  local ext
  for ext in $OWN_TEXT_EXT; do
    case "$fp_lc" in *."$ext") return 0 ;; esac
  done
  return 1
}
sid="$(printf '%s' "$payload" | jq -r '.session_id // empty' 2>/dev/null)"
own="$proj/.xenomoon/own-folder-changes.json"
if [ -n "$sid" ] && [ -f "$own" ]; then
  while IFS= read -r f; do
    [ -n "$f" ] || continue
    granted=0
    case "$fp_real" in
      "$f") granted=1 ;;
      "$f"/*) own_text && granted=1 ;;
    esac
    if [ "$granted" -eq 1 ]; then
      jq -cn '{hookSpecificOutput:{hookEventName:"PreToolUse",permissionDecision:"allow",permissionDecisionReason:"xenomoon: a file the owner ordered changed in this chat"}}'
      exit 0
    fi
  done < <(jq -r --arg s "$sid" '.open[]? | select(.session == $s) | .files[]?' "$own" 2>/dev/null)
fi

# Never grant config-dir edits — keep `.claude/` foreground/human-approved.
# The project-ROOT design/ dir is likewise carved out: it belongs to the product-owner, which
# runs FOREGROUND-ONLY by charter, so its writes get interactive approval — background
# workers must not silently write design docs (handcrafted access, not a blanket grant).
# Anchored to the root on purpose: a product folder like src/design/ stays granted.
case "$fp_lc" in
  */.claude/* | "$proj_lc"/design/*) exit 0 ;;
esac

# Only grant writes under known-good roots, each resolved the same way: the project or the
# asset library. Empty env roots are skipped so an unset var can't widen the match to all of "/".
# The real path must sit under the resolved root; the typed path must name that root too (as
# set or resolved), so a link typed in a linked worktree that lands in the main checkout gets
# no allow (#125): the typed path only takes an allow away.
allowed=0
for root in "$PWD" "$XENOMOON_ASSET_LIBRARY"; do
  [ -n "$root" ] || continue
  resolve_path "$root" || continue
  case "$fp_real" in "$real"/*) ;; *) continue ;; esac
  case "$fp_abs" in "$root"/* | "$real"/*) allowed=1; break ;; esac
done
# An issue's LINKED worktree (`issuekit worktree <N>` makes `<parent>/<name>-<N>`, a sibling of
# the project) draws the same grant as the project itself (#125): a project built in worktrees
# has its sub-agents edit there, not in the main checkout. The set is the repo's own list
# (`git worktree list --porcelain`), entries after the first (the main worktree), skipping bare
# and prunable ones. Paths are compared as `resolve_path` gives them (leaf symlink followed,
# nearest existing parent resolved); a go-up step was already refused above.
# The carve-outs apply relative to THAT worktree's root (`.claude/` above, its root design/).
if [ "$allowed" -eq 0 ]; then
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
  case "$fp_lc" in "$(lc "$wt_root")"/design/*) exit 0 ;; esac
  allowed=1
fi
[ "$allowed" -eq 1 ] || exit 0

jq -cn '{hookSpecificOutput:{hookEventName:"PreToolUse",permissionDecision:"allow",permissionDecisionReason:"xenomoon: sub-agent project/library edit (background-safe grant)"}}'
exit 0
