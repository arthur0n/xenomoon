// Health check for a project driven by the framework. Verifies the framework SOURCE (the
// xenomoon plugin) is intact, the project is a valid engine project, and the per-project working
// files (tools copied, library linked) are materialized. Materializes first (idempotent),
// then checks. Exits non-zero on any HARD failure so it can gate `new` and CI.
//
// Usage: npm run doctor                  (the configured project, see config.js)
//        npm run doctor -- /path/to/project
//        node ui/server/cli/doctor.js /path/to/project
import { existsSync, readdirSync, lstatSync, readFileSync, realpathSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import {
  PROJECT_DIR,
  FRAMEWORK_DIR,
  FRAMEWORK_PLUGIN_DIR,
  DOMAIN_PLUGIN_DIR,
  ENGINE,
  ENGINE_LABEL,
  DOMAIN,
  RES_ASSET_MOUNT,
  ISSUEKIT,
} from "../core/config.js";
import { parseJSON } from "../../lib/json.js";
import { shq } from "../../lib/shell.js";
import { prepareGame } from "./materialize.js";
import { AGENT_REGISTRY } from "../agents/registry.js";
import { ensureDomainLibrary } from "../features/promotions/ensure-library.js";
import { readPromotions, approvedPending } from "../features/promotions/promotions-store.js";
import { locate } from "../features/promotions/promote-run.js";
import { registerInstall, readRegistry } from "./install-registry.js";
import { listeningServers, orphans, report } from "./orphan-servers.js";
import { hooksOffWarning } from "./install-main-guard.js";
import { frameworkPluginDir } from "../core/project-domain.js";
import { hookRows } from "./doctor-hooks.js";

/** Count files with a suffix in a dir (0 if missing). @param {string} dir @param {string} suffix */
function countFiles(dir, suffix) {
  try {
    return readdirSync(dir).filter((f) => f.endsWith(suffix)).length;
  } catch {
    return 0;
  }
}

/** Count immediate subdirectories (0 if missing). @param {string} dir */
function countDirs(dir) {
  try {
    return readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).length;
  } catch {
    return 0;
  }
}

/** The engines.node floor from package.json, e.g. ">=24". @returns {string} */
function enginesNode() {
  try {
    const pkg = /** @type {{ engines?: { node?: string } }} */ (
      parseJSON(readFileSync(path.join(FRAMEWORK_DIR, "package.json"), "utf8"))
    );
    return pkg.engines?.node ?? ">=24";
  } catch {
    return ">=24";
  }
}

/** @returns {boolean} */
function nodeOk() {
  const major = enginesNode()
    .replace(/[^0-9.]/g, "")
    .split(".")[0];
  const floor = major ? Number(major) : 24;
  return Number(process.versions.node.split(".")[0]) >= floor;
}

/** @returns {boolean} */
function ghAuthOk() {
  try {
    execFileSync("gh", ["auth", "status"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

/** Soft probe rows for the ENABLED paid integrations (hermes/codex/kimi) — data-driven from
 * the agents registry so a future agent joins doctor for free.
 * @returns {Promise<{ ok: boolean, hard: boolean, label: string }[]>} */
async function integrationRows() {
  /** @type {{ ok: boolean, hard: boolean, label: string }[]} */
  const rows = [];
  for (const agent of AGENT_REGISTRY) {
    const status = agent.publicConfig();
    if (!status.enabled) continue;
    let verdict;
    try {
      verdict = /** @type {{ ok?: boolean, error?: string, caveat?: string }} */ (
        await agent.check({})
      );
    } catch (e) {
      verdict = { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
    rows.push({
      ok: verdict.ok === true,
      hard: false,
      label:
        verdict.ok === true
          ? `${agent.label} enabled and ready${verdict.caveat ? ` (⚠ ${verdict.caveat})` : ""}`
          : `${agent.label} enabled but NOT ready — ${verdict.error ?? verdict.caveat ?? "check failed"} (npm run ${agent.id}:check)`,
    });
  }
  return rows;
}

/** Project-local agents that break the naming convention: shadowing a framework agent's
 * name, or missing the `p-` prefix (see docs/ROSTER.md "Naming convention"). Empty = clean.
 * @returns {string[]} */
function projectAgentNamingIssues() {
  /** @type {string[]} */
  const issues = [];
  const projectAgents = path.join(PROJECT_DIR, ".claude", "agents");
  let names;
  try {
    names = readdirSync(projectAgents).filter((f) => f.endsWith(".md"));
  } catch {
    return issues; // no project agents — clean
  }
  const frameworkNames = new Set(
    readdirSync(path.join(frameworkPluginDir(FRAMEWORK_DIR), "agents"))
      .filter((f) => f.endsWith(".md"))
      .map((f) => f.replace(/\.md$/, "")),
  );
  for (const f of names) {
    const name = f.replace(/\.md$/, "");
    if (frameworkNames.has(name)) issues.push(`${name} shadows a framework agent`);
    else if (!name.startsWith("p-")) issues.push(`${name} missing the p- prefix`);
  }
  return issues;
}

/** @returns {boolean} */
function hasRtk() {
  try {
    execFileSync("rtk", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

/** Nearest `<name>` walking up from `dir` (the project may sit inside a monorepo).
 * @param {string} dir @param {string} name @returns {string | null} */
function findUp(dir, name) {
  let cur = dir;
  for (;;) {
    const p = path.join(cur, name);
    if (existsSync(p)) return p;
    const parent = path.dirname(cur);
    if (parent === cur) return null;
    cur = parent;
  }
}

/** What a bare command name resolves to on PATH, fully dereferenced — or null.
 * @param {string} name @returns {string | null} */
function resolveCommand(name) {
  try {
    const found = execFileSync("sh", ["-c", 'command -v "$1"', "sh", name], {
      encoding: "utf8",
    }).trim();
    return found ? realpathSync(found) : null;
  } catch {
    return null;
  }
}

/** @returns {boolean} */
function hasGraphify() {
  try {
    execFileSync("graphify", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

/** @returns {boolean} */
function libraryLinked() {
  try {
    return lstatSync(path.join(PROJECT_DIR, "library")).isSymbolicLink();
  } catch {
    return false;
  }
}

/** @returns {boolean} */
function assetLibraryLinked() {
  try {
    return lstatSync(path.join(PROJECT_DIR, RES_ASSET_MOUNT)).isSymbolicLink();
  } catch {
    return false;
  }
}

// Bring the project's generated files up to date (tools copied, library linked), then check.
prepareGame(PROJECT_DIR);

// The framework plugin and the project's domain plugin (read in place, #146) together: a pack's
// capabilities are no longer copied into the framework plugin.
const pluginAgents = [FRAMEWORK_PLUGIN_DIR, DOMAIN_PLUGIN_DIR]
  .map((d) => countFiles(path.join(d, "agents"), ".md"))
  .reduce((a, b) => a + b, 0);
const pluginSkills = [FRAMEWORK_PLUGIN_DIR, DOMAIN_PLUGIN_DIR]
  .map((d) => countDirs(path.join(d, "skills")))
  .reduce((a, b) => a + b, 0);

// Learning scaffolds: heal-on-doctor — creates <plugin>/{skills,library}/ + kind indexes when
// absent (any domain), so XENOMOON_LIBRARY always resolves and promotions have a destination.
const scaffolded = ensureDomainLibrary(FRAMEWORK_PLUGIN_DIR);

/** @type {{ ok: boolean, hard: boolean, label: string }[]} */
const checks = [
  {
    ok: existsSync(path.join(FRAMEWORK_PLUGIN_DIR, ".claude-plugin", "plugin.json")),
    hard: true,
    label: "xenomoon plugin manifest present",
  },
  {
    ok: true,
    hard: false,
    label: scaffolded.length
      ? `learning scaffolds created (${scaffolded.length} files — skills/ + library/ kind indexes)`
      : "learning scaffolds present (skills/ + library/)",
  },
  {
    // A populated domain must ship SOME capability (agents / skills); an empty domain
    // starts with none and learns them per project — so this is HARD only when populated.
    ok: DOMAIN.populated ? pluginAgents > 0 || pluginSkills > 0 : true,
    hard: DOMAIN.populated,
    label: DOMAIN.populated
      ? `plugin capabilities (${pluginAgents} agents, ${pluginSkills} skills)`
      : `${DOMAIN.label} domain starts empty (0 agents, 0 skills) — learns the project`,
  },
  {
    ok: existsSync(path.join(PROJECT_DIR, ENGINE.projectFile)),
    hard: true,
    label: `${ENGINE.projectFile} present (${ENGINE_LABEL} project)`,
  },
  {
    // Only a domain that materializes tools INTO the project (an engine that materializes its
    // verify tools into the project) has this to check; a domain that verifies via package scripts
    // (Node) materializes nothing, so it's N/A there. HARD only when the domain writes tools into the project.
    ok: DOMAIN.materializeIntoProject
      ? existsSync(path.join(PROJECT_DIR, "tools", "validate.sh"))
      : true,
    hard: DOMAIN.materializeIntoProject,
    label: DOMAIN.materializeIntoProject
      ? "tools/ materialized into the project (gitignored)"
      : `${DOMAIN.label} verifies via package scripts (no materialized tools/)`,
  },
  {
    ok: true,
    hard: false,
    label: `${ENGINE_LABEL} toolchain via package scripts`,
  },
  // The materialized-into-project artifacts (facts manifest, library + asset symlinks) only exist
  // for a domain that opts into writing files into the project tree (a binary-backed engine). Omit
  // the rows entirely for a domain that materializes nothing, rather than show them perpetually "—".
  ...(DOMAIN.materializeIntoProject
    ? [
        {
          ok: existsSync(path.join(PROJECT_DIR, ".xenomoon", "manifest.json")),
          hard: false,
          label: "facts manifest generated (.xenomoon/manifest.json)",
        },
        { ok: libraryLinked(), hard: false, label: "library/ symlinked to the plugin" },
        {
          ok: assetLibraryLinked(),
          hard: false,
          label: `${RES_ASSET_MOUNT}/ symlinked to the external asset library`,
        },
      ]
    : []),
  {
    ok: hasRtk(),
    hard: false,
    label: hasRtk()
      ? "rtk on PATH — sessions auto-route Bash through it (rtk-rewrite hook)"
      : "rtk not installed (optional — sessions run plain; install it for 60-90% output savings)",
  },
  (() => {
    const issues = projectAgentNamingIssues();
    return {
      ok: issues.length === 0,
      hard: false,
      label:
        issues.length === 0
          ? "project agents follow the p- naming convention"
          : `project agent naming: ${issues.join("; ")} (convention: docs/ROSTER.md)`,
    };
  })(),
  // Background write-grants — without the seeded lever, a backgrounded researcher that
  // records a project-side finding dies on the SDK's async auto-deny (no prompt exists in
  // that context). materialize seeds it; this catches a hand-deleted or pre-seed install.
  (() => {
    const grants = path.join(PROJECT_DIR, ".xenomoon", "write-grants");
    let granted = false;
    try {
      granted = readFileSync(grants, "utf8")
        .split("\n")
        .some((l) => l.trim() === ".claude/library");
    } catch {
      /* absent → not granted */
    }
    return {
      ok: granted,
      hard: false,
      label: granted
        ? "background write-grants seeded (.claude/library — researchers can record findings)"
        : "no `.claude/library` line in .xenomoon/write-grants — background researchers CANNOT record findings (add the line back, or delete the file and re-run doctor to reseed)",
    };
  })(),
  // issuekit ships IN this tree and the orchestrator's gate points at it for every issue
  // operation, so a missing binary or an unbound project turns that instruction into a dead end.
  (() => {
    const shipped = existsSync(ISSUEKIT);
    const config = findUp(PROJECT_DIR, ".issuekit.json");
    // A global `issuekit` that resolves ELSEWHERE is the dangerous case, not the missing one:
    // the spine tells agents to run `issuekit …`, so a stale bin means they silently run a
    // DIFFERENT tool than the one this framework ships and gates.
    const resolved = resolveCommand("issuekit");
    // Resolve OURS only when it exists — realpathSync on a missing path throws, which would take
    // the whole doctor report down instead of printing the "issuekit MISSING" row below.
    const shippedReal = shipped ? realpathSync(ISSUEKIT) : null;
    const stale = Boolean(resolved && shippedReal && resolved !== shippedReal);
    return {
      ok: shipped && Boolean(config) && !stale,
      hard: false,
      label: !shipped
        ? `issuekit MISSING at ${ISSUEKIT} — the orchestrator is told to use it for every issue operation; reinstall the framework`
        : stale
          ? // The fix is the shipped PATH, not the shared bin. `npm link` re-points a machine-wide
            // `issuekit` at THIS install, taking it from whichever install owns it now — the same
            // one-global-bin ambiguity the install registry exists to make visible, and it changes
            // what every other project on this machine runs. Naming the absolute path fixes only
            // the caller that needs fixing.
            `issuekit on PATH resolves to ${resolved}, NOT this framework's ${ISSUEKIT} — that copy may lack this version's verbs. Sessions are told the shipped path, so this is informational: anything running \`issuekit …\` by hand should use \`node ${shq(ISSUEKIT)}\`. (\`npm link\` would capture the machine-wide bin for this install and change what every other install runs — \`xenomoon list\` shows who owns it. Do that only if you mean to.)`
          : config
            ? `issuekit ready (${path.relative(PROJECT_DIR, config)} bound${resolved ? "" : ", not on PATH — agents call it by absolute path"})`
            : // By the shipped path for the same reason: a bare `issuekit` here may be another copy,
              // and letting a DIFFERENT version write this project's .issuekit.json is how the
              // binding ends up in a shape this framework does not read.
              `issuekit shipped but the project has no .issuekit.json — run \`node ${shq(ISSUEKIT)} init\` in the project once, or issue verbs fall back to the cwd remote`,
    };
  })(),
  {
    ok: hasGraphify(),
    hard: false,
    label:
      "graphify on PATH (optional — codebase knowledge-graph; install: uv tool install graphifyy)",
  },
  {
    ok: nodeOk(),
    hard: false,
    label: `node ${process.versions.node} (engines wants ${enginesNode()})${nodeOk() ? "" : " — upgrade node"}`,
  },
  {
    ok: ghAuthOk(),
    hard: false,
    label: ghAuthOk()
      ? "gh CLI authenticated"
      : "gh CLI not authenticated — run `gh auth login` (issue pipeline needs it)",
  },
  // Paid external agents — a soft probe per ENABLED integration (a disabled one is not a
  // problem; an enabled-but-broken one is the silent failure this catches). Fix hints come
  // from each probe's own error text.
  ...(await integrationRows()),
  // The hooks' own framework root, every module they import from it, and a marketplace copy of
  // the plugin whose hooks would run beside these (#146).
  ...(await hookRows(FRAMEWORK_DIR)),
  // A bound install protects main through its husky hooks; the row shows only when they are off.
  ...((w) => (w ? [{ ok: false, hard: false, label: w }] : []))(hooksOffWarning(FRAMEWORK_DIR)),
  // Registry reconciliation. The machine's install index is what lets a verb find the right
  // install when cwd is a project rather than an install; an install missing from it silently
  // degrades to "ambiguous" (or, when it is the only one, to a lucky guess). Self-heal here
  // rather than merely reporting — doctor already runs inside the install it is checking, so
  // it has everything the registry needs.
  (() => {
    // The install only: its projects live in its own `projects` map, not in the registry (#65).
    registerInstall(FRAMEWORK_DIR);
    const known = Object.keys(readRegistry()).length;
    return {
      ok: true,
      hard: false,
      label: `install registered (${known} install${known === 1 ? "" : "s"} on this machine — \`xenomoon list\`)`,
    };
  })(),
];

console.log(`doctor: checking ${PROJECT_DIR}`);
let hardFails = 0;
for (const c of checks) {
  const mark = c.ok ? "✓" : c.hard ? "✗" : "—";
  console.log(`  ${mark} ${c.label}`);
  if (!c.ok && c.hard) hardFails += 1;
}

// Soft: surface pending promotion requests so an approved capability never sits
// un-promoted just because the chat scrolled away (see promotions-store.js).
const requested = readPromotions().filter((p) => p.status === "requested").length;
// Applicability, not just status: an approved entry whose source is gone or whose target is
// already core can NEVER apply — telling the user to "run promote" on those is a lie that
// erodes trust in the board. Split appliable from dead and say which is which.
const approvedEntries = approvedPending();
const appliable = approvedEntries.filter((p) => {
  const loc = locate(p.kind, p.name, PROJECT_DIR);
  return loc !== null && existsSync(loc.src) && !existsSync(loc.dst);
});
const dead = approvedEntries.length - appliable.length;
if (requested || approvedEntries.length) {
  console.log(
    `  ⇧ promotions: ${requested} awaiting a decision, ${appliable.length} approved+appliable` +
      (appliable.length ? " — run `npm run promote -- --pending` to apply" : "") +
      (dead
        ? `; ${dead} approved but UN-APPLIABLE (source gone or target already core) — ` +
          "reject them on the board with a reason, or re-route the content via the learn-routing skill"
        : "") +
      ".",
  );
}

// Servers outliving their install. Reported ALWAYS — before the hard-fail exit and after an
// OK alike, because an orphan holding a port is exactly what makes the next install look
// broken, and it is invisible from inside any install. Reported, never killed: doctor
// diagnoses, and a stray `kill` from a health check is not a health check.
for (const line of report(orphans(listeningServers()))) console.log(line);

if (hardFails > 0) {
  console.error(`doctor: ${hardFails} hard check(s) failed.`);
  process.exit(1);
}
console.log("doctor: OK");
console.log(
  "  Terminal use: install the plugin once —\n" +
    "    /plugin marketplace add " +
    path.dirname(FRAMEWORK_PLUGIN_DIR) +
    "\n    /plugin install xenomoon@xenomoon-forge\n" +
    "  (The web UI loads the plugin automatically — no install needed.)",
);
