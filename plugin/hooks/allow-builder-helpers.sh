#!/usr/bin/env bash
# PreToolUse(Agent|Task) grant (#305) — let a builder (a developer sub-agent) start a developer
# helper for the slices the Design marks `together`, with no card, also in the background.
# A backgrounded sub-agent has no approver: without this grant its Agent call is auto-denied.
#
# Scope (deliberately narrow):
#   * Sub-agents ONLY — gated on `agent_id` (absent on the main thread). The main session keeps
#     its own path through canUseTool (session-permissions.js), untouched.
#   * The caller is a developer (`agent_type` developer or xenomoon:developer) AND the target is a
#     developer (`tool_input.subagent_type`, same two names). Any other caller or target falls
#     through silently, so canUseTool decides (card, or auto-deny in the background).
#   * A helper starts nobody: the session caps agent depth at 2 (CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH,
#     session-env.js), so a helper has no Agent tool and never reaches this hook.
#   * The owner's pause: an allow here skips canUseTool's pause gate, so the hook refuses itself
#     while <project>/.xenomoon/pause.json exists in any form, also when it cannot be read (pause
#     fails closed). The project is $XENOMOON_PROJECT_DIR (session-env.js); not set → no decision.
#
# Reads the PreToolUse payload on stdin; emits a decision (exit 0) only for a developer starting a
# developer, otherwise exits silently.
#
# The payload is parsed once (#305 fix round 1): it must be exactly one JSON object, else no
# decision. `agent_id` is a non-empty string; `agent_type` and `tool_input.subagent_type` are each
# one of the two developer names. A parse failure or any other field shape gives no decision.
verdict="$(jq -ner '
  [inputs] | if length == 1 and (.[0] | type) == "object" then .[0] else error("not one object") end
  | . as $p | ["developer", "xenomoon:developer"] as $dev
  | if ($p.agent_id | type) == "string" and $p.agent_id != ""
      and ($dev | any(.[]; . == $p.agent_type))
      and ($p.tool_input | type) == "object"
      and ($dev | any(.[]; . == $p.tool_input.subagent_type))
    then "grant" else "none" end' 2>/dev/null)" || exit 0
[ "$verdict" = "grant" ] || exit 0

# The project is the session's own XENOMOON_PROJECT_DIR (set per session by session-env.js and read
# the same way by consequential-gate.mjs, #299), never the folder the hook runs in, which may lie
# below the project root. Not set, not absolute or not a folder → no decision.
project="${XENOMOON_PROJECT_DIR:-}"
case "$project" in /*) ;; *) exit 0 ;; esac
[ -d "$project" ] || exit 0
# A pause file in any form refuses: a symlink too, dangling or not (`-e` alone follows the link).
pause="$project/.xenomoon/pause.json"
if [ -e "$pause" ] || [ -L "$pause" ]; then
  jq -cn '{hookSpecificOutput:{hookEventName:"PreToolUse",permissionDecision:"deny",permissionDecisionReason:"The owner paused the work: a new agent is refused. Report back."}}'
  exit 0
fi

jq -cn '{hookSpecificOutput:{hookEventName:"PreToolUse",permissionDecision:"allow",permissionDecisionReason:"xenomoon: a builder starts a developer helper (background-safe grant)"}}'
exit 0
