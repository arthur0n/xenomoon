#!/usr/bin/env bash
# PreToolUse(Agent|Task) note (#202): a brief over the limit gets one line back to the agent that
# wrote it. Context only, never a decision: the dispatch goes on as if this hook were not there.
# 450 words: the median brief of each audited project (107 to 405) passes, the longest quarter warns.
# No prompt, a payload that does not parse or no jq → silent. `wc` counts, in linear time.
n="$(jq -r '.tool_input.prompt | strings' 2>/dev/null | wc -w | tr -d ' ')"
[ "$n" -gt 450 ] || exit 0
printf '{"hookSpecificOutput":{"hookEventName":"PreToolUse","additionalContext":"The brief is %s words; the agent already has: rtk, its return format, its method skill. Next time cut what restates them."}}' "$n"
exit 0
