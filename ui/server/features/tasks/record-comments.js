// Each client record of an issue built outside the hub gets its own issue comment (#294): the
// repo, the file path and the full text, so the outside builder commits it with the code. Posted
// at each hold, each Design approval, each landing sweep and before Done, for every record with
// no comment yet (an older flow too: its list starts empty). A comment is found again by the repo
// and path of its mark, so a lost receipt never makes a second comment. A record that left the
// issue gets its comment withdrawn. Only in a project built outside the hub: a hub-built project
// posts nothing (F8). The flow keeps the list (FlowState.recordComments).
import { loadWorkspace } from "../../../lib/workspace.js";
import { libraryMarkOf } from "../../../lib/issue-texts.js";
import { isOpenFlow, findOpenFlow } from "../../../lib/flow-key.js";
import { issueLabel, parseIssueRef } from "../../../lib/issue-ref.js";
import { readBuildOutside } from "../../../lib/project-settings.js";
import { PROJECT_DIR } from "../../core/config.js";
import { appendComment } from "../../cli/issuekit-record.js";
import { markedComments, patch } from "../../cli/issuekit-record.comments.js";
import { run as realRun, verbRepos } from "../../cli/issuekit-lib.js";
import { PUBLISH_TIMEOUT_MS, issueTarget } from "./design-publish.js";
import { readTasks, writeFlowRecord } from "./tasks-store.js";
import { clientSources, commentOf, isPosted, mergeComments, recordBody, sameSlot, withdrawnBody } from "./record-comments.sources.js"; // prettier-ignore

/** @typedef {import("../../../lib/types.js").Task} Task */
/** @typedef {import("../../../lib/types.js").FlowState} FlowState */
/** @typedef {import("../../../lib/types.js").RecordComment} RecordComment */
/** @typedef {import("../../cli/issuekit-record.comments.js").GhFn} GhFn */
/** @typedef {import("./record-comments.sources.js").RecordSource} RecordSource */
/**
 * @typedef {{ readTasks: () => Task[],
 *   writeFlow: (issue: string, fn: (flow: FlowState) => { state?: FlowState, error?: string }) => { state: FlowState } | { error: string },
 *   buildOutside: () => boolean,
 *   target: (issue: string) => { repo: string, number: string } | { error: string },
 *   codeRepo: (child: string | null) => string, gh: GhFn }} PostDeps
 */

/** The folder of workspace child `name`, else the project folder. @param {string | null} name */
export function folderOf(name) {
  if (!name) return PROJECT_DIR;
  try {
    return loadWorkspace(PROJECT_DIR)?.repos.find((r) => r.name === name)?.dir ?? PROJECT_DIR;
  } catch {
    return PROJECT_DIR;
  }
}

/** The real seams: the store's board and flow writer, the project's settings, gh with the
 * publication timeout, the issue's repo (`issueTarget`) and the code repo of a folder (`verbRepos`).
 * @returns {PostDeps} */
export function realPostDeps() {
  /** @type {typeof realRun} */
  const run = (cmd, args, opts) => realRun(cmd, args, { ...opts, timeout: PUBLISH_TIMEOUT_MS });
  return {
    readTasks,
    writeFlow: writeFlowRecord,
    buildOutside: () => readBuildOutside(PROJECT_DIR),
    target: (issue) => issueTarget(PROJECT_DIR, issue, run),
    codeRepo: (child) => verbRepos({}, folderOf(child), "record", null).code,
    gh: (args, opts) => run("gh", args, opts),
  };
}

/** The id of the oldest library comment on the issue for `repo` and `path`, if any.
 * @param {{ id: string, kind: string, body: string | null }[]} found @param {string} repo @param {string} path */
export function onIssue(found, repo, path) {
  return found.find((c) => {
    const m = c.kind === "library" ? libraryMarkOf(c.body) : null;
    return m?.repo === repo && m.path === path;
  })?.id;
}

/** PATCH comment `id` with `body`, else (no id, or it was deleted) POST a new library comment.
 * @param {{ repo: string, number: string }} at @param {string | undefined} id @param {string} body
 * @param {GhFn} gh @returns {{ id: string } | { error: string }} */
export function writeComment(at, id, body, gh) {
  if (id) {
    const p = patch(at.repo, id, JSON.stringify({ body }), gh);
    if (!("missing" in p)) return p;
  }
  return appendComment({ repo: at.repo, issue: at.number, kind: "library", body }, gh);
}

/** The code repo of `child`, or the error. @param {PostDeps} deps @param {string | null} child
 * @returns {{ repo: string } | { error: string }} */
export function codeRepoOf(deps, child) {
  try {
    return { repo: deps.codeRepo(child) };
  } catch (e) {
    return { error: `the code repo is not known (${e instanceof Error ? e.message : String(e)})` };
  }
}

/** The line of comments not written now: the hub tries again. @param {string} issue @param {string[]} why */
export const notPosted = (issue, why) =>
  `Record comments of ${issueLabel(issue)} not posted: ${why.join("; ")}. The hub tries again at each landing sweep and before Done.`; // prettier-ignore

/**
 * Post the comment of each source with none yet (or with an older text), and withdraw the comment
 * of each record that left the issue; save what was written on the flow. One gh read of the
 * issue's comments, only when something is to write: a quiet call makes no gh call.
 * @param {string} issue @param {FlowState} flow @param {RecordSource[]} sources @param {PostDeps} deps
 * @returns {string | null} the result line, null when nothing was to write
 */
function postSources(issue, flow, sources, deps) {
  const saved = flow.recordComments ?? [];
  const todo = sources.filter((s) => !isPosted(saved, s));
  const gone = saved.filter((c) => !c.edit && !c.withdrawn && !sources.some((s) => sameSlot(c, s))); // prettier-ignore
  if (!todo.length && !gone.length) return null;
  const at = deps.target(issue);
  if ("error" in at) return notPosted(issue, [at.error]);
  const found = markedComments(at.repo, at.number, deps.gh);
  if ("error" in found) return notPosted(issue, [found.error]);
  /** @type {RecordComment[]} */
  const next = [];
  /** @type {string[]} */
  const failed = [];
  for (const s of todo) {
    const code = codeRepoOf(deps, s.child);
    if ("error" in code) {
      failed.push(`${s.path}: ${code.error}`);
      continue;
    }
    const id = commentOf(saved, s)?.id ?? onIssue(found, code.repo, s.path);
    const res = writeComment(at, id, recordBody(code.repo, s.path, s.text), deps.gh);
    if ("error" in res) failed.push(`${s.path}: ${res.error}`);
    else next.push({ repo: code.repo, ...(s.child ? { child: s.child } : {}), path: s.path, id: res.id, sha: s.sha }); // prettier-ignore
  }
  const twins = withdrawAll(at, gone, saved, deps.gh, { next, failed });
  return saveComments(issue, [...next, ...twins], deps) ?? reportLine(issue, next, failed);
}

/**
 * Withdraw the comment of each record in `gone`. Every other saved entry on the same comment (an
 * amend or replace that reused it) is withdrawn with it, so one comment has one state (#294).
 * @param {{ repo: string, number: string }} at @param {RecordComment[]} gone @param {RecordComment[]} saved
 * @param {GhFn} gh @param {{ next: RecordComment[], failed: string[] }} out
 * @returns {RecordComment[]} the other entries on the withdrawn comments, now withdrawn
 */
function withdrawAll(at, gone, saved, gh, out) {
  /** @type {RecordComment[]} */
  const twins = [];
  for (const c of gone) {
    const res = writeComment(at, c.id, withdrawnBody(c.repo, c.path), gh);
    if ("error" in res) {
      out.failed.push(`${c.path} (withdraw): ${res.error}`);
      continue;
    }
    out.next.push({ ...c, id: res.id, withdrawn: true });
    for (const t of saved) if (t !== c && t.id === c.id && !t.withdrawn) twins.push({ ...t, id: res.id, withdrawn: true }); // prettier-ignore
  }
  return twins;
}

/** Save `next` on the open flow of `issue`; the error line, or null. @param {string} issue
 * @param {RecordComment[]} next @param {PostDeps} deps @returns {string | null} */
export function saveComments(issue, next, deps) {
  if (!next.length) return null;
  const w = deps.writeFlow(issue, (f) => ({ state: { ...f, recordComments: mergeComments(f.recordComments ?? [], next) } })); // prettier-ignore
  return "error" in w ? notPosted(issue, [`the comments were written but the board did not save them (${w.error})`]) : null; // prettier-ignore
}

/** @param {string} issue @param {RecordComment[]} next @param {string[]} failed */
export function reportLine(issue, next, failed) {
  const done = next.map((c) => `${c.withdrawn ? "withdrawn" : "posted"} ${c.repo} ${c.path}`);
  const head = done.length ? `Record comments of ${issueLabel(issue)}: ${done.join(", ")}.` : "";
  return [head, failed.length ? notPosted(issue, failed) : ""].filter(Boolean).join("\n");
}

/**
 * Post the comment of every client record of the open flow of `raw` that has none yet. Nothing
 * in a hub-built project, for an issue with no open flow, or when its records are all posted.
 * Never throws. @param {string | number} raw @param {PostDeps} [deps]
 * @returns {string | null} the result line, null when nothing was written or due
 */
export function postRecordComments(raw, deps) {
  try {
    const d = deps ?? realPostDeps();
    if (!d.buildOutside()) return null;
    const issue = parseIssueRef(raw)?.key;
    const flow = issue ? findOpenFlow(d.readTasks(), issue)?.flow : undefined;
    if (!issue || !flow) return null;
    const got = clientSources(flow, issue);
    if ("refused" in got) return `Record comments of ${issueLabel(issue)}: ${got.refused}.`;
    return postSources(issue, flow, got.sources, d);
  } catch (e) {
    return `Record comments not posted: ${e instanceof Error ? e.message : String(e)}`;
  }
}

/** The landing sweep's part (#294): `postRecordComments` for every open flow, older ones too.
 * @param {PostDeps} [deps] @returns {string[]} the result lines */
export function postAllRecordComments(deps) {
  const d = deps ?? realPostDeps();
  if (!d.buildOutside()) return [];
  const issues = d.readTasks().flatMap((t) => (isOpenFlow(t) && t.flow ? [t.flow.issue] : []));
  return issues.flatMap((issue) => postRecordComments(issue, d) ?? []);
}
