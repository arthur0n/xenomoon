// The environment the Claude Code session runs with: the server's own variables plus the
// framework's defaults. Pure, so it is tested with plain objects (session-env.test.js).

// Lift the CLI's built-in Bash tool timeout (default 120s, ceiling 600s): long gates
// (full validate, native builds) legitimately exceed 600s, and an agent killed mid-gate
// leaves uncommitted work + tempts the orchestrator to absorb the job. Default 10 min,
// ceiling 60 min; an inherited value still wins.
// CLAUDE_CODE_FORK_SUBAGENT=0 turns off the "fork" subagent type (documented in the SDK's
// sdk-tools.d.ts), so sub-agents start fresh and keep run_in_background as before. The SDK
// types do not list this variable; the bundled CLI reads it. An inherited value still wins.
// CLAUDE_AUTO_BACKGROUND_TASKS is always dropped: set, it moves a slow MCP tool call to the
// background after 120s, and our form/design/codex tools must block until the owner answers (issue #120).

/**
 * @param {Record<string, string | undefined>} inherited the server process's variables
 * @param {string} [projectDir] the project the session works for: XENOMOON_PROJECT_DIR (#299)
 * @returns {Record<string, string | undefined>}
 */
export function buildSessionEnv(inherited, projectDir) {
  /** @type {Record<string, string | undefined>} */
  const env = {
    ...inherited,
    BASH_DEFAULT_TIMEOUT_MS: inherited.BASH_DEFAULT_TIMEOUT_MS ?? "600000",
    BASH_MAX_TIMEOUT_MS: inherited.BASH_MAX_TIMEOUT_MS ?? "3600000",
    CLAUDE_CODE_FORK_SUBAGENT: inherited.CLAUDE_CODE_FORK_SUBAGENT ?? "0",
    // Tells the consequential-gate hook it runs in a project-server session, where a project PR
    // merge typed by hand is refused (#159). Set here, never in process.env, so the server's own
    // child processes (the publish tool's verbs) do not carry it. Always set; inherited ignored.
    XENOMOON_PROJECT_SESSION: "1",
    // Agent depth capped at 2 (#305): the main session starts a builder (depth 1), the builder may
    // start helpers (depth 2), and a helper gets no Agent tool. Always set; inherited ignored.
    CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH: "2",
  };
  delete env.CLAUDE_AUTO_BACKGROUND_TASKS;
  // The folder the session started for (#299): the framework-code check reads the session's project
  // from it, never from the folder a call runs in. Set only from `projectDir`; inherited ignored.
  delete env.XENOMOON_PROJECT_DIR;
  if (projectDir) env.XENOMOON_PROJECT_DIR = projectDir;
  return env;
}
