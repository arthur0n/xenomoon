// commandFactsAt (#138): the framework-merge fact follows the folder of the command's own shell (a
// child shell's `cd` never moves it), and the framework repo is read from the reader's words.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import { checkoutOf, commandFactsAt, frameworkHttpsUrl } from "./framework-remote.js";

const FW = realpathSync(mkdtempSync(path.join(tmpdir(), "fw-remote-")));
const OTHER = realpathSync(tmpdir());
const deps = { readRepo: () => "owner/fw" };
/** @param {string} cmd @param {string} [cwd] */
const fwMerge = (cmd, cwd = FW) => commandFactsAt(cmd, cwd, FW, deps).frameworkMerge;

test("a cd in a child shell does not move the parent's folder (#138 item 4)", () => {
  for (const cmd of [
    `bash -c 'cd ${OTHER}'; gh pr merge 3`,
    `(cd ${OTHER}); gh pr merge 3`,
    `echo $(cd ${OTHER}); gh pr merge 3`,
    `echo \`cd ${OTHER}\`; gh pr merge 3`,
  ])
    assert.equal(fwMerge(cmd), true, cmd);
  // The command's own shell still moves: a plain cd and `eval` (it runs in this shell).
  assert.equal(fwMerge(`cd ${OTHER}; gh pr merge 3`), false);
  assert.equal(fwMerge(`eval 'cd ${OTHER}'; gh pr merge 3`), false);
  // A child shell starts in its parent's folder and follows its own cd.
  assert.equal(fwMerge(`bash -c 'cd ${FW} && gh pr merge 3'`, OTHER), true);
});

test("merge words are read from the reader's words, not the raw text (#138 item 5)", () => {
  assert.equal(fwMerge('gh pr mer"ge" 3'), true);
  assert.equal(fwMerge("gh pr mer\\ge 3"), true);
  assert.equal(fwMerge('gh pr mer"ge" 3', OTHER), false);
});

test.after(() => {
  rmSync(FW, { recursive: true, force: true });
});

test("frameworkHttpsUrl: SSH and HTTPS remotes give one HTTPS address; xenodot-forge is refused", () => {
  /** @param {string} url @returns {import("./framework-remote.js").GitRunner} */
  const remoteAt = (url) => (_dir, args) => ({
    status: 0,
    stdout: args.length === 1 ? "origin\n" : `${url}\n`,
  });
  const want = { url: "https://github.com/owner/fw.git", repo: "owner/fw" };
  for (const url of ["git@github.com:owner/fw.git", "https://github.com/owner/fw"])
    assert.deepEqual(frameworkHttpsUrl("/x", { run: remoteAt(url) }), want, url);
  const fork = frameworkHttpsUrl("/x", { run: remoteAt("git@github.com:o/xenodot-forge.git") });
  assert.match("error" in fork ? fork.error : "", /xenodot-forge/);
});

// #158: a folder is a checkout of the project when it shares the project's git common dir.
test("checkoutOf: the project and its worktree are its checkouts; another repo and a plain folder are not", () => {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "checkout-of-")));
  try {
    const git = (/** @type {string[]} */ args) => {
      assert.equal(spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args]).status, 0); // prettier-ignore
    };
    const [app, wt, other, plain] = ["app", "wt", "other", "plain"].map((n) => path.join(root, n));
    git(["init", "-b", "main", app ?? ""]);
    git(["-C", app ?? "", "commit", "--allow-empty", "-m", "base"]);
    git(["-C", app ?? "", "worktree", "add", wt ?? "", "-b", "fix/1"]);
    git(["init", "-b", "main", other ?? ""]);
    const inApp = checkoutOf(app ?? "");
    assert.equal(inApp(app ?? ""), true);
    assert.equal(inApp(wt ?? ""), true);
    assert.equal(inApp(other ?? ""), false);
    assert.equal(inApp(plain ?? ""), false);
    assert.equal(commandFactsAt(`cd ${wt} && git push origin fix/1`, app, FW).pushTarget, "fix/1");
    assert.equal(commandFactsAt(`cd ${other} && git push origin fix/1`, app, FW).pushTarget, null);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
