// The lines of `npm run doctor` about this machine and the helpers (#343): rtk, Graphify, the
// GitHub login, the paid helpers (Hermes, Codex, Kimi), the approved lessons, the install list and
// the learning scaffolds. Each says what it looked at; what it could not look at is "?" with the
// reason. Every outside read and write is handed in, so a test runs none of them.
import { shq } from "../../lib/shell.js";
import { parseJSON } from "../../lib/json.js";
import { unchecked, writesWhy } from "./doctor-row.js";

/** @typedef {import("./doctor-row.js").Row} Row */
/** @typedef {{ status: number | null, stdout: string, stderr: string, missing?: boolean }} RunResult
 * missing: the command is not on PATH */

/** @param {boolean} has @returns {Row} */
export function rtkRow(has) {
  return {
    ok: has,
    hard: false,
    label: has
      ? "rtk on PATH — sessions auto-route Bash through it (rtk-rewrite hook)"
      : "rtk not installed (optional — sessions run plain; install it for 60-90% output savings)",
  };
}

/** @param {boolean} has @returns {Row} */
export function graphifyRow(has) {
  return {
    ok: has,
    hard: false,
    label: has
      ? "graphify on PATH (optional — codebase knowledge-graph)"
      : "graphify not on PATH (optional — codebase knowledge-graph; install: uv tool install graphifyy)",
  };
}

/** @typedef {{ state?: string, active?: boolean, login?: string, host?: string }} GhAccount */

/** The accounts per host in gh's JSON answer, or null. @param {string} stdout
 * @returns {Record<string, GhAccount[]> | null} */
function hostsOf(stdout) {
  try {
    const data = /** @type {{ hosts?: unknown }} */ (parseJSON(stdout));
    return data.hosts && typeof data.hosts === "object"
      ? /** @type {Record<string, GhAccount[]>} */ (data.hosts)
      : null;
  } catch {
    return null;
  }
}

/** The GitHub line: gh's own answer (`gh auth status --json hosts`, gh 2.82.1) against the
 * project's account (its settings' `github.user`; null when it names none). An older gh has no
 * --json: could not check. @param {RunResult} answer
 * @param {{ user: string | null } | { error: string }} project @returns {Row} */
export function ghRow(answer, project) {
  if (answer.missing)
    return { ok: false, hard: false, label: "gh not installed — the issue pipeline needs it" };
  const hosts = hostsOf(answer.stdout);
  if (!hosts) {
    const first = answer.stderr.trim().split("\n")[0] ?? "";
    const why = /unknown flag|unknown shorthand/i.test(answer.stderr)
      ? "this gh has no `gh auth status --json` (older than 2.82)"
      : `gh gave no answer it can read (${first === "" ? `exit ${answer.status}` : first})`;
    return unchecked("the GitHub login", why);
  }
  const accounts = (hosts["github.com"] ?? []).filter((a) => a.state === "success");
  if ("error" in project)
    return unchecked("the project's GitHub account", `its github settings are broken: ${project.error}`); // prettier-ignore
  if (project.user) {
    const user = project.user;
    return accounts.some((a) => a.login?.toLowerCase() === user.toLowerCase())
      ? { ok: true, hard: false, label: `gh logged in as ${user}, the project's account` }
      : { ok: false, hard: false, label: `gh has no working login for ${user}, the project's account — run \`gh auth login\` as ${user}` }; // prettier-ignore
  }
  const active = accounts.find((a) => a.active) ?? accounts[0];
  return active
    ? { ok: true, hard: false, label: `gh logged in as ${active.login} (the project names no account)` }
    : { ok: false, hard: false, label: "gh has no working login on github.com — run `gh auth login` (the issue pipeline needs it)" }; // prettier-ignore
}

/** @typedef {{ ok?: boolean, error?: string, caveat?: string, verbDrift?: string,
 *   unchecked?: string[], tools?: string[], caps?: { runStatus: boolean, runEventsSse: boolean } }} Verdict */

/** One enabled helper's line from its own check: not ready, could not check, its own warnings,
 * or ready. @param {{ id: string, label: string }} agent @param {Verdict} v
 * @param {string[]} [warnings] the helper's own warnings beyond caveat/verbDrift @returns {Row} */
export function integrationRow(agent, v, warnings = []) {
  const warn = [v.caveat, v.verbDrift, ...warnings].filter(Boolean);
  const tail = warn.length ? ` (⚠ ${warn.join("; ")})` : "";
  if (v.unchecked?.length && !v.error) {
    const row = unchecked(agent.label, v.unchecked.join("; "));
    return { ...row, label: `${row.label}${tail}` };
  }
  if (v.ok !== true)
    return { ok: false, hard: false, label: `${agent.label} enabled but NOT ready — ${v.error ?? v.caveat ?? "check failed"} (npm run ${agent.id}:check)` }; // prettier-ignore
  return {
    ok: warn.length === 0,
    hard: false,
    label: `${agent.label} enabled and ready${tail}${warn.length ? ` (npm run ${agent.id}:check)` : ""}`,
  };
}

/** @typedef {{ id: string, label: string, publicConfig: () => { enabled?: boolean },
 *   check: (body: Record<string, string | undefined>, opts?: { readOnly?: boolean }) => object | Promise<object> }} Agent */

/** A line per ENABLED helper. @param {Agent[]} agents @param {{ readOnly: boolean,
 *   warningsOf?: (id: string, v: Verdict) => string[] }} opts @returns {Promise<Row[]>} */
export async function integrationRows(agents, { readOnly, warningsOf = () => [] }) {
  /** @type {Row[]} */
  const rows = [];
  for (const agent of agents) {
    if (!agent.publicConfig().enabled) continue;
    /** @type {Verdict} */
    let v;
    try {
      v = /** @type {Verdict} */ (await agent.check({}, { readOnly }));
    } catch (e) {
      v = { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
    rows.push(integrationRow(agent, v, v.ok === true ? warningsOf(agent.id, v) : []));
  }
  return rows;
}

/** The approved-lessons line, or null when nothing waits. Its command names the project folder.
 * @param {{ requested: number, appliable: number, dead: number, projectDir: string }} c
 * @returns {string | null} */
export function promotionsLine({ requested, appliable, dead, projectDir }) {
  if (!requested && !appliable && !dead) return null;
  return (
    `  ⇧ promotions: ${requested} awaiting a decision, ${appliable} approved+appliable` +
    (appliable ? ` — run \`npm run promote -- --pending ${shq(projectDir)}\` to apply` : "") +
    (dead
      ? `; ${dead} approved but cannot be applied (source gone, target already core, a name that is not one plain name, ` +
        "or a lesson whose record promote refuses) — re-route the content via the learn-routing skill"
      : "") +
    "."
  );
}

/** The install-list line. A read-only run registers nothing; a write that failed says so.
 * @param {{ readOnly: boolean, register: () => boolean, count: () => number }} deps @returns {Row} */
export function registryRow({ readOnly, register, count }) {
  const installs = () => {
    const known = count();
    return `${known} install${known === 1 ? "" : "s"} on this machine — \`xenomoon list\``;
  };
  if (readOnly) return unchecked("the install registration", writesWhy(`registering writes the install list (${installs()})`)); // prettier-ignore
  const written = register();
  return written
    ? { ok: true, hard: false, label: `install registered (${installs()})` }
    : { ok: false, hard: false, label: `install NOT registered: the install list could not be written (${installs()})` }; // prettier-ignore
}

/** The learning-scaffolds line. A read-only run creates nothing: it says which files are missing.
 * @param {{ readOnly: boolean, ensure: () => string[], missing: () => string[] }} deps @returns {Row} */
export function scaffoldRow({ readOnly, ensure, missing }) {
  if (readOnly) {
    const gone = missing();
    return gone.length
      ? unchecked("the learning scaffolds", writesWhy(`${gone.length} files are missing and the check creates them`)) // prettier-ignore
      : { ok: true, hard: false, label: "learning scaffolds present (skills/ + library/)" };
  }
  const made = ensure();
  return {
    ok: true,
    hard: false,
    label: made.length
      ? `learning scaffolds created (${made.length} files — skills/ + library/ kind indexes)`
      : "learning scaffolds present (skills/ + library/)",
  };
}
