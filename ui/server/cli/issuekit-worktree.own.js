// The next real issue takes the changes of the repo's own folder along (#334, slice 3): the listed
// files (ui/lib/own-folder-changes.js) that git says changed in the main checkout are saved as a
// copy, a commit on the main checkout's HEAD kept under refs/xenomoon/own-folder/ in the repo's
// git (never pushed: only branches and tags are), and git merges that copy into the issue's
// folder. On a conflict git refuses the commit until it is settled. The main checkout keeps its
// files until the issue has landed with them (issuekit cleanup). Built outside the hub, the issue
// gets the changes in a comment instead.
import { spawnSync } from "node:child_process";
import { unlinkSync } from "node:fs";
import path from "node:path";
import { giveBack, readOwnState, untaken, updateOwnState } from "../../lib/own-folder-changes.js"; // prettier-ignore
import { findWorkspace, workspaceChild } from "../../lib/workspace.js";

/** @typedef {{ status: number, out: string, err: string }} GitResult */

/** Raw git in `dir`, with extra environment. @param {string} dir @param {string[]} args
 * @param {Record<string, string>} [env] @returns {GitResult} */
function git(dir, args, env = {}) {
  const r = spawnSync("git", args, { cwd: dir, encoding: "utf8", env: { ...process.env, ...env } });
  return { status: r.status ?? 1, out: r.stdout ?? "", err: (r.stderr ?? "").trim() };
}

/** The project folder whose state lists the changes, and the repo's workspace name.
 * @param {string} main @returns {{ projectDir: string, repo: string | undefined }} */
export function ownProjectOf(main) {
  const ws = findWorkspace(main);
  const child = ws ? workspaceChild(ws, main) : null;
  return ws && child ? { projectDir: ws.root, repo: child.name } : { projectDir: main, repo: undefined }; // prettier-ignore
}

/** The listed files that git says changed in `main` (untracked ones one by one).
 * @param {string} main @param {string[]} files @returns {string[]} */
export function changedPaths(main, files) {
  if (!files.length) return [];
  const r = git(main, ["status", "--porcelain=v1", "-z", "--untracked-files=all", "--no-renames", "--", ...files]); // prettier-ignore
  if (r.status !== 0) return [];
  return r.out
    .split("\0")
    .filter(Boolean)
    .map((rec) => rec.slice(3));
}

/** `git status --porcelain` lines of `main` without the listed changes of the own folder that no
 * issue landed yet: with no folder per change they are built in the main checkout with the issue.
 * @param {string} main @param {string[]} dirty @returns {string[]} */
export function withoutListed(main, dirty) {
  const { projectDir, repo } = ownProjectOf(main);
  const files = readOwnState(projectDir)
    .changes.filter((c) => !c.landed && (c.repo ?? "") === (repo ?? ""))
    .map((c) => c.file.replace(/\/+$/, ""));
  if (!files.length) return dirty;
  const listed = (/** @type {string} */ p) => files.some((f) => p === f || p.startsWith(`${f}/`));
  return dirty.filter((line) => !listed(line.slice(3).replace(/^"|"$/g, "").replace(/\/$/, "")));
}

/** The stop when the taken mark cannot be saved. */
export const MARK_UNSAVED =
  "own folder: stopped — the list of the repo's own folder changes could not be saved (another process holds it), so nothing was taken; run the command again";

/** Who the copy commit is written by when git has no identity of its own. */
const COPY_ID = { GIT_AUTHOR_NAME: "xenomoon", GIT_AUTHOR_EMAIL: "xenomoon@localhost", GIT_COMMITTER_NAME: "xenomoon", GIT_COMMITTER_EMAIL: "xenomoon@localhost" }; // prettier-ignore

/** The ref that keeps the copy an issue took. @param {string} issue */
export const copyRef = (issue) => `refs/xenomoon/own-folder/${issue.replace(/[^\w.-]/g, "-")}`;

/** Save `paths` of `main` as they are now in a commit on HEAD, kept under copyRef(issue); its sha,
 * or why not. A temp index is used, so the main checkout's own index is never touched.
 * @param {string} main @param {string[]} paths @param {string} issue @returns {{ sha: string } | { error: string }} */
export function saveCopy(main, paths, issue) {
  const dir = git(main, ["rev-parse", "--path-format=absolute", "--git-dir"]);
  if (dir.status !== 0) return { error: `git rev-parse: ${dir.err}` };
  const index = path.join(dir.out.trim(), `xenomoon-own-index-${process.pid}`);
  const env = { GIT_INDEX_FILE: index };
  try {
    const steps = [
      ["read-tree", "HEAD"],
      ["add", "-A", "--", ...paths],
    ];
    for (const s of steps) {
      const r = git(main, s, env);
      if (r.status !== 0) return { error: `git ${s[0]}: ${r.err}` };
    }
    const tree = git(main, ["write-tree"], env);
    if (tree.status !== 0) return { error: `git write-tree: ${tree.err}` };
    const msg = `The repo's own folder changes taken by issue ${issue}`;
    const commit = git(main, ["commit-tree", tree.out.trim(), "-p", "HEAD", "-m", msg], { ...COPY_ID, ...pickIdentity(main) }); // prettier-ignore
    if (commit.status !== 0) return { error: `git commit-tree: ${commit.err}` };
    const sha = commit.out.trim();
    const ref = git(main, ["update-ref", copyRef(issue), sha]);
    return ref.status === 0 ? { sha } : { error: `git update-ref: ${ref.err}` };
  } finally {
    try {
      unlinkSync(index);
    } catch {
      /* no temp index was made */
    }
  }
}

/** The repo's own identity, when it has one: it wins over COPY_ID. @param {string} main */
function pickIdentity(main) {
  /** @type {Record<string, string>} */ const out = {};
  const name = git(main, ["config", "user.name"]).out.trim();
  const email = git(main, ["config", "user.email"]).out.trim();
  if (name) Object.assign(out, { GIT_AUTHOR_NAME: name, GIT_COMMITTER_NAME: name });
  if (email) Object.assign(out, { GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_EMAIL: email });
  return out;
}

/** Mark the listed changes of `repo` the copy holds (a path of `paths` is the file, or below the
 * listed folder) taken by `issue` with its copy and when (`takenAt`: the cleanup judges the newest
 * copy by it); the others stay for a later issue.
 * @param {string} projectDir @param {string | undefined} repo @param {string} issue
 * @param {string} copy @param {string[]} paths @returns {boolean} false: not saved */
export function markTaken(projectDir, repo, issue, copy, paths) {
  const takenAt = new Date().toISOString();
  return updateOwnState(projectDir, (s) => {
    for (const c of untaken(s, repo)) {
      const f = c.file.replace(/\/+$/, "");
      if (paths.some((p) => p === f || p.startsWith(`${f}/`))) Object.assign(c, { issue, copy, takenAt }); // prettier-ignore
    }
  });
}

/**
 * The issue `issue`, whose folder `target` was just made, takes the listed changes of the main
 * checkout `main`: copy, merge, mark. Returns the lines to print; a failure is a line, never a throw
 * (the folder is made). `outside`: built outside the hub, `post` gets the comment instead.
 * @param {{ main: string, target: string, issue: string, outside?: boolean, post?: (body: string) => string | null }} a
 * @returns {string[]}
 */
export function takeOwnChanges({ main, target, issue, outside = false, post }) {
  const { projectDir, repo } = ownProjectOf(main);
  const listed = untaken(readOwnState(projectDir), repo);
  if (!listed.length) return [];
  const paths = changedPaths(main, [...new Set(listed.map((c) => c.file))]);
  if (!paths.length) return ["own folder: the listed changes are not in the main checkout any more; nothing taken"]; // prettier-ignore
  const copy = saveCopy(main, paths, issue);
  if ("error" in copy) return [`own folder: nothing taken — ${copy.error}`];
  // Marked before anything is taken: a mark that cannot be saved takes nothing (#334).
  if (!markTaken(projectDir, repo, issue, copy.sha, paths)) throw new Error(MARK_UNSAVED);
  if (outside) {
    const diff = git(main, ["diff", "HEAD", copy.sha]).out;
    const posted = post?.(`The repo's own folder changes this issue takes along (#334):\n\n\`\`\`diff\n${diff}\`\`\``); // prettier-ignore
    if (posted) return [`own folder: ${paths.length} change(s) posted on the issue: ${posted}`];
    return giveBack(projectDir, issue)
      ? ["own folder: the comment with the changes was not posted; nothing taken"]
      : [`own folder: the comment with the changes was not posted, and the changes stay marked for issue ${issue} (the list could not be saved)`]; // prettier-ignore
  }
  const merge = git(target, ["merge", "--no-ff", "--no-edit", "-m", `Take the repo's own folder changes (issue ${issue})`, copy.sha], { ...COPY_ID, ...pickIdentity(main) }); // prettier-ignore
  if (merge.status === 0) return [`own folder ✓ ${paths.length} change(s) taken along: ${paths.join(", ")}`]; // prettier-ignore
  const unmerged = git(target, ["diff", "--name-only", "--diff-filter=U"]).out.split("\n").filter(Boolean); // prettier-ignore
  return [
    `own folder: ${paths.length} change(s) taken along, with a conflict in ${unmerged.join(", ") || "the merge"}.`,
    `Settle it in ${target}: git refuses the commit until it is settled.`,
  ];
}
