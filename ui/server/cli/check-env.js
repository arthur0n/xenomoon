// The environment the checks (validate, test, test:onboarding) run with: inside a hub project
// session the session's own XENOMOON_* variables are dropped, so a check gives the same result
// as in a plain terminal (#185). Every XENOMOON_ name under ui/ is on one of the two lists
// (check-env.test.js holds it).

/** Set by the project server or its session (config.js, session-env.js (also XENOMOON_PROJECT_DIR, #299), start-profile.js,
 * the hub's lifecycle.js, gh-token): dropped when the session marker is present. */
export const SESSION_VARS = Object.freeze([
  "XENOMOON_PROJECT_SESSION",
  "XENOMOON_DOMAIN",
  "XENOMOON_PLUGIN",
  "XENOMOON_LOG_DIR",
  "XENOMOON_LIBRARY",
  "XENOMOON_DOMAIN_LIBRARY",
  "XENOMOON_ASSET_LIBRARY",
  "XENOMOON_MANIFEST",
  "XENOMOON_SUPERVISED",
  "XENOMOON_GH_IDENTITY",
  "XENOMOON_PROJECT_DIR",
]);

/** Set by the caller (its shell, a CI secret, a test, a child build) and never by a session:
 * they stay. XENOMOON_RELEASE is a file name in .git, not a variable. */
export const NOT_SESSION = Object.freeze([
  "XENOMOON_DENYLIST",
  "XENOMOON_DENYLIST_TERMS",
  "XENOMOON_REGISTRY",
  "XENOMOON_INSTALL",
  "XENOMOON_HUB_PORT",
  "XENOMOON_HUB_NOTIFY",
  "XENOMOON_HUB_MAC_CHECK",
  "XENOMOON_TOKEN_HISTORY_DIR",
  "XENOMOON_BUILD_ID",
  "XENOMOON_RELEASE",
  "XENOMOON_CONDUCTOR_DIRS",
  // #337: set by full-gate for the gate it runs; a full gate inside it (also through a session's
  // check) must still see it, so it runs directly and takes no second place in the queue.
  "XENOMOON_FULL_GATE",
  "XENOMOON_FULL_GATE_WORDS",
  "XENOMOON_FULL_GATE_OWNER",
]);

/** A copy of `env` for the checks: without the session variables when the session marker is
 * set, and with XENOMOON_DOMAIN defaulting to webapp.
 * @param {NodeJS.ProcessEnv} env @returns {NodeJS.ProcessEnv} */
export function checkEnv(env) {
  const out = { ...env };
  if (out.XENOMOON_PROJECT_SESSION) for (const name of SESSION_VARS) delete out[name];
  out.XENOMOON_DOMAIN ??= "webapp";
  return out;
}
