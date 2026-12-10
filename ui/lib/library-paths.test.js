// libraryRecordDeny (#76): an edit tool's write of a library record is refused with the text that
// names the library tool; a plain library file and every path outside the two folders are not.
// A linked worktree of the project is a root too. One temp repo, one linked worktree.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { LIBRARY_RECORD_DENY, libraryRecordDeny } from "./library-paths.js";

const parent = realpathSync(mkdtempSync(path.join(os.tmpdir(), "xm-libpaths-")));
const proj = path.join(parent, "proj");
const wt = path.join(parent, "proj-12");
after(() => {
  rmSync(parent, { recursive: true, force: true });
});
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")));
/** @param {string[]} args */
const git = (args) => {
  const r = spawnSync("git", ["-C", proj, ...args], { encoding: "utf8", env });
  assert.equal(r.status, 0, r.stderr);
};
mkdirSync(proj);
writeFileSync(path.join(proj, "a.js"), "");
git(["init", "-q", "-b", "main"]);
git(["add", "."]);
git(["-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-q", "-m", "init"]);
git(["worktree", "add", "-q", "-b", "change/12", wt]);

/** @param {string} filePath @param {string} [toolName] */
const judge = (filePath, toolName = "Write") =>
  libraryRecordDeny({ toolName, filePath, root: proj });

test("a record in a kind folder, client or internal, is refused naming the library tool", () => {
  assert.equal(judge("docs/library/decisions/x.md"), LIBRARY_RECORD_DENY);
  assert.equal(judge(path.join(proj, ".claude", "library", "findings", "y.md"), "Edit"), LIBRARY_RECORD_DENY); // prettier-ignore
  assert.match(LIBRARY_RECORD_DENY, /mcp__ui__library: new, amend, replace/);
});

test("index.md and log.md at any level of a library are refused", () => {
  for (const p of [
    "docs/library/index.md",
    ".claude/library/log.md",
    "docs/library/decisions/index.md",
  ])
    assert.equal(judge(p), LIBRARY_RECORD_DENY, p);
});

test("a linked worktree's record is refused", () => {
  assert.equal(judge(path.join(wt, "docs", "library", "decisions", "x.md")), LIBRARY_RECORD_DENY);
});

test("plain library files, look-alike folders and source files are not judged", () => {
  for (const p of [
    "docs/library/project.md",
    "docs/library/business-rules.md",
    "docs/library-notes/x.md",
    "src/library/x/y.md",
    "a.js",
    path.join(wt, "a.js"),
  ])
    assert.equal(judge(p), null, p);
  assert.equal(judge("docs/library/decisions/x.md", "Read"), null);
});

test("a library folder or record that is a symlink to a differently named place is refused", () => {
  const notes = path.join(parent, "notes");
  mkdirSync(notes);
  writeFileSync(path.join(parent, "loose.md"), "");
  mkdirSync(path.join(proj, ".claude", "library"), { recursive: true });
  symlinkSync(notes, path.join(proj, ".claude", "library", "decisions"));
  mkdirSync(path.join(proj, "docs", "library", "findings"), { recursive: true });
  symlinkSync(
    path.join(parent, "loose.md"),
    path.join(proj, "docs", "library", "findings", "z.md"),
  );
  assert.equal(judge(".claude/library/decisions/x.md"), LIBRARY_RECORD_DENY, "kind folder");
  assert.equal(judge("docs/library/findings/z.md"), LIBRARY_RECORD_DENY, "record file");
  const other = path.join(parent, "other");
  mkdirSync(path.join(other, "docs"), { recursive: true });
  mkdirSync(path.join(parent, "shelf", "decisions"), { recursive: true });
  symlinkSync(path.join(parent, "shelf"), path.join(other, "docs", "library"));
  const deny = (/** @type {string} */ p) =>
    libraryRecordDeny({ toolName: "Write", filePath: p, root: other });
  assert.equal(deny("docs/library/decisions/x.md"), LIBRARY_RECORD_DENY, "docs/library itself");
  assert.equal(deny("docs/x/../library/index.md"), LIBRARY_RECORD_DENY, "`..` collapsed");
  for (const p of ["docs/library/project.md", "docs/library-notes/x.md", "src/library/x/y.md"])
    assert.equal(deny(p), null, p);
});

test("a record named through a symlinked parent while docs/library is a symlink is refused", () => {
  const repo = path.join(parent, "combined");
  mkdirSync(path.join(repo, "docs"), { recursive: true });
  mkdirSync(path.join(parent, "shelf2", "decisions"), { recursive: true });
  symlinkSync(path.join(parent, "shelf2"), path.join(repo, "docs", "library"));
  symlinkSync(parent, path.join(parent, "alt"));
  const via = (/** @type {string[]} */ ...p) => path.join(parent, "alt", "combined", ...p);
  const deny = (/** @type {string} */ p) =>
    libraryRecordDeny({ toolName: "Write", filePath: p, root: repo });
  assert.equal(deny(via("docs", "library", "decisions", "x.md")), LIBRARY_RECORD_DENY, "combined");
  assert.equal(deny(via("docs", "library", "index.md")), LIBRARY_RECORD_DENY, "combined index");
  assert.equal(deny("docs/library/decisions/x.md"), LIBRARY_RECORD_DENY, "symlinked library");
  const fromAlt = libraryRecordDeny({
    toolName: "Write",
    filePath: "docs/library/decisions/x.md",
    root: via(),
  });
  assert.equal(fromAlt, LIBRARY_RECORD_DENY, "alternate parent as the root");
  for (const p of [
    via("docs", "library", "project.md"),
    via("docs", "library-notes", "x.md"),
    via("src", "library", "x", "y.md"),
    path.join(parent, "shelf2", "library", "decisions", "x.md"),
  ])
    assert.equal(deny(p), null, p);
});
