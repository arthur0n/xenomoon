// Optionally launch the Hermes gateway alongside the UI server, so `npm start` is the
// one command. Strictly opt-in and non-fatal — Hermes is optional by design:
//   • only when Hermes is ENABLED in config (off → do nothing);
//   • skipped if a gateway is ALREADY reachable (your own `hermes gateway` terminal, or
//     a prior start, keeps winning — we never start a second one / fight for the port);
//   • the gateway is Hermes' OWN external process; we run it as a managed child and kill
//     it on our exit (a step of core/shutdown.js) so `npm start`/Ctrl+C doesn't leave an orphan;
//   • a missing `hermes` binary or a launch error only WARNS — the UI starts regardless.
import { spawn } from "node:child_process";
import { openSync, closeSync } from "node:fs";
import path from "node:path";
import { getHermesConfig, LOG_DIR } from "../../core/config.js";
import {
  checkHermes,
  checkNousRescuePatch,
  loginProblem,
  NOUS_RESCUE_CAVEAT,
} from "./hermes-check.js";
import { hermesLoginState } from "./hermes-login.js";
import { hermesEnv } from "./hermes-profile.js";
import { registerShutdownStep } from "../../core/shutdown.js";

/** Kill a child gateway once, ignoring if it's already gone.
 * @param {import("node:child_process").ChildProcess} child */
function stopGateway(child) {
  if (!child.killed) child.kill("SIGTERM");
}

/** Stop the gateway and resolve once it has exited (at once when it already has).
 * @param {import("node:child_process").ChildProcess} child @returns {Promise<void>} */
export function stopGatewayAndWait(child) {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  const exited = new Promise((resolve) =>
    child.once("exit", () => {
      resolve(undefined);
    }),
  );
  stopGateway(child);
  return /** @type {Promise<void>} */ (exited);
}

/** Don't orphan the spawned gateway: its stop is a step of the server's shutdown path (which
 * owns SIGINT/SIGTERM and the exit), and a synchronous `exit` listener still kills it when the
 * process exits some other way (a direct `process.exit`).
 * @param {import("node:child_process").ChildProcess} child
 * @param {{ proc?: { once(event: "exit", fn: () => void): unknown },
 *   register?: (name: string, step: () => Promise<void>) => unknown }} [deps] */
export function killOnExit(child, deps = {}) {
  const proc = deps.proc ?? process;
  const register = deps.register ?? registerShutdownStep;
  proc.once("exit", () => {
    stopGateway(child);
  });
  register("hermes-gateway", () => stopGatewayAndWait(child));
}

/** Print the Nous login problem of a profile (state + login command), nothing when logged in
 * or another provider is used. The same text the Hermes check gives.
 * @param {string} profile
 * @param {{ loginState?: (profile: string) => Promise<import("./hermes-login.js").LoginState>,
 *   warn?: (line: string) => void }} [deps] @returns {Promise<void>} */
export async function warnLoginState(profile, deps = {}) {
  const problem = loginProblem(await (deps.loginState ?? hermesLoginState)(profile));
  if (problem) (deps.warn ?? console.warn)(`Hermes: ✗ ${problem}`);
}

/** Start `hermes gateway` if Hermes is enabled and not already up. Returns the child
 * process (so callers could manage it) or null if nothing was started. Resolves after the
 * launch DECISION — it does not block waiting for the gateway to finish booting; the UI's
 * Test-connection / `npm run hermes:check` confirm readiness.
 * @param {{ cfg?: ReturnType<typeof getHermesConfig>, check?: typeof checkHermes,
 *   warnLogin?: (profile: string) => Promise<void>,
 *   warn?: (line: string) => void }} [deps] - injected for tests
 * @returns {Promise<import("node:child_process").ChildProcess | null>} */
export async function maybeStartHermesGateway(deps = {}) {
  const cfg = deps.cfg ?? getHermesConfig();
  const warn = deps.warn ?? console.warn;
  if (!cfg.enabled) return null;
  // A hermes-agent update silently reverts our vendored auth fix — server start is the
  // first moment after an update, so alert HERE, loudly, before any dispatch can brick.
  if (checkNousRescuePatch().applied === false) warn(`Hermes: ⚠ ${NOUS_RESCUE_CAVEAT}`);
  // Already running (hand-run terminal, or a previous start)? Leave it alone.
  const probe = await (deps.check ?? checkHermes)(cfg, 2500);
  if (probe.reachable) {
    console.log(`Hermes: gateway already running at ${cfg.apiUrl} — not starting another.`);
    if (probe.loginState) warn(`Hermes: ✗ ${probe.error}`);
    return null;
  }
  // The gateway is not up, so the check could not read the login: read it on its own.
  void (deps.warnLogin ?? warnLoginState)(cfg.profile);
  const logFile = path.join(LOG_DIR, "hermes-gateway.log");
  /** @type {import("node:child_process").ChildProcess} */
  let child;
  try {
    // Pass a real fd — a WriteStream's fd is null until its async 'open', which spawn rejects.
    const fd = openSync(logFile, "a");
    try {
      // hermesEnv selects the per-DOMAIN profile brain (HERMES_HOME); the probe above hit the
      // profile's own port, so an "already running" reuse can only match the SAME profile.
      child = spawn("hermes", ["gateway"], {
        stdio: ["ignore", fd, fd],
        env: hermesEnv(cfg.profile),
      });
    } finally {
      closeSync(fd); // the child kept a dup of the fd; close our copy
    }
  } catch (e) {
    console.warn(
      `Hermes: could not launch \`hermes gateway\` (${e instanceof Error ? e.message : String(e)}). ` +
        `Start it yourself or disable Hermes in ⚙ Settings.`,
    );
    return null;
  }
  child.on("error", (err) => {
    // ENOENT etc. — binary missing / not on PATH. Don't take the UI down with it.
    console.warn(
      `Hermes: \`hermes\` not launchable (${err.message}). Installed + on PATH? UI continues.`,
    );
  });
  child.on("exit", (code) => {
    if (code) console.warn(`Hermes: gateway exited (code ${code}). See ${logFile}.`);
  });
  console.log(
    `Hermes: starting gateway → ${cfg.apiUrl ?? "http://localhost:8642"} (logs: ${logFile})`,
  );
  killOnExit(child);
  return child;
}
