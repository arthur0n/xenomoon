// The project's board (tasks.json) read from a folder given by the caller: the owner board
// (`ownerBoardDir`) plus the tasks of an old child board it lacks. Read-only: it never renames or
// writes a board. The server's store (tasks-store.js) and the package gates (#179) read through it.
import { readFileSync } from "node:fs";
import { parseJSON } from "./json.js";
import { projectTasksFile } from "./project-paths.js";
import { ownerBoardDir } from "./workspace.js";
import { findOpenFlow, isOpenFlow } from "./flow-key.js";
import { parseIssueRef } from "./issue-ref.js";

/** @typedef {import("./types.js").Task} Task */
/** The package change the owner answered on the wait card (#179). @typedef {{ command: string, cwd: string }} PackageAnswer */
/** An open flow at Build with an approved Design, as the package gates read it.
 * @typedef {{ task: Task, issue: string, external: string, packageYes?: PackageAnswer, packageNo?: PackageAnswer }} ApprovedBuild */
/** An open flow at Build or Fix, as the package gates read the owner's answers (#179).
 * @typedef {ApprovedBuild & { at: string }} StepFlow */

/**
 * The board files of the project at `dir`: `owner`, the board the owner answers on (the workspace
 * root's when `dir` is a workspace child, else the project's); `legacy`, a child-bound session's
 * board from before the owner board moved to the workspace root, or null when it is the owner board
 * itself. Throws on an invalid workspace manifest (`ownerBoardDir`).
 * @param {string} dir @returns {{ owner: string, legacy: string | null }}
 */
export function boardFiles(dir) {
  const owner = projectTasksFile(ownerBoardDir(dir));
  const own = projectTasksFile(dir);
  return { owner, legacy: own === owner ? null : own };
}

/** The task list of one board file: an absent file is an empty list, a file that is there but
 * cannot be read or is not a JSON array is null (unreadable, #192).
 * @param {string} file @returns {Task[] | null} */
export function readBoardChecked(file) {
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch (err) {
    return /** @type {NodeJS.ErrnoException} */ (err).code === "ENOENT" ? [] : null;
  }
  try {
    const parsed = parseJSON(text);
    return Array.isArray(parsed) ? /** @type {Task[]} */ (parsed) : null;
  } catch {
    return null;
  }
}

/** The task list of one board file; an absent or corrupt file is an empty list.
 * @param {string} file @returns {Task[]} */
const readBoard = (file) => readBoardChecked(file) ?? [];

/** The owner board plus the tasks of the legacy board whose ids it lacks.
 * @param {Task[]} list @param {Task[]} legacy @returns {Task[]} */
export function mergeBoards(list, legacy) {
  const ids = new Set(list.map((t) => t.id));
  return [...list, ...legacy.filter((t) => !ids.has(t.id))];
}

/** True when every entry of a board is a plain object (a null or a number entry would throw on `t.id`).
 * @param {unknown[]} list */
const allObjects = (list) =>
  list.every((t) => typeof t === "object" && t !== null && !Array.isArray(t));

/** The board of the project at `dir`: the owner board plus the legacy board's tasks it lacks; an
 * absent or corrupt file reads as empty. Throws on an invalid workspace manifest.
 * @param {string} dir @returns {Task[]} */
export function readProjectBoard(dir) {
  const { owner, legacy } = boardFiles(dir);
  const list = readBoard(owner);
  return legacy ? mergeBoards(list, readBoard(legacy)) : list;
}

/** readProjectBoard that tells an unreadable board apart from an empty one (#192): `{ ok: false }`
 * when the owner board or the legacy board is there but cannot be read, or holds an entry that is
 * not an object; an absent file is empty. Throws on an invalid workspace manifest.
 * @param {string} dir @returns {{ ok: true, tasks: Task[] } | { ok: false }} */
export function readProjectBoardChecked(dir) {
  const { owner, legacy } = boardFiles(dir);
  const list = readBoardChecked(owner);
  const old = legacy ? readBoardChecked(legacy) : [];
  if (!list || !old || !allObjects(list) || !allObjects(old)) return { ok: false };
  return { ok: true, tasks: mergeBoards(list, old) };
}

/** The board for a gate: a missing, unreadable or unresolvable board is none (never a throw).
 * @param {string} projectDir @returns {Task[]} */
function gateBoard(projectDir) {
  try {
    const got = readProjectBoardChecked(projectDir);
    return got.ok ? got.tasks : [];
  } catch {
    return [];
  }
}

/** The gate's view of one flow task when it is open, at Build, with an approved Design; else null.
 * @param {Task | undefined} task @returns {ApprovedBuild | null} */
function approvedOf(task) {
  const flow = isOpenFlow(task) ? task?.flow : undefined;
  const design = flow?.at === "build" ? flow.design : undefined;
  if (!task || !flow || !design?.approvedAt) return null;
  return { task, issue: flow.issue, external: design.lines?.external ?? "", ...answersOf(flow) };
}

/** The owner's answers on a package wait card the flow holds (#179); none on an older task.
 * @param {import("./types.js").FlowState} flow
 * @returns {{ packageYes?: PackageAnswer, packageNo?: PackageAnswer }} */
function answersOf(flow) {
  return {
    ...(flow.packageYes ? { packageYes: flow.packageYes } : {}),
    ...(flow.packageNo ? { packageNo: flow.packageNo } : {}),
  };
}

/** The steps a package wait card returns to (#179). */
const PACKAGE_STEPS = new Set(["build", "fix"]);

/** The gate's view of one flow task when it is open at Build or Fix; `external` is its approved
 * Design's External line, "" with none. @param {Task | undefined} task @returns {StepFlow | null} */
function stepOf(task) {
  const flow = isOpenFlow(task) ? task?.flow : undefined;
  if (!task || !flow || !PACKAGE_STEPS.has(flow.at)) return null;
  const external = flow.design?.approvedAt ? (flow.design.lines?.external ?? "") : "";
  return { task, issue: flow.issue, at: flow.at, external, ...answersOf(flow) };
}

/** The open flow of `issue` when it is at Build or Fix (the steps a package wait card returns to,
 * #179), read from the board of `projectDir`; null when it is not, or the board is unreadable.
 * @param {string} projectDir @param {string | number} issue @returns {StepFlow | null} */
export function stepFlow(projectDir, issue) {
  const key = parseIssueRef(issue)?.key;
  return key ? stepOf(findOpenFlow(gateBoard(projectDir), key)) : null;
}

/** Every open flow at Build or Fix on the board of `projectDir`, in board order.
 * @param {string} projectDir @returns {StepFlow[]} */
export function stepFlows(projectDir) {
  return gateBoard(projectDir).flatMap((t) => stepOf(t) ?? []);
}

/** The open flow of `issue` when it is at Build with an approved Design, read from the board of
 * `projectDir` (the main checkout, resolved by the caller with `resolveProjectDir`); null when it
 * is not, or the board is missing or unreadable.
 * @param {string} projectDir @param {string | number} issue @returns {ApprovedBuild | null} */
export function approvedBuildFlow(projectDir, issue) {
  const key = parseIssueRef(issue)?.key;
  return key ? approvedOf(findOpenFlow(gateBoard(projectDir), key)) : null;
}

/** Every open flow at Build with an approved Design on the board of `projectDir`, in board order;
 * none when the board is missing or unreadable.
 * @param {string} projectDir @returns {ApprovedBuild[]} */
export function approvedBuildFlows(projectDir) {
  return gateBoard(projectDir).flatMap((t) => approvedOf(t) ?? []);
}
