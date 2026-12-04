// One reader for an installed command line's version: runs `<command> --version` and parses
// the version number out of its banner (codex, kimi and hermes each print a different one).
// Config-free on purpose: `npm run check:deps` imports it with no domain bound.
import { spawnSync } from "node:child_process";
import { homedir } from "node:os";
import path from "node:path";

/** Where the Hermes installer clones hermes-agent (a git checkout with an `origin`). */
export const HERMES_CLONE = path.join(homedir(), ".hermes", "hermes-agent");

/** The version number in a `--version` banner, e.g. `codex-cli 0.157.0` → `0.157.0`,
 * `kimi, version 1.49.0` → `1.49.0`, `Hermes Agent v0.17.0 (2026.6.19) · …` → `0.17.0`. A
 * banner with no version number comes back trimmed as is; empty text gives undefined.
 * @param {string} text @returns {string | undefined} */
export function parseVersion(text) {
  const out = text.trim();
  const m = out.match(/(?:^|[\s,v])(\d+\.\d+(?:\.\d+)*(?:-[0-9A-Za-z.]+)?)/);
  return m ? m[1] : out || undefined;
}

/** Run `<command> --version`. `status` is null when the binary is not found (ENOENT) or the
 * spawn timed out; `text` is the raw banner (stdout, or stderr when stdout is empty) and
 * `version` is parsed from it.
 * @param {string} command @param {number} timeoutMs
 * @returns {{ status: number | null, version: string | undefined, text?: string }} */
export function readToolVersion(command, timeoutMs) {
  const r = spawnSync(command, ["--version"], { encoding: "utf8", timeout: timeoutMs });
  const text = r.stdout || r.stderr || "";
  return { status: r.status, version: parseVersion(text), text };
}

/** `{ semver, date }` from a `hermes --version` banner, e.g. `Hermes Agent v0.17.0 (2026.6.19) · …`
 * → `{ semver: "0.17.0", date: "2026.6.19" }`; a part the banner does not carry is undefined.
 * @param {string} text @returns {{ semver: string | undefined, date: string | undefined }} */
export function parseHermesBanner(text) {
  const v = parseVersion(text);
  const semver = v && /^\d+\.\d+/.test(v) ? v : undefined;
  return { semver, date: /\((\d{4}\.\d{1,2}\.\d{1,2})\)/.exec(text)?.[1] };
}

/** The installed Hermes version; both parts undefined when `hermes` is missing or times out.
 * @param {number} [timeoutMs] */
export function installedHermesVersion(timeoutMs = 5000) {
  const r = readToolVersion("hermes", timeoutMs);
  return parseHermesBanner(r.status === 0 ? (r.text ?? "") : "");
}
