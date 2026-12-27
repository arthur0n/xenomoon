// The client records of an issue as an outside builder gets them (#294): each stored record's
// file path and full text (land's one source list and renderer), the comment text that carries
// it, and which saved comment speaks for it. Pure: no gh, no git, no board.
import { createHash } from "node:crypto";
import { libraryMark } from "../../../lib/issue-texts.js";
import { comparable } from "../library/land.compare.js";
import { landSources, rendered, storedTwice } from "../library/land.js";
import { CLIENT_LIBRARY_DIR } from "../library/project-library.js";
import { RecordRefusal } from "../library/safe-path.js";

/** @typedef {import("../../../lib/types.js").FlowState} FlowState */
/** @typedef {import("../../../lib/types.js").RecordComment} RecordComment */
/** One client record as the builder gets it: `child` the workspace child it names, or null.
 * @typedef {{ child: string | null, path: string, text: string, sha: string }} RecordSource */

/** sha256 of a record text without its `generated` stamp (it differs on every render).
 * @param {string} text */
export const textSha = (text) => createHash("sha256").update(comparable(text)).digest("hex");

/** The repo-relative file of a record id `kind/slug`. @param {string} id */
export const recordPath = (id) => `${CLIENT_LIBRARY_DIR}/${id}.md`;

/**
 * Every stored client record of the flow (`landSources`) with its path and the text land writes,
 * or the refusal: two records of one name in one repo (land's own refusal, F11), or a record that
 * cannot be written. Nothing is posted on a refusal.
 * @param {FlowState} flow @param {string} issue
 * @returns {{ sources: RecordSource[] } | { refused: string }}
 */
export function clientSources(flow, issue) {
  /** @type {RecordSource[]} */
  const sources = [];
  for (const r of landSources(flow, issue).filter((x) => x.audience === "client")) {
    const child = r.repo ?? null;
    const path = recordPath(r.id);
    if (sources.some((s) => s.child === child && s.path === path))
      return { refused: `${storedTwice(issue, r.id)}; no record comment was posted` };
    try {
      const text = rendered(r, issue);
      sources.push({ child, path, text, sha: textSha(text) });
    } catch (e) {
      if (!(e instanceof RecordRefusal)) throw e;
      return { refused: `${r.id}: ${e.message}; no record comment was posted` };
    }
  }
  return { sources };
}

/** Whether saved comment `c` and source `s` are the same record slot (its child and path).
 * @param {RecordComment} c @param {{ child: string | null, path: string }} s */
export const sameSlot = (c, s) => !c.edit && (c.child ?? null) === s.child && c.path === s.path;

/** The saved comment of source `s`, if any. @param {RecordComment[]} saved @param {RecordSource} s */
export const commentOf = (saved, s) => saved.find((c) => sameSlot(c, s));

/** Whether source `s` has its comment on the issue with its current text, not withdrawn.
 * @param {RecordComment[]} saved @param {RecordSource} s */
export function isPosted(saved, s) {
  const c = commentOf(saved, s);
  return !!c && !c.withdrawn && c.sha === s.sha;
}

/** The comment of one record: its mark (repo and path), then the repo, the path and the full text.
 * @param {string} repo owner/name @param {string} path @param {string} text */
export function recordBody(repo, path, text) {
  // The fence is one backtick longer than the longest run in the text (at least four), so a fence
  // inside the record never closes it.
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length));
  const fence = "`".repeat(Math.max(4, longest + 1));
  return [
    libraryMark(repo, path),
    "**Client library record** for the builder's commit.",
    "",
    `- **Repo:** ${repo}`,
    `- **Path:** \`${path}\``,
    "",
    "Write this file at this path in this repo, in the same commit as the code:",
    "",
    `${fence}markdown`,
    text.replace(/\n+$/, ""),
    fence,
  ].join("\n");
}

/** The comment of a record that left the issue. @param {string} repo @param {string} path */
export function withdrawnBody(repo, path) {
  return [
    libraryMark(repo, path),
    "**Client library record withdrawn.**",
    "",
    `- **Repo:** ${repo}`,
    `- **Path:** \`${path}\``,
    "",
    "This record is no longer part of the issue: do not commit it.",
  ].join("\n");
}

/** The saved list with `next` put in: one entry per slot (an edit's slot is its repo and path).
 * @param {RecordComment[]} saved @param {RecordComment[]} next @returns {RecordComment[]} */
export function mergeComments(saved, next) {
  const key = (/** @type {RecordComment} */ c) => (c.edit ? `e\u0000${c.repo}\u0000${c.path}` : `s\u0000${c.child ?? ""}\u0000${c.path}`); // prettier-ignore
  const keys = new Set(next.map(key));
  return [...saved.filter((c) => !keys.has(key(c))), ...next];
}
