// Tool-version lines for `npm run check:deps`: is a newer Hermes or Codex command line out?
// A report only — a missing command, clone, network or a timeout prints `not checked: <why>`.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import {
  HERMES_CLONE,
  installedHermesVersion,
  readToolVersion,
} from "../integrations/tool-version.js";

const TIMEOUT_MS = 15000;

/** -1, 0 or 1: `a` against `b`, numerically per dotted part (`2026.9.7` < `2026.9.24`). With
 * equal parts, a pre-release (`-alpha.1`) is older than the release (`0.174.0-alpha.1` < `0.174.0`).
 * @param {string} a @param {string} b @returns {number} */
export function compareVersions(a, b) {
  const [ca = "", preA] = a.split("-", 2);
  const [cb = "", preB] = b.split("-", 2);
  const pa = ca.split(".").map((n) => parseInt(n, 10) || 0);
  const pb = cb.split(".").map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return Math.sign(d);
  }
  if (preA === undefined || preB === undefined) return (preA ? -1 : 0) + (preB ? 1 : 0);
  return 0;
}

/** The highest `vYYYY.M.D` tag in `git ls-remote --tags --refs` output, without the `v`.
 * @param {string} lsRemote @returns {string | undefined} */
export function newestDateTag(lsRemote) {
  const tags = [...lsRemote.matchAll(/refs\/tags\/v(\d{4}\.\d{1,2}\.\d{1,2})$/gm)].map((m) => m[1]);
  return /** @type {string[]} */ (tags).sort(compareVersions).at(-1);
}

/** Numeric dotted parts, optionally a `-pre` and a `+meta` suffix. */
const VERSION = /^\d+(\.\d+)*(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/;

/** One report line; `not checked` when either version does not parse.
 * @param {string} name @param {string} installed @param {string} newest */
export function toolLine(name, installed, newest) {
  const bad = [installed, newest].find((v) => !VERSION.test(v));
  if (bad !== undefined) return notChecked(name, `version "${bad}" is not numeric dotted parts`);
  const verdict = compareVersions(newest, installed) > 0 ? "newer available" : "up to date";
  return `  ${name.padEnd(7)} installed ${installed} · newest ${newest} · ${verdict}`;
}

/** @param {string} name @param {string} reason */
const notChecked = (name, reason) => `  ${name.padEnd(7)} not checked: ${reason}`;

/** @typedef {(cmd: string, args: string[]) => { out?: string, error?: string }} Run */

/** Run a command with a timeout; `error` says why there is no usable output. @type {Run} */
function run(cmd, args) {
  const r = spawnSync(cmd, args, {
    encoding: "utf8",
    timeout: TIMEOUT_MS,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  });
  const code = /** @type {NodeJS.ErrnoException | undefined} */ (r.error)?.code;
  if (code === "ENOENT") return { error: `${cmd} not found` };
  if (code === "ETIMEDOUT") return { error: `${cmd} timed out after ${TIMEOUT_MS / 1000}s` };
  if (r.status !== 0) return { error: `${cmd} ${args[0]} exited ${r.status}` };
  return { out: r.stdout };
}

/** @param {Run} [exec] @param {() => { date?: string }} [installed] @param {string} [clone] */
export function hermesLine(exec = run, installed = installedHermesVersion, clone = HERMES_CLONE) {
  const date = installed().date;
  if (!date) return notChecked("hermes", "hermes not found, timed out, or its banner has no date");
  if (!existsSync(clone)) return notChecked("hermes", `no clone at ${clone}`);
  const r = exec("git", ["-C", clone, "ls-remote", "--tags", "--refs", "origin"]);
  if (r.error) return notChecked("hermes", r.error);
  const newest = newestDateTag(r.out ?? "");
  return newest
    ? toolLine("hermes", date, newest)
    : notChecked("hermes", "origin has no date tags");
}

/** @param {Run} [exec] @param {() => { version?: string, status: number | null }} [installed] */
export function codexLine(exec = run, installed = () => readToolVersion("codex", TIMEOUT_MS)) {
  const v = installed();
  if (v.status !== 0 || !v.version) return notChecked("codex", "codex not found or timed out");
  const r = exec("npm", ["view", "@openai/codex", "version"]);
  if (r.error) return notChecked("codex", r.error);
  const newest = r.out?.trim();
  return newest ? toolLine("codex", v.version, newest) : notChecked("codex", "npm gave no version");
}

/** Print both lines. */
export function printToolVersions() {
  console.log("tools: installed command lines against their newest release.");
  console.log(hermesLine());
  console.log(codexLine());
}
