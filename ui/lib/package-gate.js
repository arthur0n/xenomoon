/** The package gate of #179: does a dependency command run with no question because the approved
 * Design of the issue at Build names it? The ONE decision both gates call (the hub web gate
 * ui-control.js and the terminal hook consequential-gate.mjs), so they cannot answer differently.
 * The readers (git branch, package.json, board, way of working, checkout test) are injectable.
 * Node builtins and ui/lib only: the hook loads it by path. */
import { readFileSync } from "node:fs";
import path from "node:path";
import { depsIn } from "./consequential.js";
import { designAllowsInstall } from "./design-packages.js";
import { approvedBuildFlow, approvedBuildFlows, stepFlow, stepFlows } from "./board-read.js";
import { projectCheckoutOf, runGit } from "./framework-remote.js";
import { readWaysOfWorking } from "./ways-of-working.js";
import { issueOfBranch } from "./branch-issue.js";
import { issueLabel, parseIssueRef } from "./issue-ref.js";
import { ownListRepoNames } from "./github-context.js";
import { lexCommands, readShell } from "./shell-read.js";
import { folderAt, joinDir } from "./shell-read.cmd.js";
import { parseJSON } from "./json.js";

/** @typedef {import("./shell-read.js").Seg} Seg */
/** @typedef {import("./design-packages.js").PackageJson} PackageJson */
/** @typedef {import("./board-read.js").ApprovedBuild} ApprovedBuild */
/** @typedef {import("./board-read.js").StepFlow} StepFlow */
/** @typedef {{ allow: true } | { allow: false, why: string, external: string }} PackageVerdict */
/** What a gate does with a dependency command (packageDecision).
 * @typedef {{ verdict: "allow" } | { verdict: "deny" | "ask", message: string }} PackageDecision */
/** What the gate reads; each is replaceable in a test.
 * @typedef {object} PackageReaders
 * @property {(dir: string) => string | null} branch the branch checked out in `dir`, or null
 * @property {(dir: string) => PackageJson | null} packageJson the package.json of `dir`, or null
 * @property {(projectDir: string) => (dir: string) => boolean} inCheckout is `dir` a checkout of the project
 * @property {(projectDir: string, issue: string) => ApprovedBuild | null} approvedFlow
 * @property {(projectDir: string) => ApprovedBuild[]} approvedFlows
 * @property {(projectDir: string, issue: string) => StepFlow | null} stepFlow the open flow at Build or Fix
 * @property {(projectDir: string) => StepFlow[]} stepFlows every open flow at Build or Fix
 * @property {(projectDir: string) => string | null} pushToMain the main branch under push-to-main, else null
 * @property {(projectDir: string) => string[]} repos the project's repo names a branch's repo key may name (#265) */

/** The External text a refusal shows when no approved Design was found. */
export const NO_DESIGN = "no approved Design";

/** The default package.json reader of the gate: the object in `<dir>/package.json`, or null when
 * the file is absent, unreadable, not JSON, or a JSON scalar or array.
 * @param {string} dir @returns {PackageJson | null} */
export function readPackageJson(dir) {
  try {
    const got = parseJSON(readFileSync(path.join(dir, "package.json"), "utf8"));
    const ok = got && typeof got === "object" && !Array.isArray(got);
    return ok ? /** @type {PackageJson} */ (got) : null;
  } catch {
    return null;
  }
}

/** @type {PackageReaders} */
const REAL = {
  branch: (dir) => {
    const r = runGit(dir, ["symbolic-ref", "--short", "-q", "HEAD"]);
    return r.status === 0 && r.stdout.trim() ? r.stdout.trim() : null;
  },
  packageJson: readPackageJson,
  inCheckout: (projectDir) => projectCheckoutOf(projectDir),
  approvedFlow: approvedBuildFlow,
  approvedFlows: approvedBuildFlows,
  stepFlow,
  stepFlows,
  pushToMain: (projectDir) => {
    const ways = readWaysOfWorking(projectDir);
    return ways?.way === "push-to-main" ? ways.main : null;
  },
  // The repos that keep their own issue lists, as the resolver reads them (#265): none in a
  // workspace that shares one list, a one-repo project or a broken manifest, so a branch reads as before.
  repos: (projectDir) => ownListRepoNames(projectDir),
};

/** The issue the branch checked out in `dir` is named for (`issueOfBranch`, with the project's repo
 * names), or null. @param {string | null} branch @param {string} projectDir @param {PackageReaders} rd */
const branchIssue = (branch, projectDir, rd) =>
  branch ? issueOfBranch(branch, rd.repos(projectDir)) : null;

/** The refusal when the install folder's package.json cannot be read (#179). */
const PKG_UNREAD = "The package.json of the install folder could not be read.";

/** @param {string} why @param {string} [external] @returns {PackageVerdict} */
const refuse = (why, external = NO_DESIGN) => ({ allow: false, why, external });

/** Every dependency command of `cmd` with the folder it runs in (`folderAt` from `installDir`), or
 * why that cannot be read with certainty.
 * @param {string} cmd @param {string} installDir
 * @returns {{ sites: { seg: Seg, dir: string }[] } | { why: string }} */
function installSites(cmd, installDir) {
  let cmds;
  try {
    if (depsIn(readShell(cmd).subst)) return { why: "The install runs inside a substitution, so it cannot be read." }; // prettier-ignore
    cmds = lexCommands(cmd);
  } catch {
    return { why: "The command cannot be read." };
  }
  /** @type {{ seg: Seg, dir: string }[]} */ const sites = [];
  for (const [k, c] of cmds.entries()) {
    if (!depsIn([c.argv])) continue;
    if (c.via) return { why: "The install runs inside another command, so it cannot be read." };
    const f = folderAt(cmds, k);
    if (f.dir === null) return { why: `The install's folder cannot be read: ${f.why}.` };
    const dir = joinDir(installDir, f.dir);
    if (!path.isAbsolute(dir)) return { why: "The install's folder is not known." };
    sites.push({ seg: c.argv, dir: path.normalize(dir) });
  }
  return sites.length ? { sites } : { why: "The package change cannot be read." };
}

/** The approved Build the install folder's branch names: a branch named for an issue → that issue;
 * the main branch under push-to-main → the one issue at Build; else why none.
 * @param {string} dir @param {string} projectDir @param {PackageReaders} rd
 * @returns {{ build: ApprovedBuild } | { why: string, external?: string }} */
function buildOf(dir, projectDir, rd) {
  const branch = rd.branch(dir);
  if (!branch) return { why: "The install folder has no branch, so no issue is named." };
  const issue = branchIssue(branch, projectDir, rd);
  if (issue) {
    const build = rd.approvedFlow(projectDir, issue);
    // At Fix the Design is still the issue's: its External line is shown, the change still asks.
    const shown = rd.stepFlow(projectDir, issue)?.external;
    const external = shown === "" ? undefined : shown;
    return build ? { build } : { why: `Issue ${issueLabel(issue)} is not at Build with an approved Design.`, external }; // prettier-ignore
  }
  if (branch !== rd.pushToMain(projectDir))
    return { why: `The branch ${branch} is not named for an issue.` };
  const all = rd.approvedFlows(projectDir);
  const [one] = all;
  if (all.length === 1 && one) return { build: one };
  return {
    why: all.length
      ? `${all.length} issues are at Build with an approved Design, so ${branch} does not say which one.`
      : "No issue is at Build with an approved Design.",
  };
}

/**
 * May this dependency command run with no question? Every dependency command in it must run in a
 * checkout of the project, on a branch that names an issue at Build with an approved Design (or
 * main under push-to-main with exactly one), and make exactly the changes that Design's External
 * line names (`designAllowsInstall`, with the package.json of that folder).
 * @param {string} cmd the Bash command
 * @param {{ installDir: string, projectDir: string, readers?: Partial<PackageReaders> }} where
 * `installDir` the folder a bare command runs in; `projectDir` the main checkout (the board's folder)
 * @returns {PackageVerdict}
 */
export function packageGate(cmd, { installDir, projectDir, readers = {} }) {
  /** @type {PackageReaders} */ const rd = { ...REAL, ...readers };
  const got = installSites(cmd, installDir);
  if ("why" in got) return refuse(got.why);
  const inCheckout = rd.inCheckout(projectDir);
  for (const s of got.sites) {
    if (!projectDir || !inCheckout(s.dir))
      return refuse("The install folder is not a checkout of the project.");
    const b = buildOf(s.dir, projectDir, rd);
    if ("why" in b) return refuse(b.why, b.external);
    // Absent, unreadable or not JSON: no inventory to match against (a read one with no lists is empty).
    const pkg = rd.packageJson(s.dir);
    if (!pkg) return refuse(PKG_UNREAD, b.build.external);
    const m = designAllowsInstall(s.seg, b.build.external, pkg);
    if (!m.ok) return refuse(m.why, b.build.external);
  }
  return { allow: true };
}

/** Every open flow at Build or Fix the decision could draw on for the install folder (as buildOf):
 * a branch named for an issue → that issue's flow; the main branch under push-to-main → every one.
 * @param {string} dir @param {string} projectDir @param {PackageReaders} rd @returns {StepFlow[]} */
function flowsDrawn(dir, projectDir, rd) {
  const branch = rd.branch(dir);
  const issue = branchIssue(branch, projectDir, rd);
  if (issue) return [rd.stepFlow(projectDir, issue) ?? []].flat();
  if (!branch || branch !== rd.pushToMain(projectDir)) return [];
  return rd.stepFlows(projectDir);
}

/** The lines a package question shows, on the hub card, the terminal prompt and the wait card
 * (#179): the command, why it does not match and the Design's External line.
 * @param {string} cmd @param {{ why: string, external: string }} v @returns {string} */
export function packageShown(cmd, { why, external }) {
  return `Command: ${cmd}\nWhy it does not match: ${why}\nThe Design's External line: ${external || NO_DESIGN}`;
}

/** The tasks call a worker makes to open the owner's wait card for `cmd` run in `cwd` (#179).
 * @param {string | null | undefined} issue @param {string} cmd @param {string} cwd @returns {string} */
export function packageCardCall(issue, cmd, cwd) {
  const shown = issue && parseIssueRef(issue)?.repo ? JSON.stringify(issue) : (issue ?? "<N>");
  return `{ op: "flow", issue: ${shown}, to: "waiting-owner", package: { command: ${JSON.stringify(cmd)}, cwd: ${JSON.stringify(cwd)} } }`; // prettier-ignore
}

/** The refusal of a package change the owner already said No to (#179); no new card is offered. */
const OWNER_SAID_NO =
  "The owner said no to this command on the wait card, so it is refused. It is not asked again.";

/**
 * What both gates do with a dependency command (#179). One the approved Design names runs
 * (packageGate). Else the owner's answer on the wait card of the issue at that step decides: a
 * `packageYes` with this exact command and folder runs, a `packageNo` refuses. Else a worker is
 * refused with the tasks call that opens the card, and the main session is asked with the
 * command, why it does not match and the External line.
 * @param {string} cmd the Bash command
 * @param {{ installDir: string, projectDir: string, isSubagent: boolean, readers?: Partial<PackageReaders> }} where
 * as packageGate; `isSubagent` a worker (no prompt can reach the owner)
 * @returns {PackageDecision}
 */
export function packageDecision(cmd, { installDir, projectDir, isSubagent, readers = {} }) {
  /** @type {PackageReaders} */ const rd = { ...REAL, ...readers };
  const got = installSites(cmd, installDir);
  // Every folder the command installs in is looked at: a No on the flow of any of them counts.
  const dirs = "sites" in got ? [...new Set(got.sites.map((s) => s.dir))] : [installDir];
  const dir = dirs[0] ?? installDir;
  const all = projectDir ? dirs.flatMap((d) => flowsDrawn(d, projectDir, rd)) : [];
  const drawn = all.filter((f, i) => all.findIndex((o) => o.issue === f.issue) === i);
  // A Yes counts only on the one flow the decision resolves to.
  const step = drawn.length === 1 ? drawn[0] : undefined;
  /** @param {{ command: string, cwd: string } | undefined} a */
  const same = (a) => !!a && a.command === cmd && a.cwd === installDir;
  // The owner's No on any flow the decision could draw on wins, also over a Design match and a Yes.
  if (drawn.some((f) => same(f.packageNo))) return { verdict: "deny", message: OWNER_SAID_NO };
  const v = packageGate(cmd, { installDir, projectDir, readers: rd });
  if (v.allow || same(step?.packageYes)) return { verdict: "allow" };
  const shown = packageShown(cmd, v);
  if (!isSubagent)
    return { verdict: "ask", message: `A package change the approved Design does not name.\n${shown}\nYes runs it, No refuses it.` }; // prettier-ignore
  const call = packageCardCall(step?.issue ?? branchIssue(rd.branch(dir), projectDir, rd), cmd, installDir); // prettier-ignore
  return {
    verdict: "deny",
    message:
      `A package change the approved Design does not name, and a worker cannot ask here.\n${shown}\n` +
      `Ask the owner on the wait card with the tasks tool: ${call}. The owner's Yes lets exactly ` +
      "this command in this folder run while the issue stays at its step; No refuses it. To sync " +
      "to the COMMITTED lockfile use `--frozen-lockfile` or `npm ci`: those pass untouched.",
  };
}
