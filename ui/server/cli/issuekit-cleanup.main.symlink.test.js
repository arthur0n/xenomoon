// issuekit cleanup, the main checkout's backup (#128): a symlink on the backup path that leads out
// of the git dir is refused before anything is written; a link that stays inside is followed.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs"; // prettier-ignore
import os from "node:os";
import path from "node:path";
import { backupDirty } from "./issuekit-cleanup.main.js";

/** A repo with one dirty file under a fresh root, and a folder beside it outside the git dir.
 * @param {(fx: { root: string, work: string, gitDir: string, outside: string }) => void} body */
function withRepo(body) {
  const root = mkdtempSync(path.join(os.tmpdir(), "ik-cl-link-"));
  try {
    const work = path.join(root, "repo");
    const outside = path.join(root, "outside");
    mkdirSync(work);
    mkdirSync(outside);
    execFileSync("git", ["init", "-q"], { cwd: work });
    writeFileSync(path.join(work, "w.txt"), "wip\n");
    body({ root, work, gitDir: path.join(work, ".git"), outside });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

describe("cleanup main checkout: the backup path and symlinks", () => {
  test("a backup folder linked out of the git dir is refused and nothing is written there", () => {
    withRepo(({ work, gitDir, outside }) => {
      symlinkSync(outside, path.join(gitDir, "xenomoon-cleanup"));
      const bk = backupDirty(work, ["w.txt"]);
      assert.equal(bk.at, "");
      assert.match(bk.err, /is a link that leads to .*outside the git dir.*Nothing was copied/);
      assert.deepEqual(readdirSync(outside), [], "nothing written outside the git dir");
    });
  });

  test("a dangling backup-folder link is refused and its target is not made", () => {
    withRepo(({ work, gitDir, outside }) => {
      const target = path.join(outside, "made");
      symlinkSync(target, path.join(gitDir, "xenomoon-cleanup"));
      const bk = backupDirty(work, ["w.txt"]);
      assert.equal(bk.at, "");
      assert.match(bk.err, /is a link that leads nowhere, outside the git dir/);
      assert.equal(existsSync(target), false, "the link's target was not created");
    });
  });

  test("a backup-folder link that stays inside the git dir is followed", () => {
    withRepo(({ work, gitDir, outside }) => {
      mkdirSync(path.join(gitDir, "kept"));
      symlinkSync(path.join(gitDir, "kept"), path.join(gitDir, "xenomoon-cleanup"));
      const bk = backupDirty(work, ["w.txt"]);
      assert.equal(bk.err, "");
      const [stamp] = readdirSync(path.join(gitDir, "kept"));
      assert.ok(stamp, "the backup landed in the linked folder inside the git dir");
      assert.equal(readFileSync(path.join(gitDir, "kept", stamp, "w.txt"), "utf8"), "wip\n");
      assert.deepEqual(readdirSync(outside), []);
    });
  });
});
