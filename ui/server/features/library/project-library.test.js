// project-library on temp folders with real `git init` repos: the two roots, audience → root, and
// the refusal of an internal part git would deliver (not ignored, or tracked files inside it).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  CLIENT_LIBRARY_DIR,
  INTERNAL_LIBRARY_DIR,
  PROJECT_FILE,
  PROJECT_LIBRARY_KINDS,
  clientLibraryRoot,
  internalLibraryRefusal,
  internalLibraryRoot,
  libraryRootFor,
} from "./project-library.js";

const tmp = () => mkdtempSync(path.join(tmpdir(), "project-library-"));
/** @param {string} cwd @param {string[]} args */
const git = (cwd, args) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], {
    cwd,
    stdio: "pipe",
  });
/** A fresh repo; `ignore` writes the `.claude/library/` line into `.gitignore`. @param {boolean} ignore */
function repo(ignore) {
  const dir = tmp();
  git(dir, ["init", "-q"]);
  if (ignore) writeFileSync(path.join(dir, ".gitignore"), ".claude/library/\n");
  return dir;
}
/** Adds a tracked record under `.claude/library` (`-f` past an ignore rule). @param {string} dir */
function trackRecord(dir) {
  mkdirSync(path.join(dir, ".claude/library/decisions"), { recursive: true });
  writeFileSync(path.join(dir, ".claude/library/decisions/a.md"), "x\n");
  git(dir, ["add", "-f", ".claude/library/decisions/a.md"]);
}

test("the two relative paths, the kinds and the plain file name", () => {
  assert.equal(CLIENT_LIBRARY_DIR, "docs/library");
  assert.equal(INTERNAL_LIBRARY_DIR, ".claude/library");
  assert.deepEqual([...PROJECT_LIBRARY_KINDS], ["business-rules", "decisions", "findings"]);
  assert.equal(PROJECT_FILE, "project.md");
});

test("the client root is in the change folder, the internal root in the project folder", () => {
  assert.equal(clientLibraryRoot("/c"), path.join("/c", "docs/library"));
  assert.equal(internalLibraryRoot("/p"), path.join("/p", ".claude/library"));
});

test("audience client goes to the change folder's part", () => {
  const dirs = { projectDir: "/p", changeDir: "/wt" };
  assert.equal(libraryRootFor("client", dirs), path.join("/wt", "docs/library"));
});

test("audience internal goes to the project folder's part, never the change folder", () => {
  const dirs = { projectDir: "/p", changeDir: "/wt" };
  assert.equal(libraryRootFor("internal", dirs), path.join("/p", ".claude/library"));
});

test("any other audience throws naming the two allowed values", () => {
  const dirs = { projectDir: "/p", changeDir: "/wt" };
  assert.throws(() => libraryRootFor("public", dirs), /`public`.*internal\|client/);
});

test("an ignored internal part with no tracked file is not refused", () => {
  assert.equal(internalLibraryRefusal(repo(true)), null);
});

test("an internal part git does not ignore is refused, naming the .gitignore line", () => {
  const why = internalLibraryRefusal(repo(false));
  assert.match(String(why), /git would deliver/);
  assert.match(String(why), /Add the line `\.claude\/library\/` to its \.gitignore/);
  assert.doesNotMatch(String(why), /tracking/);
});

test("an ignored internal part that still holds a tracked file is refused, naming git rm --cached", () => {
  const dir = repo(true);
  trackRecord(dir);
  const why = internalLibraryRefusal(dir);
  assert.match(String(why), /1 file\(s\) already tracked there must leave git's tracking first/);
  assert.match(String(why), /git rm -r --cached \.claude\/library/);
  assert.doesNotMatch(String(why), /Add the line/);
});

test("a not ignored internal part with a tracked file names both steps", () => {
  const dir = repo(false);
  trackRecord(dir);
  const why = String(internalLibraryRefusal(dir));
  assert.match(why, /Add the line/);
  assert.match(why, /must leave git's tracking first/);
});

test("a project folder in no git repo is not refused", () => {
  assert.equal(internalLibraryRefusal(tmp()), null);
});

test("with a worktree as change folder the internal root still comes from the project folder", () => {
  const projectDir = repo(true);
  git(projectDir, ["commit", "-q", "--allow-empty", "-m", "init"]);
  const changeDir = path.join(tmp(), "wt");
  git(projectDir, ["worktree", "add", "-q", "-b", "change/x", changeDir]);
  const dirs = { projectDir, changeDir };
  assert.equal(libraryRootFor("internal", dirs), path.join(projectDir, ".claude/library"));
  assert.equal(libraryRootFor("client", dirs), path.join(changeDir, "docs/library"));
  assert.equal(internalLibraryRefusal(projectDir), null);
});

test("a nested repo at .claude is the one asked: not ignored there is refused naming its folder and line", () => {
  const projectDir = tmp();
  const nested = path.join(projectDir, ".claude");
  mkdirSync(nested);
  git(nested, ["init", "-q"]);
  const why = String(internalLibraryRefusal(projectDir));
  assert.match(why, /git would deliver/);
  assert.ok(why.includes("Add the line `library/` to its .gitignore. That repository is "), why);
  assert.ok(why.includes(realpathSync(nested)), why);
  writeFileSync(path.join(nested, ".gitignore"), "library/\n");
  assert.equal(internalLibraryRefusal(projectDir), null);
});

test("a nested repo at .claude/library itself is refused: it cannot ignore itself", () => {
  const projectDir = tmp();
  const nested = path.join(projectDir, ".claude/library");
  mkdirSync(nested, { recursive: true });
  git(nested, ["init", "-q"]);
  assert.match(String(internalLibraryRefusal(projectDir)), /is a git repository of its own/);
});

test("a project folder that is a subfolder of a repo is asked with the path from the repo's top", () => {
  const top = repo(false);
  const projectDir = path.join(top, "sub");
  mkdirSync(projectDir);
  assert.match(
    String(internalLibraryRefusal(projectDir)),
    /Add the line `sub\/\.claude\/library\/`/,
  );
  writeFileSync(path.join(top, ".gitignore"), "sub/.claude/library/\n");
  assert.equal(internalLibraryRefusal(projectDir), null);
});
