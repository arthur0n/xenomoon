// The checks of `npm run doctor`, imported by doctor.js once it has chosen the project and put
// its absolute folder first in argv, so config.js (PROJECT_DIR) resolves that project. Hands the
// resolved config and the real outside reads and writes to doctor-checks.run.js, which builds the
// lines. Without --read-only it first brings the project's generated files up to date and
// registers the install; with it nothing is written (#343). Exits non-zero on any HARD failure so
// it can gate `new` and CI; "?" (could not check) never fails.
import { existsSync, realpathSync } from "node:fs";
import { spawnSync, execFileSync } from "node:child_process";
import {
  PROJECT_DIR,
  FRAMEWORK_DIR,
  FRAMEWORK_PLUGIN_DIR,
  DOMAIN_PLUGIN_DIR,
  ENGINE,
  DOMAIN,
  RES_ASSET_MOUNT,
  ISSUEKIT,
} from "../core/config.js";
import { prepareGame } from "./materialize.js";
import { AGENT_REGISTRY } from "../agents/registry.js";
import { hermesWarnings } from "../integrations/hermes/hermes-check.js";
import { ensureDomainLibrary } from "../features/promotions/ensure-library.js";
import { readPromotions, approvedPending } from "../features/promotions/promotions-store.js";
import { isPlainName, locate, PROMOTE_KINDS } from "../features/promotions/promote-run.js";
import { registerInstall, readRegistry } from "./install-registry.js";
import { listeningServers, orphans, report } from "./orphan-servers.js";
import { hooksOffWarning } from "./install-main-guard.js";
import { hookRows, terminalRoute } from "./doctor-hooks.js";
import { testWorkerFindings } from "./doctor-test-workers.js";
import { readOnlyFlag, printRows } from "./doctor-row.js";
import { runDoctor } from "./doctor-checks.run.js";
import { readGithubSettings } from "../../lib/project-settings.js";
import { loadWorkspace } from "../../lib/workspace.js";

// doctor.js has already refused any other form of the option.
const flag = readOnlyFlag(process.argv.slice(2));
const readOnly = "readOnly" in flag && flag.readOnly;

/** A read-only command's answer; `missing` when it is not on PATH.
 * @param {string} cmd @param {string[]} args @returns {import("./doctor-tools.js").RunResult} */
function run(cmd, args) {
  const r = spawnSync(cmd, args, { encoding: "utf8", timeout: 15_000 });
  const code = /** @type {NodeJS.ErrnoException | undefined} */ (r.error)?.code;
  return { status: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "", missing: code === "ENOENT" }; // prettier-ignore
}

/** What a bare command name resolves to on PATH, fully dereferenced — or null.
 * @param {string} name @returns {string | null} */
function resolveCommand(name) {
  try {
    const found = execFileSync("sh", ["-c", 'command -v "$1"', "sh", name], { encoding: "utf8" }).trim(); // prettier-ignore
    return found ? realpathSync(found) : null;
  } catch {
    return null;
  }
}

/** The approved-lesson counts; an approved entry applies only when its source exists and its
 * target is not core yet. */
function promotions() {
  const requested = readPromotions().filter((p) => p.status === "requested").length;
  const approved = approvedPending();
  const appliable = approved.filter((p) => {
    if (PROMOTE_KINDS.has(p.kind) && !isPlainName(p.name)) return false;
    const loc = locate(p.kind, p.name, PROJECT_DIR);
    return loc !== null && existsSync(loc.src) && !existsSync(loc.dst);
  }).length;
  return { requested, approved: approved.length, appliable };
}

/** The project's GitHub account (its settings' github.user), or why it cannot be read.
 * @param {string} dir @returns {{ user: string | null } | { error: string }} */
function githubAccount(dir) {
  try {
    return { user: readGithubSettings(dir)?.user ?? null };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

const { rows, after } = await runDoctor(
  {
    projectDir: PROJECT_DIR,
    frameworkDir: FRAMEWORK_DIR,
    frameworkPluginDir: FRAMEWORK_PLUGIN_DIR,
    domainPluginDir: DOMAIN_PLUGIN_DIR,
    domain: DOMAIN,
    projectFile: ENGINE.projectFile,
    resAssetMount: RES_ASSET_MOUNT,
    issuekit: ISSUEKIT,
    readOnly,
    nodeVersion: process.versions.node,
  },
  {
    prepare: prepareGame,
    ensureLibrary: ensureDomainLibrary,
    register: (dir) => registerInstall(dir),
    readRegistry,
    run,
    resolveCommand,
    agents: AGENT_REGISTRY,
    warningsOf: (id, v) => (id === "hermes" ? hermesWarnings(v) : []),
    hookRows: (dir) => hookRows(dir),
    hooksOff: hooksOffWarning,
    testFindings: (dir) => testWorkerFindings(dir),
    promotions,
    orphanLines: () => report(orphans(listeningServers())),
    githubAccount,
    loadWorkspace,
  },
);

if (readOnly) console.log("  (read-only run: nothing is written)");
const hardFails = printRows(rows, (l) => {
  console.log(l);
});
// Servers outliving their install and lessons waiting are reported ALWAYS, before the hard-fail
// exit and after an OK alike. Reported, never killed: doctor diagnoses.
for (const line of after) console.log(line);

if (hardFails > 0) {
  console.error(`doctor: ${hardFails} hard check(s) failed.`);
  process.exit(1);
}
console.log("doctor: OK");
// config.js already resolved this project's domain (it stops before here when none resolves).
for (const line of terminalRoute(FRAMEWORK_PLUGIN_DIR, {
  name: DOMAIN.name,
  domainPluginDir: existsSync(DOMAIN_PLUGIN_DIR) ? DOMAIN_PLUGIN_DIR : null,
}))
  console.log(line);
