// The Nous Portal login state of a Hermes profile: `hermes auth status nous`, read into
// logged in / logged out / unknown (or "not nous" when the profile uses another provider),
// always with the one login command (hermesLoginCommand). The hub shows that command; it
// never runs a login. Used by Sign in, the Hermes check and the run-failure path.
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { hermesEnv, hermesHome, hermesLoginCommand } from "./hermes-profile.js";

/** @typedef {"logged in" | "logged out" | "unknown" | "not nous"} LoginStateName */
/** @typedef {{ state: LoginStateName, message: string, command: string }} LoginState */
/** @typedef {{ stdout: string, stderr: string, code: number | null }} ProbeResult */
/**
 * @typedef {object} LoginDeps
 * @property {(cmd: string, args: string[], opts: { env: NodeJS.ProcessEnv, timeoutMs: number }) => Promise<ProbeResult>} [run] - the probe runner
 * @property {(ms: number) => Promise<void>} [wait] - the clock for the answer deadline
 * @property {NodeJS.ProcessEnv} [env] - where HERMES_INFERENCE_PROVIDER is read
 * @property {(file: string) => string | null} [readConfig] - the profile's config.yaml text, or null
 */

/** The hub answers after 20 s; Hermes may refresh a token for up to 15 s (auth.py:5475-5478). */
export const LOGIN_ANSWER_MS = 20_000;
/** The probe itself is left running until 120 s, so a slow refresh is never cut mid-write. */
export const LOGIN_PROBE_KILL_MS = 120_000;

/** Hermes's texts for a login that is gone and needs a new `hermes portal login`
 * (hermes-agent hermes_cli/auth.py:5183, 5203, 5216, 5609, 5085; "Invalid refresh token" is
 * the Portal server's own refresh error text, passed through at auth.py:5071). */
const LOST_LOGIN_TEXTS = [
  "no access token found",
  "not logged into nous portal",
  "invalid refresh token",
  "no refresh token is available",
  "revoked this session",
];

/** True when `text` carries one of Hermes's lost-login messages (case ignored).
 * @param {string} text @returns {boolean} */
export function isLostLogin(text) {
  const t = String(text ?? "").toLowerCase();
  return LOST_LOGIN_TEXTS.some((s) => t.includes(s));
}

/** True for a gateway on this machine (localhost, 127.0.0.1, ::1); a bad URL is not local.
 * @param {string | null | undefined} url @returns {boolean} */
export function isLocalGateway(url) {
  try {
    const host = new URL(String(url)).hostname;
    return host === "localhost" || host === "127.0.0.1" || host === "[::1]";
  } catch {
    return false;
  }
}

/** A YAML scalar without its quotes or a trailing ` # comment` (a `#` inside quotes stays).
 * @param {string} raw @returns {string} */
function plainScalar(raw) {
  const quoted = /^(["'])(.*?)\1/.exec(raw);
  if (quoted) return quoted[2] ?? "";
  return raw.replace(/(^|\s)#.*$/, "").trim();
}

/** Scalar value of `  child:` under top-level `parent:` in YAML lines (no quotes, no
 * trailing comment), or "(unset)".
 * @param {string[]} lines @param {string} parent @param {string} child @returns {string} */
export function scalarUnder(lines, parent, child) {
  const p = lines.findIndex((l) => l === `${parent}:`);
  if (p === -1) return "(unset)";
  const prefix = `  ${child}:`;
  for (let i = p + 1; i < lines.length; i++) {
    const line = lines[i] ?? "";
    if (/^[a-zA-Z]/.test(line)) break; // left the parent block
    if (line.startsWith(prefix)) {
      const v = plainScalar(line.slice(prefix.length).trim());
      return v.length ? v : "(empty)";
    }
  }
  return "(unset)";
}

/** @param {string} file @returns {string | null} */
function readConfigFile(file) {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return null;
  }
}

/** Provider names that mean the Nous Portal login is the one in use. */
const NOUS_PROVIDERS = new Set(["", "auto", "nous", "portal"]);

/** Does this profile use the Nous login? Hermes picks config `model.provider` first, then
 * HERMES_INFERENCE_PROVIDER (runtime_provider.py:438-455); only another provider named there
 * skips the probe. @param {string} profile @param {NodeJS.ProcessEnv} [env]
 * @param {(file: string) => string | null} [readConfig] @returns {boolean} */
export function hermesUsesNous(profile, env = process.env, readConfig = readConfigFile) {
  const home = hermesHome(profile) ?? env.HERMES_HOME ?? path.join(homedir(), ".hermes");
  const text = readConfig(path.join(home, "config.yaml")) ?? "";
  const fromConfig = scalarUnder(text.split("\n"), "model", "provider");
  const unset = fromConfig === "(unset)" || fromConfig === "(empty)" || fromConfig === "";
  const chosen = unset ? (env.HERMES_INFERENCE_PROVIDER ?? "") : fromConfig;
  return NOUS_PROVIDERS.has(chosen.trim().toLowerCase());
}

/** The real probe: `execFile` kills it at `timeoutMs` (never earlier).
 * @type {NonNullable<LoginDeps["run"]>} */
function runProbe(cmd, args, { env, timeoutMs }) {
  return new Promise((resolve) => {
    execFile(
      cmd,
      args,
      { env, timeout: timeoutMs, killSignal: "SIGKILL", encoding: "utf8" },
      (err, stdout, stderr) => {
        const code = err ? (typeof err.code === "number" ? err.code : null) : 0;
        resolve({
          stdout: String(stdout ?? ""),
          stderr: `${String(stderr)}\n${err ? err.message : ""}`.trim(),
          code,
        });
      },
    );
  });
}

/** @param {number} ms @returns {Promise<void>} */
const realWait = (ms) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms).unref();
  });

/** Longest message the card, the check and the start log get from Hermes's output. */
const MESSAGE_MAX = 300;

/** Hermes's text made safe to show and log: the first non-empty line, credentials
 * (Bearer, Authorization, token/key/secret/password values, 32+ char runs) replaced by
 * `[redacted]`, cut to 300 characters. Every LoginState message goes through it.
 * @param {string} text @returns {string} */
export function safeMessage(text) {
  const first =
    String(text ?? "")
      .split(/\r?\n/)
      .find((l) => l.trim()) ?? "";
  const clean = first
    .trim()
    .replace(/\bAuthorization\s*:.*/gi, "Authorization: [redacted]")
    .replace(/\bBearer\s+\S+/gi, "Bearer [redacted]")
    .replace(
      /([\w-]*(?:token|key|secret|password)["']?)(\s*[=:]\s*)(?!\[redacted\])\S+/gi,
      "$1$2[redacted]",
    )
    .replace(/[A-Za-z0-9_\-.]{32,}/g, "[redacted]");
  return clean.length > MESSAGE_MAX ? clean.slice(0, MESSAGE_MAX) : clean;
}

/** Read `hermes auth status nous` output into a state (auth_commands.py:487-500: it prints
 * `nous: logged in`, or `nous: logged out` with the reason in brackets, and exits 0).
 * The state is read from the raw text; only the message is made safe (safeMessage).
 * @param {ProbeResult} r @param {string} command @returns {LoginState} */
export function readLoginStatus(r, command) {
  const m = /^nous: logged (in|out)(?: \(([\s\S]*)\))?/m.exec(r.stdout);
  if (m?.[1] === "in") return { state: "logged in", message: "nous: logged in", command };
  if (m) {
    const reason = (m[2] ?? "").trim();
    if (!reason) return { state: "logged out", message: "no Nous login is stored", command };
    const state = isLostLogin(reason) ? "logged out" : "unknown";
    return { state, message: safeMessage(reason), command };
  }
  const said = `${r.stdout}\n${r.stderr}`.trim();
  return {
    state: "unknown",
    message: safeMessage(said) || `hermes auth status nous exited ${r.code ?? "without a code"}`,
    command,
  };
}

/** The Nous login state of `profile`, answered within 20 s.
 * @param {string} profile @param {LoginDeps} [deps] @returns {Promise<LoginState>} */
export async function hermesLoginState(profile, deps = {}) {
  const command = hermesLoginCommand(profile);
  if (!hermesUsesNous(profile, deps.env ?? process.env, deps.readConfig ?? readConfigFile)) {
    return { state: "not nous", message: "Hermes uses another provider", command };
  }
  const run = deps.run ?? runProbe;
  const wait = deps.wait ?? realWait;
  /** @type {Promise<LoginState>} */
  const probe = run("hermes", ["auth", "status", "nous"], {
    env: hermesEnv(profile),
    timeoutMs: LOGIN_PROBE_KILL_MS,
  }).then(
    (r) => readLoginStatus(r, command),
    (e) => ({
      state: "unknown",
      message: safeMessage(e instanceof Error ? e.message : String(e)),
      command,
    }),
  );
  /** @type {Promise<LoginState>} */
  const late = wait(LOGIN_ANSWER_MS).then(() => ({
    state: "unknown",
    message: `hermes auth status nous gave no answer in ${LOGIN_ANSWER_MS / 1000} s`,
    command,
  }));
  return Promise.race([probe, late]);
}
