// The store's side of an outside landing (#191): the OutsideCheck the tasks op "flow" asks (handed
// in once by the landing code through useOutsideCheck; none → the move is refused) and the reader of
// the held client records at the landed ref that guards Proof → Done.
import { spawnSync } from "node:child_process";
import { CLIENT_LIBRARY_DIR } from "../library/project-library.js";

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

/**
 * The held client records of an outside flow (`kind/slug`) whose file is not in the landed commit:
 * `<sha>:docs/library/<kind>/<slug>.md` (CLIENT_LIBRARY_DIR, the client library's place inside a
 * repository) in `outside.repo`, asked of git whether an issue worktree exists or not.
 * @param {FlowState} state @param {{ hasObject?: HasObject }} [deps]
 * @returns {string[]}
 */
export function heldMissingAtRef(state, deps = {}) {
  const held = (state.held ?? []).map((h) => `${h.kind}/${h.slug}`);
  const at = state.outside;
  if (!held.length || !at) return held;
  const has = deps.hasObject ?? gitHas;
  return held.filter((id) => !has(at.repo, `${at.sha}:${CLIENT_LIBRARY_DIR}/${id}.md`));
}
