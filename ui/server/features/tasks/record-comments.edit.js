// An outside client amend or replace (#294, F6, F7): the client library is read from main (git,
// never the working tree: the owner's folder may hold uncommitted record files), copied into a
// temp folder with the issue's stored records, changed there by the library action, and each
// changed record file is posted as its issue comment. No file in the repo folder is written; the
// temp folder is deleted, pass or fail.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs"; // prettier-ignore
import os from "node:os";
import path from "node:path";
import { findOpenFlow } from "../../../lib/flow-key.js";
import { parseIssueRef } from "../../../lib/issue-ref.js";
import { markedComments } from "../../cli/issuekit-record.comments.js";
import { CLIENT_LIBRARY_DIR } from "../library/project-library.js";
import { clientSources, recordBody, textSha } from "./record-comments.sources.js";
import { codeRepoOf, folderOf, notPosted, onIssue, realPostDeps, reportLine, saveComments, writeComment } from "./record-comments.js"; // prettier-ignore

/** @typedef {import("../../../lib/types.js").RecordComment} RecordComment */
/** @typedef {(dir: string, args: string[]) => { status: number, out: string }} GitFn */
/** @typedef {import("./record-comments.js").PostDeps & { git: GitFn, folderOf: (child: string | null) => string }} EditDeps */

/** @type {GitFn} */
const realGit = (dir, args) => {
  const r = spawnSync("git", ["-C", dir, ...args], { encoding: "utf8", timeout: 10_000, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } }); // prettier-ignore
  return { status: r.status ?? 1, out: r.stdout ?? "" };
};

/** The client library files on main of the repo at `dir` (origin's main when known, else the
 * local main), repo-relative path → text; or the refusal. @param {string} dir @param {GitFn} git
 * @returns {{ files: Map<string, string> } | { refused: string }} */
function libraryAtMain(dir, git) {
  const remote = "refs/remotes/origin/main";
  const ref = git(dir, ["rev-parse", "--verify", "--quiet", remote]).status === 0 ? remote : "refs/heads/main"; // prettier-ignore
  const ls = git(dir, ["ls-tree", "-r", "--name-only", ref, "--", CLIENT_LIBRARY_DIR]);
  if (ls.status !== 0) return { refused: `the client library on main of ${dir} cannot be read (git ls-tree ${ref})` }; // prettier-ignore
  /** @type {Map<string, string>} */
  const files = new Map();
  for (const rel of ls.out.split("\n").filter(Boolean)) {
    const show = git(dir, ["show", `${ref}:${rel}`]);
    if (show.status !== 0) return { refused: `${rel} on main of ${dir} cannot be read (git show)` };
    files.set(rel, show.out);
  }
  return { files };
}

/** Every file under `root`, path relative to `base` → text. @param {string} base @param {string} root */
function readTree(base, root) {
  /** @type {Map<string, string>} */
  const out = new Map();
  /** @param {string} dir */
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const full = path.join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else out.set(path.relative(base, full).split(path.sep).join("/"), readFileSync(full, "utf8"));
    }
  };
  walk(root);
  return out;
}

/** Write `text` at `rel` under `base`. @param {string} base @param {string} rel @param {string} text */
function put(base, rel, text) {
  const file = path.join(base, rel);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
}

/**
 * The record files `write` changes in a temp copy of the library on main plus the issue's stored
 * records of `child` (a replace may name one only held on the flow). An index or log file is no
 * record: never posted. The temp folder is deleted, pass or fail.
 * @param {Map<string, string>} files @param {{ path: string, text: string }[]} stored
 * @param {(root: string) => string[]} write @returns {[string, string][]}
 */
function changedFiles(files, stored, write) {
  const tmp = mkdtempSync(path.join(os.tmpdir(), "xeno-record-edit-"));
  try {
    for (const [rel, text] of files) put(tmp, rel, text);
    for (const s of stored) if (!files.has(s.path)) put(tmp, s.path, s.text);
    const root = path.join(tmp, CLIENT_LIBRARY_DIR);
    mkdirSync(root, { recursive: true });
    const before = readTree(tmp, root);
    write(root);
    return [...readTree(tmp, root)].filter(([rel, text]) => before.get(rel) !== text && !/\/(index|log)\.md$/.test(rel)); // prettier-ignore
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

/**
 * The library tool's outside client amend or replace. `write` runs the action on a library root.
 * @param {{ issue?: string | number, repo?: string }} input @param {(root: string) => string[]} write
 * @param {EditDeps} [deps] @returns {{ text: string } | { refused: string }}
 */
export function editRecordOutside(input, write, deps) {
  const d = deps ?? { ...realPostDeps(), git: realGit, folderOf };
  const issue = parseIssueRef(input.issue ?? "")?.key;
  const flow = issue ? findOpenFlow(d.readTasks(), issue)?.flow : undefined;
  if (!issue || !flow)
    return { refused: "in a project built outside the hub a client amend or replace needs `issue`, the issue the change belongs to, with its flow open: its builder gets the new text as an issue comment" }; // prettier-ignore
  const child = input.repo ?? null;
  const copy = libraryAtMain(d.folderOf(child), d.git);
  if ("refused" in copy) return copy;
  const got = clientSources(flow, issue);
  if ("refused" in got) return got;
  const changed = changedFiles(
    copy.files,
    got.sources.filter((s) => s.child === child),
    write,
  );
  if (!changed.length) return { text: "Nothing changed: no record comment posted." };
  return postEdits(issue, flow.recordComments ?? [], child, changed, d);
}

/**
 * Post each changed record file as its issue comment (an earlier edit comment of the same repo and
 * path is replaced) and save them on the flow as edits.
 * @param {string} issue @param {RecordComment[]} saved @param {string | null} child
 * @param {[string, string][]} changed @param {EditDeps} d @returns {{ text: string } | { refused: string }}
 */
function postEdits(issue, saved, child, changed, d) {
  const code = codeRepoOf(d, child);
  if ("error" in code) return { refused: notPosted(issue, [code.error]) };
  const at = d.target(issue);
  if ("error" in at) return { refused: notPosted(issue, [at.error]) };
  const found = markedComments(at.repo, at.number, d.gh);
  if ("error" in found) return { refused: notPosted(issue, [found.error]) };
  /** @type {RecordComment[]} */
  const next = [];
  /** @type {string[]} */
  const failed = [];
  for (const [rel, text] of changed) {
    const id = saved.find((c) => c.edit && c.repo === code.repo && c.path === rel)?.id ?? onIssue(found, code.repo, rel); // prettier-ignore
    const res = writeComment(at, id, recordBody(code.repo, rel, text), d.gh);
    if ("error" in res) failed.push(`${rel}: ${res.error}`);
    else next.push({ repo: code.repo, ...(child ? { child } : {}), path: rel, id: res.id, sha: textSha(text), edit: true }); // prettier-ignore
  }
  // The ones posted are kept, so a rerun updates the same comments; any failure refuses (#294).
  const unsaved = saveComments(issue, next, d);
  if (unsaved) return { refused: unsaved };
  const posted = reportLine(issue, next, []);
  if (!failed.length) return { text: posted };
  const again = `Not posted: ${failed.join("; ")}. Run the same amend or replace again: its new text exists only in this action, and the comments already posted are updated, not doubled.`; // prettier-ignore
  return { refused: [posted, again].filter(Boolean).join("\n") };
}
