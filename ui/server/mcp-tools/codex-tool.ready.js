// Whether Codex can run now (moved out of codex-tool.js, #272): the setting, the vendored
// companion and a cached pre-spend probe. The review switch point (reviewer.js), the codex tool and
// the review-comments verdicts read it.
import { existsSync } from "node:fs";
import { getCodexConfig, CODEX_COMPANION } from "../core/config.js";
import { checkCodex } from "../integrations/codex/codex-check.js";

// Pre-spend readiness memo: checkCodex shells two `codex` subcommands (~1-2s) — nothing against
// a multi-minute paid run, everything against a per-call tax.
const READINESS_TTL_MS = 10 * 60_000;

/** Pre-spend readiness memo — see unavailable(). @type {{ at: number, blocked: string | null } | null} */
let readiness = null;

/** Forget the memo, so the next call probes again (a run came back unclean). */
export function resetReadiness() {
  readiness = null;
}

/** Why this call cannot run, or null when it can. Codex being off/unvendored/unauthed is a SETUP
 * answer, not a review — it comes back as text so the Hive reports it instead of retrying.
 * The auth/model probe is cached (READINESS_TTL_MS) and cleared whenever a run comes back
 * unclean, so the NEXT call re-probes and reports the real cause. It is skipped entirely when
 * CODEX_COMPANION is env-overridden: that override IS the operator saying which companion to run
 * (and it is the seam the test suite uses — probing the real CLI there would be flaky).
 * @returns {string | null} */
export function unavailable() {
  if (!getCodexConfig().enabled)
    return "Codex is off (turn it on in Settings → Agents, or `npm run codex:setup`).";
  if (!existsSync(CODEX_COMPANION))
    return (
      `Codex is enabled but the plugin is not vendored — ${CODEX_COMPANION} does not exist. ` +
      "Run `npm run codex:setup` to clone it, then `codex login`."
    );
  if (process.env.CODEX_COMPANION) return null;
  const now = Date.now();
  if (!readiness || now - readiness.at >= READINESS_TTL_MS) {
    const c = checkCodex(5000, { persist: false });
    const blocked =
      !c.cli || !c.authOk || !c.vendored
        ? `${c.error ?? "Codex is not ready."} (pre-spend check — nothing was run; \`npm run codex:check\` for detail.)`
        : c.caveat
          ? `Codex would reject this run: ${c.caveat} (pre-spend check — nothing was run.)`
          : null;
    readiness = { at: now, blocked };
  }
  return readiness.blocked;
}
