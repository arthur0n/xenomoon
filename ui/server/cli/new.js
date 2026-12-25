// forge new — install the framework for a project in one step: lock the project to a domain,
// scaffold a starter ONLY when the domain ships one and the folder is empty (otherwise wire an
// existing project in place — never scaffolding over your code), remember the path, materialize
// the domain's per-project files, then health-check.
//
// The framework's agents/skills are NOT copied into the project — they load from the domain's
// plugin: automatically in the web UI, and in terminal Claude Code after a one-time
// `/plugin install` (printed by doctor). The committed project stays pure.
//
// Usage:
//   npm run install-project -- ../mysite --domain=webapp (scaffold or wire the webapp domain in place)
//   npm run install-project -- ../myapp --domain=app     (install the `app` domain into an existing project)
//
// The chosen domain is written as a project-owned lock (.xenomoon-project.json), committed with
// the project so the binding travels and the framework can't later drive it as the wrong domain.
import { execFileSync } from "node:child_process";
import readline from "node:readline/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  loadDomain,
  readProjectLock,
  resolvePackDir,
  PROJECT_LOCK_FILE,
  availableDomains,
} from "../core/domain-resolver.js";
import { installCapabilities, migrationLine } from "./install-capabilities.js";
import { heldDomain } from "./bootstrap-target.js";
import { installSetup, workspaceBranchFacts } from "./branch-model.js";
import { projectBranchFacts } from "../../lib/git-branches.js";
import { deploysOnPush, projectWorkflows } from "../../lib/deploy-workflows.js";
import { installMain, readWaysOfWorking } from "../../lib/ways-of-working.js";
import { hasProjectSetting } from "../../lib/project-settings.js";
import { installSync } from "../../lib/repo-sync.js";
import { githubBlockFromFlags, prepareProject, seedProjectSettings } from "./prepare-project.js";
import { pickList } from "./picklist.js";
import { domainPickItems } from "./domain-pick-rows.js";
import {
  DEFAULT_PORT,
  savedPort,
  allocationRefusal,
  otherInstallPorts,
  firstFreePort,
  suggestProjectPort,
} from "./port-pick.js";
import { validateProjectPath, canonicalPath } from "./validate-path.js";
import { readProfiles } from "./profiles.js";
import {
  laterProjectDomain,
  entryForDir,
  nameRefusal,
  portRefusal,
  portsClaimedByOthers,
  readInstallConfig,
  mergeInstallConfig,
  addProjectEntry,
} from "./project-entry.js";

const here = path.dirname(fileURLToPath(import.meta.url)); // ui/server/cli
const FRAMEWORK_DIR = path.join(here, "..", "..", "..");

// Parse argv: a positional target path + optional `--domain=<name>` and `--port=<n>` (both
// also accepted space-separated).
//
// `--port` exists because a SCRIPTED install had no way to state one: the question is
// TTY-only, so a non-interactive run wrote no port and the install silently fell back to the
// global default. Rebuilding an install that way moves it off the port it had been using onto
// one another install may already hold — which is exactly how two installs ended up both
// answering on 3117.
const argv = process.argv.slice(2);
let domainFlag = null;
let portFlag = null;
/** @type {string | null} the project's name in the install's `projects` map (#65) */
let nameFlag = null;
/** `--github-*` value flags → their key in the project's `github` settings block. */
const GITHUB_FLAG =
  /** @type {Record<string, "user" | "commitEmail" | "issuesRepo" | undefined>} */ ({
    "--github-user": "user",
    "--github-commit-email": "commitEmail",
    "--github-issues-repo": "issuesRepo",
  });
/** @type {{ user: string | null, commitEmail: string | null, issuesRepo: string | null, noAgentPush: boolean }} */
const githubFlags = { user: null, commitEmail: null, issuesRepo: null, noAgentPush: false };
const positional = [];
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === undefined) continue;
  if (a.startsWith("--domain=")) domainFlag = a.slice("--domain=".length);
  else if (a === "--domain") domainFlag = argv[++i] ?? null;
  else if (a.startsWith("--port=")) portFlag = a.slice("--port=".length);
  else if (a === "--port") portFlag = argv[++i] ?? null;
  else if (a.startsWith("--name=")) nameFlag = a.slice("--name=".length);
  else if (a === "--name") nameFlag = argv[++i] ?? null;
  else if (a === "--no-agent-push") githubFlags.noAgentPush = true;
  else {
    const [flag = "", ...value] = a.split("=");
    const key = GITHUB_FLAG[flag];
    if (key) githubFlags[key] = value.length ? value.join("=") : (argv[++i] ?? "");
    else if (!a.startsWith("--")) positional.push(a);
  }
}
if (portFlag !== null && !/^\d+$/.test(portFlag)) {
  console.error(`new: --port must be a number (got "${portFlag}").`);
  process.exit(1);
}
// The optional `github` block (./prepare-project.js githubBlockFromFlags): a bad flag set is
// refused here, before any write; without the flags nothing about github is written or asked.
const { block: githubBlock, error: githubError } = githubBlockFromFlags(githubFlags);
if (githubError) {
  console.error(`new: ${githubError}`);
  process.exit(1);
}

// ---- The terminal questionnaire ----------------------------------------------------------
// ALL the simple/binary install questions live HERE, up front, in one pass (TTY-only, and
// each asked ONLY when its value is missing — scripted/CI invocations that pass flags stay
// byte-identical): project folder → domain → port (empty = default) → hermes/codex/kimi.
// The AI half of onboarding happens in the FIRST UI SESSION: the server sees the
// project's `onboarded:false` flag (written below, in <project>/.xenomoon/settings.json) and kicks off onboarding there — full tooling,
// no terminal plugin install needed.
const interactive = process.stdin.isTTY && process.stdout.isTTY;
const rl = interactive
  ? readline.createInterface({ input: process.stdin, output: process.stdout })
  : null;

let targetInput = positional[0] ?? null;
if (!targetInput && rl) {
  targetInput = (await rl.question("Project folder (absolute path): ")).trim() || null;
}
// The project's REAL location (./validate-path.js canonicalPath): every check and every write
// below — the projects map included — sees one spelling per folder, whatever alias was typed.
const target = canonicalPath(targetInput ?? path.join(FRAMEWORK_DIR, "..", "game"));

/** Print a refusal and exit 1 — every refusal happens BEFORE the first write, except the
 * commit-time ownership re-check of step 2c, which happens before the install file's map write.
 * @param {string} msg @returns {never} */
function refuse(msg) {
  console.error(`new: ${msg}`);
  rl?.close();
  process.exit(1);
}

// ---- First project or a later one (#65) ----------------------------------------------------
// One framework copy serves projects of several domains (#146); a project is an entry of the
// `projects` map in .xenomoon.json that names its own `domain`. An install that already has a
// project entry (./bootstrap-target.js heldDomain) only ADDS the project: no install run, no
// install-level questions or root writes.
const installCfg = readInstallConfig(FRAMEWORK_DIR);
const installed = heldDomain(installCfg);
const parsedMap = readProfiles(FRAMEWORK_DIR);
if (!parsedMap.ok) refuse(`${path.join(FRAMEWORK_DIR, ".xenomoon.json")}: ${parsedMap.reason}`);
const projectsMap = parsedMap.projects;
const listed = entryForDir(projectsMap, target, FRAMEWORK_DIR);
if (installed) {
  // Compared under the pack's CURRENT name, so an old alias of the installed pack still passes.
  const requested = (() => {
    try {
      return domainFlag ? resolvePackDir(domainFlag, FRAMEWORK_DIR) : null;
    } catch {
      return domainFlag;
    }
  })();
  // Another domain than the existing projects' is accepted; with no flag a listed project keeps
  // its own, a new one takes the one domain the existing projects share.
  const own = requested ?? listed?.entry.domain ?? null;
  const later = laterProjectDomain(installCfg, own, availableDomains(FRAMEWORK_DIR));
  if ("refuse" in later) refuse(later.refuse);
  domainFlag = later.domain;
}
// The project path is validated here for every run, first or later, before the first write:
// hard rows refuse, soft rows warn (--allow-nonlocal downgrades locality).
const pathProblems = validateProjectPath(target, path.resolve(FRAMEWORK_DIR), {
  allowNonlocal: argv.includes("--allow-nonlocal"),
});
for (const p of pathProblems.filter((p) => !p.hard)) console.warn(`⚠ ${p.msg}`);
const hardPathProblems = pathProblems.filter((p) => p.hard).map((p) => p.msg);
if (hardPathProblems.length) refuse(hardPathProblems.join("; "));
if (installed)
  console.log(
    `new: this install already has projects — adding ${target} as a "${domainFlag}" project.`,
  );
// Project name — the folder name unless `--name` says otherwise; asked when interactive.
let projectName = listed?.name ?? nameFlag ?? path.basename(target);
if (listed) {
  if ((nameFlag && nameFlag !== listed.name) || portFlag)
    console.log(
      `new: ${target} is already the project "${listed.name}" — its entry is kept as it is` +
        ` (--name/--port are ignored for a listed project).`,
    );
} else {
  if (!nameFlag && rl)
    projectName =
      (await rl.question(`Project name [empty = ${projectName}]: `)).trim() || projectName;
  const why = nameRefusal(projectsMap, projectName, target, FRAMEWORK_DIR);
  if (why) refuse(why);
}

/** VERIFIED default branch (null when git only allows a guess — never recorded, #124) +
 * deploy-on-push workflows of the install target. A multi-repo workspace parent
 * (ui/lib/workspace.js) is not a repo: its facts come from the children (probe #35 item 6).
 * `branches` lists every branch name of the repo, or of all the children; `guess` is a hint only.
 * @param {string} dir @returns {{ branch: string | null, guess: string, deployWorkflows: string[],
 *   branches: string[], workspace: boolean }} */
function branchFacts(dir) {
  let facts;
  try {
    facts = projectBranchFacts(dir);
  } catch (e) {
    console.error(`new: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  }
  const { branch, guess, branches, workspace } = facts;
  if (!workspace) {
    if (!branch) console.warn(`new: ${facts.why}.`);
    const deployWorkflows = branch ? deploysOnPush(projectWorkflows(dir), branch) : [];
    return { branch, guess, deployWorkflows, branches, workspace: false };
  }
  const ws = workspaceBranchFacts({
    guess,
    warnings: workspace.warnings,
    repos: workspace.repos.map((r) => ({ ...r, workflows: projectWorkflows(r.dir) })),
  });
  console.log(`  Workspace parent: ${workspace.repos.length} repos (${workspace.file}).`);
  // ws.warnings adds a closing "no way of working is assumed" line; print the child facts only.
  for (const w of workspace.warnings) console.warn(`new: workspace — ${w}`);
  return { branch, guess, deployWorkflows: ws.deployWorkflows, branches, workspace: true };
}

// Determine the install domain: explicit flag wins; else an existing lock (re-install); else the
// default. A flag that contradicts an existing lock is refused — re-domaining is deliberate.
const existingLock = readProjectLock(target);
if (domainFlag && existingLock && domainFlag !== existingLock) {
  console.error(
    `new: ${target} is already installed for domain "${existingLock}"; refusing to re-domain to ` +
      `"${domainFlag}". Remove ${path.join(target, PROJECT_LOCK_FILE)} first to override.`,
  );
  process.exit(1);
}
let domainName = domainFlag ?? existingLock;
// Domain — asked as a picklist ordered by what the PROJECT declares. An Expo app names `expo`
// in its manifest; a web app does not. Detection only decides the ORDER and is always shown
// with its evidence — a recommendation you can check beats a default you cannot.
if (!domainName && rl) {
  const { items: domainItems, detected } = domainPickItems(
    FRAMEWORK_DIR,
    target,
    availableDomains(FRAMEWORK_DIR),
  );
  const picked = await pickList(rl, {
    title: "Domain for this project — the capability pack it loads from `domains/<name>/plugin/`.",
    items: domainItems,
    note: detected
      ? [`Detected ${detected.id} from ${detected.why}.`]
      : ["Nothing in the project decided it — pick the one that matches your stack."],
    label: "Domain",
  });
  domainName = picked.id;
  if (!domainName) {
    console.error(
      `new: pick 1-${domainItems.length} or a name (${domainItems.map((d) => d.id).join(", ")}) — got "${picked.answer.trim()}".`,
    );
    process.exit(1);
  }
}
// Port — an install OWNS one, and it is saved into .xenomoon.json so `npm start` needs no env.
//
// An unanswered port used to write nothing and fall through to the global default, so two
// installs on one machine both answered on it and whichever server started first served the
// other's UI. So: `--port` wins, then the port this install already had (a re-install keeps
// what it was using), then the first port no OTHER registered install claims — and it is
// ALWAYS written. The suggestion is announced with its reason, never applied silently.
//
// A LATER project gets its own port instead: the first one no install or project claims
// (suggestProjectPort), and a port another one claims is refused. A listed project keeps its own.
const currentPort = savedPort(FRAMEWORK_DIR);
// The root project of an install made before the `projects` map existed keeps the root port.
const rootProject =
  !listed &&
  typeof installCfg.projectDir === "string" &&
  canonicalPath(installCfg.projectDir, FRAMEWORK_DIR) === target;
const ownPort = rootProject ? currentPort : null;
// A new port is never guessed: while a registered install's project list cannot be read, the
// ports its projects own are unknown, so refuse here, before any write. A project already in
// the map keeps its port and needs no pick.
if (!(listed && installed)) {
  const blocked = allocationRefusal(FRAMEWORK_DIR);
  if (blocked) refuse(blocked);
}
const suggestedPort = installed
  ? (listed?.entry.port ?? ownPort ?? suggestProjectPort(FRAMEWORK_DIR))
  : (currentPort ?? firstFreePort(DEFAULT_PORT, otherInstallPorts(FRAMEWORK_DIR)));
let portAnswer = listed && installed ? null : portFlag;
if (!portAnswer && rl && !(listed && installed)) {
  if (!installed && suggestedPort !== DEFAULT_PORT)
    console.log(
      currentPort
        ? `  This install already uses port ${currentPort} — keeping it unless you say otherwise.`
        : `  Port ${DEFAULT_PORT} is taken by another install on this machine; suggesting ${suggestedPort}.`,
    );
  portAnswer = (await rl.question(`UI port [empty = ${suggestedPort}]: `)).trim() || null;
  if (portAnswer && !/^\d+$/.test(portAnswer))
    refuse(`port must be a number (got "${portAnswer}").`);
}
portAnswer ??= String(suggestedPort);
// One port rule for first and later runs, before any write: a positive integer no other install
// or project claims. Only the project's own entry (a re-run) and, on a first run or for a pre-map
// root project, the install's root port are its own. Re-checked at commit (addProjectEntry).
const includeRoot = Boolean(installed) && !rootProject;
if (!(listed && installed)) {
  const claimed = portsClaimedByOthers(FRAMEWORK_DIR, installCfg, {
    ownName: listed?.name ?? projectName,
    includeRoot,
  });
  const why = portRefusal(Number(portAnswer), claimed);
  if (why) refuse(why);
}
// The setup questions (ui/lib/ways-of-working.js SETUP_ORDER: develop, feature branches,
// worktrees, default stop, go live), asked one at a time by ./branch-model.js setupInterview,
// an earlier answer skipping the ones it decides, the deploy scan's proposal first. Recorded as
// the waysOfWorking block of <project>/.xenomoon/settings.json (prepare-project.js step 1d). A
// project that already records the block is asked nothing and keeps it. With nobody at the
// keyboard nothing is recorded: the project's first Direction asks them, once (#124, #151).
const facts0 = branchFacts(target);
const { branches } = facts0;
let { branch: defaultBranch, deployWorkflows } = facts0;
const recordedWays = readWaysOfWorking(target);
/** One setup picklist; an answer that names no option exits 1 before any write.
 * @param {import("./branch-model.js").PromptParts & { label: string }} parts
 * @returns {Promise<string>} */
async function askSetup(parts) {
  const picked = await pickList(/** @type {readline.Interface} */ (rl), parts);
  if (picked.id) return picked.id;
  const ids = parts.items.map((i) => i.id);
  return refuse(
    `pick 1-${ids.length} or a name (${ids.join(", ")}) — got "${picked.answer.trim()}".`,
  );
}
/** Main branch when git verified none (a lone repo): asked with no default, the guess only a
 * hint; an answer that names no branch of the repo is re-asked, the third exits 1 before any
 * write. @returns {Promise<string>} */
async function askMain() {
  const r = /** @type {readline.Interface} */ (rl);
  console.log(`  Branches: ${branches.join(", ")} (maybe "${facts0.guess}").`);
  for (let i = 0; i < 3; i++) {
    const answer = await r.question("Main branch (the one changes land on): ");
    const main = installMain({ verified: null, answer, branches });
    if (main) return main;
    console.warn(`new: "${answer.trim()}" is not a branch of this repo — type one listed above.`);
  }
  return refuse("main branch not answered — no way of working recorded.");
}
const NOT_RECORDED =
  "way of working and go live are not recorded; the project's first Direction asks the setup questions once, one at a time.";
// No verified main and nothing to pick from (a workspace whose children disagree or are
// unreadable, a folder with no branches): nothing is recorded, as without a terminal.
const askable = !facts0.workspace && branches.length > 0;
if (rl && !recordedWays && !defaultBranch && askable) {
  defaultBranch = await askMain();
  deployWorkflows = deploysOnPush(projectWorkflows(target), defaultBranch);
}
/** @type {import("../../lib/ways-of-working.js").WaysOfWorking | null} */
let waysOfWorking = null;
if (!recordedWays && rl && !defaultBranch) {
  console.log(`new: default branch unknown — ${NOT_RECORDED}`);
} else if (rl && defaultBranch) {
  // A recorded block is asked nothing; prepare-project keeps it (and its defaultStop) unchanged.
  const r = /** @type {readline.Interface} */ (rl);
  const setup = await installSetup(recordedWays, {
    pick: askSetup,
    text: (q) => r.question(q),
    branch: defaultBranch,
    branches,
    deployWorkflows,
  });
  if ("error" in setup) refuse(setup.error);
  else waysOfWorking = setup.ways;
} else if (!recordedWays) {
  console.log(`new: no terminal — ${NOT_RECORDED}`);
}
// Paid commands — the project's OWN spend surface, which no framework can know. The well-known
// model endpoints are always gated (DEFAULT_SPEND_RE); what a project's `pnpm eval` or image-gen
// script costs is a fact only its human has, and 2026-07-14 proved what an unasked one costs (a
// prepay balance drained in one session). Asked here because setup is the one moment guaranteed
// to happen per project; onboarding re-confirms it on projects with an existing Claude life.
// Fresh projects only — an existing policy block in the PROJECT's .xenomoon/settings.json is the
// human's, edited by hand, never re-asked (#84: the install's .xenomoon.json no longer counts).
/** @type {string[]} */
let spendPatterns = [];
/** The date of the terminal answer (#259): a project answered here is not asked again in a session.
 * @type {string | undefined} */
let spendAnswered;
const hasPolicyBlock = hasProjectSetting(target, "policy");
if (rl && !hasPolicyBlock) {
  const spendAnswer = (
    await rl.question(
      "Paid commands — scripts in this project that SPEND real API credits (image gen, evals,\n" +
        "batch LLM calls). Each match gates behind one approval prompt; well-known model\n" +
        "endpoints are always gated regardless.\n" +
        "Comma-separated substrings [empty = none]: ",
    )
  ).trim();
  spendAnswered = new Date().toISOString();
  spendPatterns = [
    ...new Set(
      spendAnswer
        .split(",")
        .map((p) => p.trim())
        .filter(Boolean),
    ),
  ];
  if (spendPatterns.length > 0)
    console.log(`  gating ${spendPatterns.length} pattern(s): ${spendPatterns.join(" · ")}`);
}
if (!domainName) {
  const avail = availableDomains(FRAMEWORK_DIR);
  console.error(
    "new: no domain given. Pass --domain <name>" +
      (avail.length ? ` (available: ${avail.join(", ")})` : "") +
      `\n  e.g. npm run install-project -- ${positional[0] ?? "../myapp"} --domain app`,
  );
  process.exit(1);
}
const DOMAIN = loadDomain(domainName, FRAMEWORK_DIR);
// CANONICALIZE ONCE, here. `--domain <old-name>` still resolves (the pack claims it via
// `formerNames`), but everything persisted or looked up afterwards must use the pack's CURRENT
// name: the project lock, the framework binding, the env for child steps, and the template lookup
// (`resolveProjectTemplate` reads domains/<name>/templates, so an old name would silently skip the
// pack's CLAUDE.md seed). Installing under an alias must not leave a clone bound to a name the
// pack no longer has.
domainName = resolvePackDir(domainName, FRAMEWORK_DIR);
// Propagate to the spawned child steps so they resolve the same domain (they also read the lock).
process.env.XENOMOON_DOMAIN = domainName;

// The framework-level install outputs (hooks/*.generated, learning scaffolds, their manifest) and
// the migration of an old pack copy. Nothing is copied from the pack: a session reads
// domains/<name>/plugin/ in place, and the domain is the project entry's own (step 2c, #146).
// A later project skips it: the install outputs are written once per install (#65).
if (!installed) {
  const { migration } = installCapabilities(FRAMEWORK_DIR, domainName);
  console.log(migrationLine(migration));
}

/** Run a child step, inheriting stdio so its output streams through. @param {string[]} args */
const node = (...args) => execFileSync("node", args, { stdio: "inherit" });

// 0-1d. Prepare the project: target + lock, starter, ignores, CLAUDE.md, library stubs, way of
//      working (./prepare-project.js).
prepareProject({ target, domainName, DOMAIN, waysOfWorking, frameworkDir: FRAMEWORK_DIR });

// 2. There is no "project of the install" (#65): no root projectDir is written. The project is
//    remembered in step 2c (the `projects` map) and the install registers itself in doctor (step 4).

// 2b. The domain is remembered in the project's own entry (step 2c, #146), never at the root; the
//     root `domain` an older install wrote stays readable as a fallback. First project only.
//     The root port is ALWAYS written: an absent port is not "the default" — it is two installs
//     silently resolving to the same one, and the server that starts first serving the other's UI.
const rootPatch =
  !installed && !DOMAIN.materializeIntoProject ? { port: Number(portAnswer) } : null;
if (rootPatch && listed) {
  const why = mergeInstallConfig(FRAMEWORK_DIR, rootPatch);
  if (why) refuse(why);
}

// 2c. The project's entry in the install's `projects` map (#65) — the first project under the
//     install's port, a later one under its own, with its own domain (#146), written together
//     with 2b's root port. A listed
//     folder keeps its entry untouched. The write re-checks name and port against the file as
//     it is now, so a run that took either meanwhile makes this one write nothing and exit 1.
if (!listed) {
  const why = addProjectEntry(
    FRAMEWORK_DIR,
    projectName,
    { dir: target, port: Number(portAnswer), domain: domainName },
    { includeRoot, patch: rootPatch ?? {} },
  );
  if (why) refuse(why);
  console.log(
    `new: project "${projectName}" (${domainName}) → ${target} on port ${portAnswer} (projects map).`,
  );
}
if (rootPatch) {
  const cfgFile = path.join(FRAMEWORK_DIR, ".xenomoon.json");
  console.log(`new: bound the install to port ${portAnswer} in ${cfgFile}.`);
}

// 2d. Bring the working branches level with the remote (../../lib/repo-sync.js): the checked-out
//     branch, main and develop of each repo are fast-forwarded; what cannot be is written to
//     <project>/.xenomoon/sync-hold.json for the owner to see before the agent starts.
for (const line of installSync(target)) console.log(`new: ${line}`);

// 3. Materialize the domain's per-project files: tools/ copied, library/ symlinked (if any).
node(path.join(here, "materialize.js"), target);

// 4. Health check — fails loudly if anything didn't land.
node(path.join(here, "doctor.js"), target);

// 5. Integrations — the remaining binary questions, same single pass (each answers y → the
//    existing setup script runs; anything else skips cleanly; the portal can enable them later).
//    Install-level, so a later project skips them.
if (rl && !installed) {
  for (const [id, blurb] of [
    [
      "hermes",
      "external researcher (Nous billing; real web search ALSO needs a search backend — a free Firecrawl key or the free ddgs package; setup walks you through it)",
    ],
    ["codex", "adversarial code reviewer (OpenAI/ChatGPT billing)"],
    ["kimi", "external coder over ACP (Moonshot billing)"],
  ]) {
    const a = (await rl.question(`Configure ${id} — ${blurb}? [y/N] `)).trim().toLowerCase();
    if (a === "y" || a === "yes") {
      try {
        // The project is passed explicitly: config.js would otherwise fall back to ../project.
        execFileSync("npm", ["run", `${id}:setup`, "--", target], { stdio: "inherit" });
      } catch {
        console.warn(`new: ${id}:setup failed — enable it later via ⚙ Settings.`);
      }
    }
  }
}

// 6. First-boot flag + consequential-action policy block, create-only (./prepare-project.js).
seedProjectSettings({ target, hasPolicyBlock, spendPatterns, spendAnswered, github: githubBlock });
rl?.close();

// The hub is the only entry point (plugin/library/verdicts/hub-is-the-only-entry-point.md).
console.log(
  `\nnew: done (project "${projectName}", domain "${domainName}", port ${portAnswer}). Start it through the hub:\n    cd ${FRAMEWORK_DIR} && npm run hub   # the hub opens every project of this install\nThe FIRST session runs the onboarding interview, then the UI asks the rest.`,
);
