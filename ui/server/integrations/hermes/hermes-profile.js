// The hub's ONE Hermes profile — ONE source of truth for where its brain lives and how to
// reach it. Every project and every domain of the hub uses the same profile and the same
// gateway: what Hermes learns about researching belongs to the hub, not to one project.
// The profile is a NATIVE Hermes profile (`~/.hermes/profiles/<name>` — the layout
// `hermes profile create` scaffolds and the Hermes source recognizes), selected PER SPAWN
// via the `HERMES_HOME` env var (highest precedence in Hermes' resolution; deliberately never
// persisted — it's on Hermes' own env-writer denylist). We NEVER run `hermes profile use`
// (sticky — it would flip the godot side's default profile too).
//
// Profile "default" = the legacy shared `~/.hermes`: no env override — that home stays the
// exclusive property of the godot/upstream side; only an explicit `--profile=default` picks it.
import path from "node:path";
import { homedir } from "node:os";
import { existsSync } from "node:fs";
import { spawnSync } from "node:child_process";

/** The hub's one Hermes profile and the one port its gateway listens on. Neither is derived
 * from the domain or the install: every project of the hub shares them. */
export const HUB_HERMES = Object.freeze({ profile: "webapp", port: 8643 });

/** The hub gateway's URL, `http://localhost:8643`. */
export const HUB_HERMES_URL = `http://localhost:${HUB_HERMES.port}`;

/** The port in a `http://host:PORT` url, or null. @param {string | null | undefined} url
 * @returns {number | null} */
export function portFromUrl(url) {
  const n = url ? Number(/:(\d+)\s*$/.exec(url)?.[1]) : NaN;
  return Number.isFinite(n) ? n : null;
}

/** Absolute home dir for a profile, or null for the legacy default (`~/.hermes`, no
 * override). @param {string} profile @returns {string | null} */
export function hermesHome(profile) {
  if (!profile || profile === "default") return null;
  return path.join(homedir(), ".hermes", "profiles", profile);
}

/** Spawn env for a hermes CLI/gateway invocation under this profile. The default profile
 * returns process.env untouched. @param {string} profile @returns {NodeJS.ProcessEnv} */
export function hermesEnv(profile) {
  const home = hermesHome(profile);
  return home ? { ...process.env, HERMES_HOME: home } : process.env;
}

/** The `HERMES_HOME=…` prefix for a manual terminal command under this profile ("" for
 * the default profile). @param {string} profile @returns {string} */
export function hermesEnvPrefix(profile) {
  const home = hermesHome(profile);
  return home ? `HERMES_HOME="${home}" ` : "";
}

/** The one terminal command that logs this profile into Nous Portal — every login hint and
 * the Sign in answer show it; the hub never runs it. @param {string} profile @returns {string} */
export function hermesLoginCommand(profile) {
  return `${hermesEnvPrefix(profile)}hermes portal login`;
}

/** Make sure the profile exists (scaffolded by the hermes CLI itself). No-op for the
 * default profile or when the dir is already there. Never `profile use` — selection is
 * per-spawn env only. @param {string} profile @returns {{ ok: boolean, error?: string }} */
export function ensureProfile(profile) {
  const home = hermesHome(profile);
  if (!home || existsSync(home)) return { ok: true };
  const r = spawnSync("hermes", ["profile", "create", profile], { encoding: "utf8" });
  if (r.status === 0 || existsSync(home)) return { ok: true };
  return {
    ok: false,
    error: `hermes profile create ${profile} failed: ${(r.stderr || r.stdout || "").trim() || `exit ${r.status}`}`,
  };
}
