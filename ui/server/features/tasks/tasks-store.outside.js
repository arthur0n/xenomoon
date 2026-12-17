// The store's side of an outside landing (#191): the OutsideCheck the tasks op "flow" asks (handed
// in once by the landing code through useOutsideCheck; none → the move is refused) and the reader of
// the held client records at the landed ref that guards Proof → Done.
import { spawnSync } from "node:child_process";
import path from "node:path";
import { PROJECT_DIR } from "../../core/config.js";
import { loadWorkspace } from "../../../lib/workspace.js";
import { CLIENT_LIBRARY_DIR } from "../library/project-library.js";
import { outsideList } from "./flow-task.outside.js";

/** @typedef {import("../../../lib/types.js").FlowState} FlowState */
/** @typedef {import("./flow-task.outside.js").OutsideCheck} OutsideCheck */

/** @type {OutsideCheck | undefined} */
let outsideCheck;

/** Hands in the check op "flow" asks for a move into Proof by an outside landing (Plan, Build or
 * Ready, not published → Proof). Called once by the code that reads the landings; until then the
 * move is refused (flow-task.outside.js NO_OUTSIDE_CHECK). @param {OutsideCheck | undefined} fn */
export function useOutsideCheck(fn) {
  outsideCheck = fn;
}

/** The check handed in, if any. @returns {OutsideCheck | undefined} */
export const currentOutsideCheck = () => outsideCheck;

/** Whether `git cat-file -e <spec>` finds the object in `repo`. @typedef {(repo: string, spec: string) => boolean} HasObject */

/** @type {HasObject} */
const gitHas = (repo, spec) =>
  spawnSync("git", ["-C", repo, "cat-file", "-e", spec], {
    stdio: "ignore",
    timeout: 10_000,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  }).status === 0;

/** The project's workspace children, none for no workspace or a broken manifest.
 * @returns {{ name: string, dir: string }[]} */
const children = () => {
  try {
    return loadWorkspace(PROJECT_DIR)?.repos ?? [];
  } catch {
    return [];
  }
};

/** The folder of the workspace child named `name`, or null. @param {string} name @returns {string | null} */
const childDir = (name) => children().find((r) => r.name === name)?.dir ?? null;

/**
 * The held client records of an outside flow (`kind/slug`) whose file is not in the landed commit:
 * `<sha>:docs/library/<kind>/<slug>.md` (CLIENT_LIBRARY_DIR, the client library's place inside a
 * repository), asked of git whether an issue worktree exists or not. Per repo (#198): a record held
 * for a workspace child (`repo`) is looked for in that child's commit only; one without `repo` in
 * every landed commit until found. Under 2 workspace repos a record's `repo` is ignored.
 * @param {FlowState} state
 * @param {{ hasObject?: HasObject, dirOf?: (name: string) => string | null, repoCount?: () => number }} [deps]
 * @returns {string[]}
 */
export function heldMissingAtRef(state, deps = {}) {
  const held = state.held ?? [];
  const landed = outsideList(state);
  const ids = held.map((h) => `${h.kind}/${h.slug}`);
  if (!held.length || !landed.length) return ids;
  const has = deps.hasObject ?? gitHas;
  const dirOf = deps.dirOf ?? childDir;
  // Two landed commits are two repos even when the manifest cannot be read any more (then: missing).
  const perRepo = landed.length > 1 || (deps.repoCount ?? (() => children().length))() > 1;
  return held
    .filter((h) => {
      const repo = perRepo ? h.repo : undefined;
      const dir = repo ? dirOf(repo) : null;
      const where = repo ? landed.filter((o) => dir !== null && path.resolve(o.repo) === path.resolve(dir)) : landed; // prettier-ignore
      return !where.some((o) => has(o.repo, `${o.sha}:${CLIENT_LIBRARY_DIR}/${h.kind}/${h.slug}.md`)); // prettier-ignore
    })
    .map((h) => `${h.kind}/${h.slug}`);
}
