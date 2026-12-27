// The store's side of an outside landing (#191): the OutsideCheck the tasks op "flow" asks (handed
// in once by the landing code through useOutsideCheck; none → the move is refused) and the reader of
// the held client records at the landed ref that guards Proof → Done; in a project built outside
// the hub, the reader of the record comments instead (#294, recordsMissingAtRef).
import { spawnSync } from "node:child_process";
import path from "node:path";
import { PROJECT_DIR } from "../../core/config.js";
import { loadWorkspace } from "../../../lib/workspace.js";
import { CLIENT_LIBRARY_DIR } from "../library/project-library.js";
import { outsideList } from "./flow-task.outside.js";
import { clientSources, isPosted } from "./record-comments.sources.js";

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
  const held = (state.held ?? []).map((h) => ({ child: h.repo ?? null, path: `${CLIENT_LIBRARY_DIR}/${h.kind}/${h.slug}.md`, name: `${h.kind}/${h.slug}` })); // prettier-ignore
  return notAtRef(state, held, deps);
}

/** @typedef {{ hasObject?: HasObject, dirOf?: (name: string) => string | null, repoCount?: () => number }} RefDeps */

/**
 * The names of `files` that are not in the landed commit: `<sha>:<path>`, per repo (#198): a file
 * for a workspace child (`child`) is looked for in that child's commit only; one without in every
 * landed commit until found. Under 2 workspace repos `child` is ignored. All of them with no landing.
 * @param {FlowState} state @param {{ child: string | null, path: string, name: string }[]} files
 * @param {RefDeps} deps @returns {string[]}
 */
function notAtRef(state, files, deps) {
  const landed = outsideList(state);
  if (!files.length || !landed.length) return files.map((f) => f.name);
  const has = deps.hasObject ?? gitHas;
  const dirOf = deps.dirOf ?? childDir;
  // Two landed commits are two repos even when the manifest cannot be read any more (then: missing).
  const perRepo = landed.length > 1 || (deps.repoCount ?? (() => children().length))() > 1;
  return files
    .filter((f) => {
      const repo = perRepo ? f.child : null;
      const dir = repo ? dirOf(repo) : null;
      const where = repo ? landed.filter((o) => dir !== null && path.resolve(o.repo) === path.resolve(dir)) : landed; // prettier-ignore
      return !where.some((o) => has(o.repo, `${o.sha}:${f.path}`));
    })
    .map((f) => f.name);
}

/**
 * Done's records check in a project built outside the hub (#294): `unposted`, each client record
 * of the flow whose comment is not on the issue yet with its current text (not the builder's
 * fault: Done waits, F1); `missing`, each record comment on the issue, not withdrawn, whose file is
 * not in the landed commit of ITS repo (F5), never another repo's; `unresolved`, each one whose
 * repo cannot be matched to exactly one landed commit (Done refuses: never a silent pass). A
 * record that was never given is never missing.
 * @param {FlowState} state @param {RefDeps} [deps]
 * @returns {{ missing: string[], unposted: string[], unresolved: string[] }}
 */
export function recordsMissingAtRef(state, deps = {}) {
  const got = clientSources(state, state.issue);
  if ("refused" in got) return { missing: [], unposted: [got.refused], unresolved: [] };
  const saved = state.recordComments ?? [];
  const unposted = got.sources.filter((s) => !isPosted(saved, s)).map((s) => s.path);
  const landed = outsideList(state);
  const has = deps.hasObject ?? gitHas;
  /** @type {{ missing: string[], unposted: string[], unresolved: string[] }} */
  const out = { missing: [], unposted, unresolved: [] };
  for (const c of saved.filter((x) => !x.withdrawn)) {
    const name = `${c.path} (${c.repo})`;
    const o = landingOf(c, landed, deps);
    if (!o) out.unresolved.push(name);
    else if (!has(o.repo, `${o.sha}:${c.path}`)) out.missing.push(name);
  }
  return out;
}

/**
 * The one landed commit of the repo a record comment names: in a project of one repo with one
 * landing, that landing; else the landing of its workspace child (`child`), when exactly one
 * matches. Null when it cannot be told (no child with 2+ repos, an unknown child, no landing of
 * its repo). @param {import("../../../lib/types.js").RecordComment} c
 * @param {import("../../../lib/types.js").OutsideLanding[]} landed @param {RefDeps} deps
 */
function landingOf(c, landed, deps) {
  const repos = (deps.repoCount ?? (() => children().length))();
  if (landed.length === 1 && repos <= 1) return landed[0] ?? null;
  const dir = c.child ? (deps.dirOf ?? childDir)(c.child) : null;
  const hits = dir === null ? [] : landed.filter((o) => path.resolve(o.repo) === path.resolve(dir));
  return hits.length === 1 ? (hits[0] ?? null) : null;
}
