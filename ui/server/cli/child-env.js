// The environment a Claude Code child gets from the hub's tools (the conductor, #242; the Mac
// check, #260): the parent's, without the variables that would send it past the owner's claude.ai
// sign-in. Its own file so the hub's Mac check and the conductor share it with no import cycle.

/** Variables that would send the session past the owner's claude.ai sign-in (an API key, a
 * token, another provider or endpoint); the child never gets them. */
export const REMOVED_ENV = [
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_AUTH_TOKEN",
  "ANTHROPIC_BASE_URL",
  "ANTHROPIC_BEDROCK_BASE_URL",
  "ANTHROPIC_VERTEX_BASE_URL",
  "ANTHROPIC_VERTEX_PROJECT_ID",
  "ANTHROPIC_FOUNDRY_API_KEY",
  "ANTHROPIC_FOUNDRY_BASE_URL",
  "ANTHROPIC_FOUNDRY_RESOURCE",
  "AWS_BEARER_TOKEN_BEDROCK",
  "CLAUDE_CODE_USE_BEDROCK",
  "CLAUDE_CODE_USE_VERTEX",
  "CLAUDE_CODE_USE_FOUNDRY",
];

/** The child's environment: the parent's, without REMOVED_ENV, plus `extra`.
 * @param {Record<string, string | undefined>} env @param {Record<string, string>} extra
 * @returns {Record<string, string>} */
export function childEnv(env, extra) {
  /** @type {Record<string, string>} */
  const out = {};
  for (const [key, value] of Object.entries(env))
    if (value !== undefined && !REMOVED_ENV.includes(key)) out[key] = value;
  return { ...out, ...extra };
}
