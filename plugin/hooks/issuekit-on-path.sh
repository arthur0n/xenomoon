#!/usr/bin/env bash
# SessionStart (#202): every agent of the session, sub-agents too, runs `issuekit <verb>` by name.
# The CLI puts a plugin's bin/ AFTER the user's own PATH, so an older global issuekit would win.
# It sources CLAUDE_ENV_FILE before every Bash command, after the user's shell profile: there this
# plugin's bin/ goes first. No CLAUDE_ENV_FILE → nothing to do.
if [ -n "${CLAUDE_ENV_FILE:-}" ] && [ -n "${CLAUDE_PLUGIN_ROOT:-}" ]; then
  printf 'export PATH=%q:"$PATH"\n' "$CLAUDE_PLUGIN_ROOT/bin" >>"$CLAUDE_ENV_FILE"
fi
exit 0
