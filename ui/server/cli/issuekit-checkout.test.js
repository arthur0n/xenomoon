// checkoutState / gitRunIn against real git: ONE bare origin and ONE clone for the whole file,
// read through gitRunIn(<clone>) so the reader is proven on a dir that is not process.cwd().
// Tests run in order and each leaves the clone clean on main, in step with origin.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { checkoutState, gitRunIn } from "./issuekit-checkout.js";

/** @param {string} cwd @param {string[]} args @returns {string} */
const git = (cwd, args) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], {
    cwd,
    encoding: "utf8",
  });

/** @param {string} dir @param {string} file @param {string} msg */
const commitFile = (dir, file, msg) => {
  writeFileSync(path.join(dir, file), `${msg}\n`);
  git(dir, ["add", file]);
  git(dir, ["commit", "-q", "-m", msg]);
};

let root = "";
let origin = "";
let clone = "";
let other = "";

before(() => {
  root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "ik-co-")));
  origin = path.join(root, "origin.git");
  other = path.join(root, "other");
  clone = path.join(root, "clone");
  git(root, ["init", "-q", "--bare", "-b", "main", origin]);
  git(root, ["clone", "-q", origin, other]);
  git(other, ["checkout", "-q", "-b", "main"]);
  commitFile(other, "a.txt", "one");
  git(other, ["push", "-q", "origin", "main"]);
  git(root, ["clone", "-q", origin, clone]);
});

after(() => {
  rmSync(root, { recursive: true, force: true });
});

test("checkoutState: clean and up to date reads nothing; a modified tracked and an untracked file are listed", () => {
  const git_ = gitRunIn(clone);
  const s = checkoutState("origin", "main", git_);
  assert.deepEqual(s.dirty, []);
  assert.equal(s.ahead, 0);
  assert.equal(s.behind, 0);
  assert.equal(s.absent, false);
  assert.equal(s.fetchError, null);

  writeFileSync(path.join(clone, "a.txt"), "changed\n");
  writeFileSync(path.join(clone, "new.txt"), "x\n");
  try {
    const d = checkoutState("origin", "main", git_);
    // run() trims stdout, so the first porcelain line loses its leading space (" M" reads "M").
    assert.equal(d.dirty.length, 2);
    assert.ok(d.dirty.includes("?? new.txt"));
    assert.ok(d.dirty.some((l) => l.trim() === "M a.txt"));
  } finally {
    git(clone, ["checkout", "--", "a.txt"]);
    rmSync(path.join(clone, "new.txt"));
  }
});

test("checkoutState: origin has 2 commits the clone lacks -> behind 2", () => {
  commitFile(other, "b.txt", "two");
  commitFile(other, "c.txt", "three");
  git(other, ["push", "-q", "origin", "main"]);
  const s = checkoutState("origin", "main", gitRunIn(clone));
  assert.equal(s.behind, 2);
  assert.equal(s.ahead, 0);
  assert.equal(s.fetchError, null);
  git(clone, ["merge", "-q", "--ff-only", "origin/main"]);
});

test("checkoutState: one local commit -> ahead 1 and one commit listed", () => {
  commitFile(clone, "d.txt", "local");
  try {
    const s = checkoutState("origin", "main", gitRunIn(clone));
    assert.equal(s.ahead, 1);
    assert.equal(s.behind, 0);
    assert.equal(s.commits.length, s.ahead);
    assert.equal(s.commits[0]?.subject, "local");
  } finally {
    git(clone, ["reset", "-q", "--hard", "origin/main"]);
  }
});

test("checkoutState: a branch origin does not have is absent, with no fetch error", () => {
  git(clone, ["checkout", "-q", "-b", "fresh"]);
  commitFile(clone, "e.txt", "first push");
  try {
    const s = checkoutState("origin", "fresh", gitRunIn(clone));
    assert.equal(s.absent, true);
    assert.equal(s.fetchError, null);
    assert.equal(s.ahead, null);
    assert.equal(s.commits.length, 1);
  } finally {
    git(clone, ["checkout", "-q", "main"]);
    git(clone, ["branch", "-q", "-D", "fresh"]);
  }
});

test("checkoutState: an unreachable remote is a fetch error, not absent", () => {
  git(clone, ["remote", "add", "gone", path.join(root, "missing.git")]);
  try {
    const s = checkoutState("gone", "main", gitRunIn(clone));
    assert.equal(typeof s.fetchError, "string");
    assert.notEqual(s.fetchError, null);
    assert.equal(s.absent, false);
  } finally {
    git(clone, ["remote", "remove", "gone"]);
  }
});
