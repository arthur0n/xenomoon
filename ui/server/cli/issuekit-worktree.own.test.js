// The next real issue takes the changes of the repo's own folder along (#334, slice 3): a new file
// and a changed one are merged into the issue's folder, a conflict waits to be settled, an outside
// build gets a comment, and with no folder per change the listed files do not stop the build.
import assert from "node:assert/strict";
import { readFileSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { commitFile, git, makeRepo } from "./issuekit-worktree-test-support.js";
import { copyRef, MARK_UNSAVED, takeOwnChanges } from "./issuekit-worktree.own.js";
import { readOwnState, setOwnLockWait, updateOwnState } from "../../lib/own-folder-changes.js";
import { projectOwnFolderChangesFile } from "../../lib/project-paths.js";

const PR = { way: "pr-into-main", main: "main", goLive: "none" };

/** List `files` as changes by order in the clone's state. @param {string} clone @param {string[]} files */
const list = (clone, files) =>
  updateOwnState(clone, (s) => {
    for (const file of files) s.changes.push({ file, why: "order", at: "t" });
  });

test("a new and a changed file go into the issue's folder; the copy is kept, never pushed", () => {
  const r = makeRepo("ik-wt-own-");
  r.setWays(PR);
  writeFileSync(path.join(r.clone, "CLAUDE.md"), "rules\n");
  writeFileSync(path.join(r.clone, "a.txt"), "one, changed\n");
  writeFileSync(path.join(r.clone, "b.txt"), "not listed\n");
  list(r.clone, ["CLAUDE.md", "a.txt", "README.md"]); // README.md: listed, not changed yet
  const res = r.verb(r.clone, ["1"]);
  assert.equal(res.status, 0, res.err);
  assert.match(res.out, /own folder ✓ 2 change\(s\) taken along/);
  const wt = path.join(r.root, "proj-1");
  assert.equal(readFileSync(path.join(wt, "CLAUDE.md"), "utf8"), "rules\n");
  assert.equal(readFileSync(path.join(wt, "a.txt"), "utf8"), "one, changed\n");
  assert.equal(git(wt, ["status", "--porcelain"]), "", "merged and committed");
  const taken = readOwnState(r.clone).changes;
  assert.deepEqual(
    taken.map((c) => c.issue),
    ["1", "1", undefined],
    "only the paths the copy holds are taken; README.md waits for a later issue",
  );
  assert.equal(git(r.clone, ["rev-parse", copyRef("1")]), taken[0]?.copy);
  assert.equal(readFileSync(path.join(r.clone, "CLAUDE.md"), "utf8"), "rules\n", "the main checkout keeps its files"); // prettier-ignore
  assert.match(git(r.clone, ["status", "--porcelain"]), /b\.txt/, "an unlisted file stays where it is"); // prettier-ignore
});

test("a conflict: git refuses the commit until it is settled", () => {
  const r = makeRepo("ik-wt-own-c-");
  r.setWays(PR);
  r.originAdvances("a.txt", "origin says two");
  writeFileSync(path.join(r.clone, "a.txt"), "the owner says three\n");
  list(r.clone, ["a.txt"]);
  const res = r.verb(r.clone, ["2"]);
  assert.equal(res.status, 0, res.err);
  assert.match(res.out, /conflict in a\.txt[\s\S]*git refuses the commit until it is settled/);
  const wt = path.join(r.root, "proj-2");
  assert.match(readFileSync(path.join(wt, "a.txt"), "utf8"), /<<<<<<<[\s\S]*two[\s\S]*three/);
  assert.throws(() => git(wt, ["commit", "-q", "-m", "try"]), /unmerged|conflict/i);
});

test("built outside the hub: the issue gets the changes in a comment", () => {
  const r = makeRepo("ik-wt-own-o-");
  writeFileSync(path.join(r.clone, "CLAUDE.md"), "rules\n");
  list(r.clone, ["CLAUDE.md"]);
  /** @type {string[]} */ const posted = [];
  const lines = takeOwnChanges({ main: r.clone, target: r.clone, issue: "3", outside: true, post: (b) => (posted.push(b), "comment 9") }); // prettier-ignore
  assert.match(lines.join("\n"), /posted on the issue: comment 9/);
  assert.match(posted[0] ?? "", /\+rules/);
  assert.equal(readOwnState(r.clone).changes[0]?.issue, "3");
});

test("a taken mark that cannot be saved stops the command: nothing is taken", () => {
  const r = makeRepo("ik-wt-own-l-");
  writeFileSync(path.join(r.clone, "CLAUDE.md"), "rules\n");
  list(r.clone, ["CLAUDE.md"]);
  const lock = `${projectOwnFolderChangesFile(r.clone)}.xm-lock`;
  writeFileSync(lock, "999999");
  setOwnLockWait(20);
  try {
    /** @type {string[]} */ const posted = [];
    assert.throws(() => takeOwnChanges({ main: r.clone, target: r.clone, issue: "5", outside: true, post: (b) => (posted.push(b), "comment 1") }), { message: MARK_UNSAVED }); // prettier-ignore
    assert.deepEqual(posted, [], "nothing posted");
  } finally {
    setOwnLockWait(2_000);
    unlinkSync(lock);
  }
  assert.equal(readOwnState(r.clone).changes[0]?.issue, undefined);
});

test("with no folder per change, listed files do not stop the build; an unlisted one does", () => {
  const r = makeRepo("ik-wt-own-n-");
  r.setWays({ way: "push-to-main", main: "main", goLive: "none" });
  writeFileSync(path.join(r.clone, "CLAUDE.md"), "rules\n");
  list(r.clone, ["CLAUDE.md"]);
  const ok = r.verb(r.clone, ["4"]);
  assert.equal(ok.status, 0, ok.err);
  assert.match(ok.out, /build in the main checkout/);
  commitFile(r.clone, "c.txt", "local"); // not on origin: committed, so only the next line is dirty
  git(r.clone, ["reset", "-q", "--soft", "HEAD~1"]);
  const stop = r.verb(r.clone, ["4"]);
  assert.equal(stop.status, 1);
  assert.match(stop.err + stop.out, /uncommitted entries[\s\S]*c\.txt/);
  assert.doesNotMatch(stop.err + stop.out, /CLAUDE\.md/);
});
