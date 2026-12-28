#!/usr/bin/env bash
# PreToolUse(Bash) guard: block catastrophic, irreversible shell for ALL callers
# (subagents AND the main session). This is the HARD FLOOR — PreToolUse hook denies
# bypass the SDK's whole permission layer (canUseTool, permissionMode, allow rules),
# so it holds even under acceptEdits / bypassPermissions and for cheaper models.
# Git-specific destruction has its own guard (block-destructive-git.sh); this covers
# the rest. Keep the patterns high-signal so ordinary work (builds, tools/validate.sh,
# a long-running build command) is never blocked.
#
# Blocks:  rm -rf/-fr (recursive+force), dd of=…, mkfs…, shred, truncate, `> /dev/…`
# #264: the command is also read the way the shell runs it (commit-parse.sh `destroy_facts`, the
# one shell reader): a forced recursive delete in any option form or behind any program that runs
# its words, and a write onto a device by `tee`, `cp` or `mv`, are refused. The raw patterns stay
# the default; the one way out is a plain text line (`text`: one echo, printf, grep, rg, git commit or
# issuekit, the guarded words only in plain quotes; `plainText` in ui/lib/consequential.destroy.js).
# A redirect onto a harmless
# device (null, zero, stdout, stderr, tty, fd/N) no longer hides one onto a real device. Without jq,
# node reads the payload; without node, the raw patterns alone; with neither, the guard asks. Node
# there but the reader failed or gave no facts: the raw patterns, then the guard asks.
# Reads the PreToolUse payload on stdin; emits a decision (exit 0) only on a match.
payload="$(cat)"
# shellcheck source=./commit-parse.sh
. "$(dirname "$0")/commit-parse.sh" 2>/dev/null || true

decision() { # $1 = deny|ask, $2 = reason (no quote, no backslash)
  printf '%s' "{\"hookSpecificOutput\":{\"hookEventName\":\"PreToolUse\",\"permissionDecision\":\"$1\",\"permissionDecisionReason\":\"$2\"}}"
  exit 0
}
deny() { decision deny "$1"; }

if ! hook_command "$payload"; then
  decision ask "This command could not be read (neither jq nor node runs here), so the destructive-shell guard cannot check it. Confirm only if it deletes nothing and writes onto no device."
fi
cmd="$HOOK_CMD"

# The reader's facts; node missing: the raw patterns alone, as before #264; failed: the ask below.
reader=0
destroy_facts "$cmd" && reader=1
fact() { [[ $reader == 1 ]] && destroy_fact "$1"; }
# A raw pattern counts unless the reader says the line is plain text.
raw() { printf '%s' "$cmd" | grep -Eq "$1" && ! fact text; }

# rm with BOTH recursive and force (any flag bundling/order, or the long options).
# `rm -f` (force, not recursive) and `rm -r` (recursive, not force) alone are allowed.
# The two flags count anywhere on the line, also in another command: a function, an alias, a variable
# or a pipe can bring them together. Only a dash in the middle of a plain path word (letters, digits,
# / . _ - ~ and nothing else, as in /tmp/x-foo) is no flag (#202): it is read as a dot here. Any
# other word (a quote, a $, a brace, an = ...) is in doubt and counts.
plain='[[:alnum:]/._~-]'
line="$(printf '%s' "$cmd" | sed -E -e ':a' -e "s#(^|[[:space:]])([[:alnum:]/._~]$plain*)-($plain*)([[:space:];&|)]|\$)#\\1\\2.\\3\\4#" -e 'ta')" || line="$cmd"
rm_forced='(^|[^[:alnum:]_])rm([[:space:]]+-[[:alnum:]]*[rR][[:alnum:]]*[fF]|[[:space:]]+-[[:alnum:]]*[fF][[:alnum:]]*[rR]|[[:space:]].*-[rR]([[:space:]]).*-[fF]|[[:space:]].*-[fF]([[:space:]]).*-[rR]|[[:space:]].*--recursive.*--force|[[:space:]].*--force.*--recursive)'
if fact del || { printf '%s' "$line" | grep -Eq "$rm_forced" && ! fact text; }; then
  deny "Recursive forced delete (rm -rf) is blocked by Xenomoon Forge safety policy — it irreversibly wipes trees and has destroyed uncommitted work before. The allowed way: rm -r PATH on a folder you made yourself, without -f. If that is refused too, ask the human."
fi

# Other irreversible disk/file destroyers.
if raw '(^|[^[:alnum:]_])(dd[[:space:]]+[^|]*of=|mkfs([.][[:alnum:]]+)?[[:space:]]|shred[[:space:]]|truncate[[:space:]])'; then
  deny "Irreversible disk/file operation (dd of=, mkfs, shred, truncate) is blocked by Xenomoon Forge safety policy. Ask the human if you truly need it."
fi

# Writing onto a device node: a redirect after the harmless ones are taken out (it needs no node,
# and quoted text does not exempt it unless the reader says the line is plain text), or
# `tee`/`cp`/`mv` onto one (the reader).
rest="$(printf '%s' "$cmd" | sed -E -e ':a' -e 's#>[[:space:]]*/dev/(null|zero|stdout|stderr|tty|fd/[0-9]+)([[:space:];&|)<>]|$)#\2#' -e 'ta')"
if fact device || { ! fact text && printf '%s' "$rest" | grep -Eq '>[[:space:]]*/dev/[[:alnum:]]'; }; then
  deny "Writing onto a device node (> /dev/…, or tee, cp or mv onto one) is blocked by Xenomoon Forge safety policy."
fi

if destroy_unread; then
  decision ask "The shell reader failed on this command (node runs, but gave no answer), so the destructive-shell guard cannot fully check it. Confirm only if it deletes nothing and writes onto no device."
fi
exit 0
