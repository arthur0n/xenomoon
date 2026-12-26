#!/usr/bin/env node
/* global process */
// Called by the commit hook when the content being committed is not the content that passed (#110):
// `node flow-reject.mjs <repo dir> <issue> <fingerprint>` moves the issue's open flow task to Fix
// (not counted: no Codex review sent it, #217; already at Fix only the fingerprint is saved) and
// prints ONE line saying where the issue is now.
import { spawnSync } from "node:child_process";
import { readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** @typedef {import("../../ui/lib/types.js").Task} Task */

const NOT_MOVED = "flow-reject: nothing was moved:";

/** The framework modules this hook uses, found through FRAMEWORK_DIR (never the server config). */
async function framework() {
  const { FRAMEWORK_DIR } = await import("./project-policy.mjs");
  /** @param {...string} p */
  const load = (...p) => import(path.join(FRAMEWORK_DIR, "ui", ...p));
  const [flowTask, holds, machine, paths, settings, json, ws, sync, ref, gh] = await Promise.all([
    load("server", "features", "tasks", "flow-task.js"),
    load("server", "features", "tasks", "flow-task.holds.js"),
    load("server", "features", "tasks", "flow-machine.js"),
    load("lib", "project-paths.js"),
    load("lib", "project-settings.js"),
    load("lib", "json.js"),
    load("lib", "workspace.js"),
    load("lib", "repo-sync.js"),
    load("lib", "issue-ref.js"),
    load("lib", "github-context.js"),
  ]);
  const { fromLegacyTitle, WAITING_IDS, DONE } = machine;
  return {
    ...flowTask,
    flowHoldRefusal: holds.flowHoldRefusal,
    parseIssueRef: ref.parseIssueRef,
    resolveIssue: ref.resolveIssue,
    issueLabel: ref.issueLabel,
    ownListRepoNames: gh.ownListRepoNames,
    fromLegacyTitle,
    WAITING_IDS,
    DONE,
    ...paths,
    ...settings,
    ...json,
    ownerBoardDir: ws.ownerBoardDir,
    syncHoldFile: sync.syncHoldFile,
  };
}

/** Whole content to a sibling temp file, then one rename. @param {string} file @param {Task[]} list */
function writeAtomic(file, list) {
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  try {
    writeFileSync(tmp, JSON.stringify(list, null, 2) + "\n", { flag: "wx" });
    renameSync(tmp, file);
  } catch (e) {
    rmSync(tmp, { force: true });
    throw e;
  }
}

/**
 * Move the open flow task of `issue` in `projectDir` to Fix and store `fingerprint` in its
 * `flow.rejected`; at Fix already only the fingerprint is stored, with no move and no count (#217).
 * The same fingerprint again, no open flow task, or no move to Fix: nothing is written. Never throws.
 * @param {string} projectDir @param {string | number} issue @param {string} fingerprint @param {string} now
 * @returns {Promise<{ line: string, written: boolean }>}
 */
export async function flowReject(projectDir, issue, fingerprint, now) {
  /** @param {string} line @param {boolean} [written] */
  const out = (line, written = false) => ({ line, written });
  try {
    const fw = await framework();
    const asked = fw.parseIssueRef(issue)?.key;
    if (!asked) return out(`${NOT_MOVED} issue "${issue}" is not a number.`);
    if (typeof fingerprint !== "string" || !fingerprint.trim())
      return out(`${NOT_MOVED} the fingerprint is empty.`);
    if (!projectDir) return out(`${NOT_MOVED} no project was found (no .xenomoon folder).`);
    // The project's flow rules, as the store reads them (tasks-store.js projectRules): a
    // settings file or github block that cannot be read moves nothing, like a broken tasks file.
    // The owner's board: the workspace root's for a child repo (lenient, like the edit gate).
    const owner = fw.ownerBoardDir(projectDir, { lenient: true });
    let rules;
    try {
      rules = {
        noAgentPush: fw.readGithubSettings(projectDir)?.noAgentPush === true,
        // The install's sync hold (#151 row 13), read from the owner project as the task store
        // does: while it is there the refused commit moves nothing (setFlow refuses the move).
        syncHold: fw.syncHoldFile(projectDir, owner),
      };
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      return out(`${NOT_MOVED} the project settings cannot be read: ${why}`);
    }
    const file = fw.projectTasksFile(owner);
    let text;
    try {
      text = readFileSync(file, "utf8");
    } catch {
      return out(`${NOT_MOVED} no tasks file at ${file}.`);
    }
    /** @type {unknown} */
    let parsed;
    try {
      parsed = fw.parseJSON(text);
    } catch {
      parsed = null;
    }
    if (!Array.isArray(parsed))
      return out(`${NOT_MOVED} the tasks file ${file} is not a JSON list.`);
    const list = /** @type {Task[]} */ (parsed);
    // A repo key is read with the project's repos (#265).
    const found = fw.resolveIssue(asked, { board: list, repos: fw.ownListRepoNames(projectDir) }); // prettier-ignore
    if (!found.ok) return out(`${NOT_MOVED} ${found.error}`);
    const { key, task: open } = found;
    // setFlow would START a flow placed at Fix when none is open: that is not a refused commit.
    if (!open) return out(`${NOT_MOVED} ${fw.issueLabel(key)} has no open flow task.`);
    if (open.flow && open.flow.rejected === fingerprint)
      return out(fw.flowLine(open.flow, false, false, rules));
    // A waiting state belongs to the owner: a refused commit never takes the issue out of it.
    const current = open.flow ?? fw.fromLegacyTitle(open.title);
    if (current && (fw.WAITING_IDS.includes(current.at) || current.at === fw.DONE))
      return out(fw.flowLine(current, false, current.at === fw.DONE, rules));
    // Already at Fix: the repair goes on; a move Fix → Fix would count a round no review asked for.
    // The hold that refuses setFlow's move refuses this write too (same check, same line).
    if (current?.at === "fix") {
      const held = fw.flowHoldRefusal(key, true, "fix", rules);
      if (held) return out(held);
      const flow = { ...current, rejected: fingerprint };
      writeAtomic(
        file,
        list.map((t) => (t.id === open.id ? { ...t, flow } : t)),
      );
      return out(fw.flowLine(flow, false, false, rules), true);
    }
    const res = fw.setFlow(list, { op: "flow", issue: key, to: "fix" }, now, rules);
    if (res.list === list)
      return out(res.error ?? res.info ?? `${NOT_MOVED} ${fw.issueLabel(key)} was not moved.`);
    const next = res.list.map((t) =>
      t.id === open.id && t.flow ? { ...t, flow: { ...t.flow, rejected: fingerprint } } : t,
    );
    writeAtomic(file, next);
    return out(res.error ?? res.info ?? "", true);
  } catch (e) {
    return out(`${NOT_MOVED} ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** The repo's identity: the real path of its git common dir (one for the main checkout and every
 * worktree of it, another for an independent nested repo), or "" when git cannot tell. Every
 * `GIT_*` variable is dropped (as `walkStart` in ui/lib/project-settings.js does) so a GIT_DIR
 * set by the calling git hook cannot make both probes answer the same repo.
 * @param {string} dir */
function gitCommon(dir) {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")),
  );
  const r = spawnSync(
    "git",
    ["-C", dir, "rev-parse", "--path-format=absolute", "--git-common-dir"],
    { encoding: "utf8", env },
  );
  const common = r.status === 0 ? r.stdout.trim() : "";
  try {
    return common ? realpathSync(common) : "";
  } catch {
    return "";
  }
}

/** @returns {boolean} */
function runAsCli() {
  try {
    return realpathSync(process.argv[1] ?? "") === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

/** @param {string[]} args */
async function run(args) {
  const [repoDir, issue, fingerprint] = args;
  if (args.length !== 3 || !repoDir || !issue || !fingerprint)
    return `${NOT_MOVED} usage: flow-reject.mjs <repo dir> <issue number> <fingerprint>.`;
  const { resolveProjectDir, issueLabel } = await framework();
  const projectDir = resolveProjectDir(repoDir);
  if (!projectDir)
    return `${NOT_MOVED} no project was found from ${repoDir} (no .xenomoon folder).`;
  // A nested independent repo inside a project folder must not move the parent project's issue of
  // the same number: the project counts only when it is the commit's own repo. Compared by git
  // common dir, so a worktree of the project's repo is the same repo (#103).
  const projectRepo = gitCommon(projectDir);
  if (!projectRepo || projectRepo !== gitCommon(repoDir))
    return `${NOT_MOVED} the commit's repo is not the project's repo (the flow task of ${issueLabel(issue)} in ${projectDir} belongs to another repo).`;
  return (await flowReject(projectDir, issue, fingerprint, new Date().toISOString())).line;
}

if (runAsCli()) {
  run(process.argv.slice(2))
    .catch((e) => `${NOT_MOVED} ${e instanceof Error ? e.message : String(e)}`)
    .then((line) => {
      process.stdout.write(`${line.replace(/\s+/g, " ").trim()}\n`);
      process.exit(0);
    });
}
