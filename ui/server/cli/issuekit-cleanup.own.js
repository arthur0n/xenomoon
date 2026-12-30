// issuekit cleanup, the repo's own folder after an issue landed with its changes (#334, slice 4).
// In a project built in worktrees whose own folder has listed changes (ui/lib/own-folder-changes.js),
// every dirty path must be a listed change, taken by an issue that landed, and still equal to the
// copy that issue took; else the folder stays, each path named. With --apply each file MOVES into
// <git-common-dir>/xenomoon-cleanup/<stamp>/ (never deleted) and the moved file is proven equal to
// the copy again: one changed before the move is put back. A tracked file is then written back from
// HEAD only where no file is (an edit made after the move is never overwritten: the update stops),
// and the folder fast-forwards to origin (git refuses to overwrite a file written meanwhile).
// A file changed again after the issue took it stays, named: the next issue takes it.
import { spawnSync } from "node:child_process";
import { copyFileSync, constants, lstatSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { readBranchModel } from "../../lib/branch-doctrine.js";
import { readOwnState, updateOwnState } from "../../lib/own-folder-changes.js";
import { ownProjectOf } from "./issuekit-worktree.own.js";

/** @typedef {import("./issuekit-cleanup.main.js").Entry} Entry */
/** @typedef {import("./issuekit-cleanup.main.js").Spot} Spot */
/** @typedef {import("../../lib/own-folder-changes.js").OwnChange} OwnChange */
/** What the update needs from issuekit-cleanup.main.js (passed in: no import cycle).
 * @typedef {{ treeEntry: (dir: string, root: string, p: string) => string | null, fastForward: (s: Spot) => string, readStatus: (dir: string) => string | null }} MainParts */
/** Test seam: runs after the files moved into the backup, before they are proven and written back.
 * @typedef {{ afterMove?: (backup: string) => void }} Seams */

/** Raw git in `dir`. @param {string} dir @param {string[]} args */
function git(dir, args) {
  const r = spawnSync("git", args, { cwd: dir, encoding: "buffer", maxBuffer: 64 * 1024 * 1024 });
  return { status: r.status ?? 1, out: r.stdout ?? Buffer.alloc(0), err: (r.stderr ?? Buffer.alloc(0)).toString().trim() }; // prettier-ignore
}

/** `p`'s "<mode> <blob id>" in commit `rev` ("" when absent), null on a git error.
 * @param {string} dir @param {string} rev @param {string} p */
function entryAt(dir, rev, p) {
  const r = git(dir, ["--literal-pathspecs", "ls-tree", "-z", rev, "--", p]);
  if (r.status !== 0) return null;
  const rec = r.out.toString().split("\0")[0] ?? "";
  if (!rec) return "";
  const [mode = "", , sha = ""] = rec.slice(0, rec.indexOf("\t")).split(" ");
  return `${mode} ${sha}`;
}

/** The listed change a dirty path belongs to: its file, or a folder above it, in this repo; one an
 * issue took first. @param {OwnChange[]} changes @param {string} p */
function changeOf(changes, p) {
  const mine = changes.filter(
    (c) => p === c.file || p.startsWith(`${c.file.replace(/\/+$/, "")}/`),
  );
  return mine.find((c) => c.issue && c.copy) ?? mine[0];
}

/** Why `p` keeps the folder where it is, or "" when it may move.
 * @param {Spot} s @param {Entry} e @param {OwnChange | undefined} c @param {MainParts} m */
function whyKept(s, e, c, m) {
  if (e.odd) return "cannot be compared";
  if (!c) return "not listed";
  if (!c.issue || !c.copy) return "no issue took it yet";
  const want = entryAt(s.dir, c.copy, e.path);
  if (want === null) return "cannot be compared";
  if (!landedAt(s, c, e.path, want)) return `issue ${c.issue} has not landed`;
  if (m.treeEntry(s.dir, s.dir, e.path) !== want)
    return `changed since issue ${c.issue} took it; the next issue takes it`;
  const staged = indexEntry(s.dir, e.path);
  if (staged !== want && staged !== entryAt(s.dir, "HEAD", e.path)) return "staged content differs";
  return "";
}

/** Whether `p` landed as the copy holds it: the main branch's tip has the copy's content, whatever
 * the merge kind (a squash merge makes a new commit); the copy being an ancestor is a shortcut.
 * @param {Spot} s @param {OwnChange} c @param {string} p @param {string} want the copy's entry */
function landedAt(s, c, p, want) {
  if (c.landed === true) return true;
  if (git(s.dir, ["merge-base", "--is-ancestor", String(c.copy), s.P]).status === 0) return true;
  return entryAt(s.dir, s.P, p) === want;
}

/** `p`'s "<mode> <blob id>" in the index ("" when not staged), null on a git error.
 * @param {string} dir @param {string} p */
function indexEntry(dir, p) {
  const r = git(dir, ["--literal-pathspecs", "ls-files", "-s", "-z", "--", p]);
  if (r.status !== 0) return null;
  const rec = r.out.toString().split("\0")[0] ?? "";
  if (!rec) return "";
  const [mode = "", sha = ""] = rec.slice(0, rec.indexOf("\t")).split(" ");
  return `${mode} ${sha}`;
}

/** The own folder's state line, or null when this rule does not apply (no folder per change, or no
 * listed change of this repo): today's cleanup decides then.
 * @param {Spot} s @param {boolean} apply @param {Entry[]} entries @param {string | null} status the
 *   status the entries were read from @param {MainParts} m @param {Seams} [seams] @returns {string | null} */
export function ownFolderState(s, apply, entries, status, m, seams = {}) {
  const { projectDir, repo } = ownProjectOf(s.dir);
  if (readBranchModel(projectDir)?.worktrees !== true) return null;
  const changes = readOwnState(projectDir).changes.filter((c) => (c.repo ?? "") === (repo ?? ""));
  if (!changes.length) return null;
  const paths = [...new Set(entries.map((e) => e.path))];
  const bad = entries
    .map((e) => ({ p: e.path, why: whyKept(s, e, changeOf(changes, e.path), m) }))
    .filter((b) => b.why);
  if (bad.length)
    return `kept: ${bad.length} path(s) of the repo's own folder: ${bad.slice(0, 6).map((b) => `${b.p} (${b.why})`).join(", ")}`; // prettier-ignore
  if (!apply)
    return `dirty: ${paths.length} path(s), each the copy a landed issue took  (--apply moves them into a backup, then fast-forwards)`; // prettier-ignore
  if (m.readStatus(s.dir) !== status) return "kept: the checkout changed since the proof; nothing touched"; // prettier-ignore
  const done = moveAndUpdate(s, entries, changes, m, seams);
  if (/; fast-forwarded:/.test(done.line) && !forgetLanded(projectDir, repo, done.issues))
    return `${done.line}; the list of changes could not be saved (another process holds it): the landed entries stay listed until the next cleanup`; // prettier-ignore
  return done.line;
}

/** The backup folder of this run, inside the git dir. @param {string} dir */
function backupRoot(dir) {
  const common = git(dir, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  if (common.status !== 0) return "";
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(".", "-");
  return path.join(common.out.toString().replace(/\n$/, ""), "xenomoon-cleanup", `${stamp}-own`);
}

/** Does a file (or link) exist at `p`? @param {string} p */
const exists = (p) => {
  try {
    lstatSync(p);
    return true;
  } catch {
    return false;
  }
};

/** Move, prove, write back, fast-forward. @param {Spot} s @param {Entry[]} entries
 * @param {OwnChange[]} changes @param {MainParts} m @param {Seams} seams
 * @returns {{ line: string, issues: string[] }} */
function moveAndUpdate(s, entries, changes, m, seams) {
  const at = backupRoot(s.dir);
  if (!at) return { line: "kept: the git dir cannot be read; nothing touched", issues: [] };
  const paths = [...new Set(entries.map((e) => e.path))];
  const issues = [...new Set(paths.map((p) => changeOf(changes, p)?.issue ?? ""))].filter(Boolean);
  /** @type {string[]} */ const moved = [];
  for (const p of paths) {
    if (!exists(path.join(s.dir, p))) continue; // a deletion the copy holds: nothing to move
    mkdirSync(path.dirname(path.join(at, p)), { recursive: true });
    renameSync(path.join(s.dir, p), path.join(at, p));
    moved.push(p);
  }
  seams.afterMove?.(at);
  const kept = `backup: ${at}`;
  // An edit made before the move is in the moved file: it no longer equals the copy, so it goes back.
  const changed = moved.filter((p) => m.treeEntry(s.dir, at, p) !== entryAt(s.dir, changeOf(changes, p)?.copy ?? "", p)); // prettier-ignore
  if (changed.length) return { line: `stopped: ${putBack(s.dir, at, moved)} changed during the update; the files are back in place; ${kept}`, issues: [] }; // prettier-ignore
  const tracked = [...new Set(entries.filter((e) => e.tracked).map((e) => e.path))];
  if (
    tracked.length &&
    git(s.dir, ["--literal-pathspecs", "reset", "-q", "--", ...tracked]).status !== 0
  )
    return { line: `stopped: git reset failed; ${kept}`, issues: [] };
  const written = writeBack(s.dir, tracked);
  if (written) return { line: `stopped: ${written} was written during the update and is kept as it is; ${kept}`, issues: [] }; // prettier-ignore
  return { line: `moved ${moved.length} path(s) into the backup; ${m.fastForward(s)}; ${kept}`, issues }; // prettier-ignore
}

/** Put every moved file back where no file is now; the names of those it could not put back are
 * kept in the backup. Returns the moved paths as one text. @param {string} dir @param {string} at
 * @param {string[]} moved */
function putBack(dir, at, moved) {
  for (const p of moved) {
    try {
      copyFileSync(path.join(at, p), path.join(dir, p), constants.COPYFILE_EXCL);
    } catch {
      /* a file is there again: it is kept, the backup keeps the moved one */
    }
  }
  return moved.join(", ");
}

/** Write each tracked path back from HEAD where no file is; the first path where a file appeared
 * meanwhile, or "". A path HEAD lacks stays absent. @param {string} dir @param {string[]} tracked */
function writeBack(dir, tracked) {
  for (const p of tracked) {
    const e = entryAt(dir, "HEAD", p);
    if (!e) continue;
    const blob = git(dir, ["cat-file", "blob", `HEAD:${p}`]);
    if (blob.status !== 0) return p;
    try {
      mkdirSync(path.dirname(path.join(dir, p)), { recursive: true });
      writeFileSync(path.join(dir, p), blob.out, { flag: "wx", mode: e.startsWith("100755") ? 0o755 : 0o644 }); // prettier-ignore
    } catch {
      return p;
    }
  }
  return "";
}

/** The folder is level: the changes the landed issues took leave the list.
 * @param {string} projectDir @param {string | undefined} repo @param {string[]} issues
 * @returns {boolean} false: not saved */
function forgetLanded(projectDir, repo, issues) {
  return updateOwnState(projectDir, (st) => {
    st.changes = st.changes.filter((c) => (c.repo ?? "") !== (repo ?? "") || !c.issue || !issues.includes(c.issue)); // prettier-ignore
  });
}
