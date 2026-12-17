// `issuekit worktree N --branch <name>` against real git (#197): an issue branch never follows a
// base branch, so a branch whose upstream is a base loses that link before it is opened; a base
// itself and the main checkout's own branch keep theirs. `--prefix` is refused.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, rmSync } from "node:fs";
import path from "node:path";
import { git, makeRepo } from "./issuekit-worktree-test-support.js";

describe("worktree --branch: an issue branch never follows a base branch (#197)", () => {
  /** @type {ReturnType<typeof makeRepo>} */
  let r;
  /** @param {string} cwd @param {string} b the upstream of branch b, "" when none */
  const upstream = (cwd, b) => git(cwd, ["for-each-ref", "--format=%(upstream:short)", `refs/heads/${b}`]); // prettier-ignore
  before(() => {
    r = makeRepo("ik-wt-base-");
    r.setWays({ way: "pr-into-develop", main: "main", develop: "develop", goLive: "none" });
    git(r.other, ["push", "-q", "origin", "main:refs/heads/develop"]);
    git(r.clone, ["fetch", "-q", "origin"]);
  });
  after(() => {
    rmSync(r.root, { recursive: true, force: true });
  });

  test("a branch following origin/develop loses that link, is opened, and the output says so", () => {
    git(r.clone, ["branch", "--track", "old-work", "origin/develop"]);
    assert.equal(upstream(r.clone, "old-work"), "origin/develop", "setup");
    const out = r.verb(r.clone, ["20", "--branch", "old-work"]);
    assert.equal(out.status, 0, out.err);
    assert.equal(upstream(r.clone, "old-work"), "");
    assert.match(out.out, /old-work no longer follows the base branch origin\/develop/);
    assert.equal(git(path.join(r.root, "proj-20"), ["rev-parse", "--abbrev-ref", "HEAD"]), "old-work"); // prettier-ignore
    assert.equal(upstream(r.clone, "main"), "origin/main", "the main checkout's branch keeps its link"); // prettier-ignore
  });

  test("--branch develop (a base itself) keeps its link", () => {
    git(r.clone, ["branch", "--track", "develop", "origin/develop"]);
    const out = r.verb(r.clone, ["21", "--branch", "develop"]);
    assert.equal(out.status, 0, out.err);
    assert.equal(upstream(r.clone, "develop"), "origin/develop");
    assert.doesNotMatch(out.out, /no longer follows/);
  });

  test("the main checkout's own branch is never unlinked, even when it follows a base", () => {
    git(r.clone, ["switch", "-q", "-c", "here", "--track", "origin/develop"]);
    try {
      const out = r.verb(r.clone, ["22", "--branch", "here"]);
      assert.equal(out.status, 1, out.out);
      assert.equal(upstream(r.clone, "here"), "origin/develop");
    } finally {
      git(r.clone, ["switch", "-q", "main"]);
    }
  });

  test("--prefix is refused with a clear line and nothing is made", () => {
    const out = r.verb(r.clone, ["23", "--prefix", "feat"]);
    assert.equal(out.status, 1, out.out);
    assert.match(out.err, /--prefix is gone/);
    assert.equal(existsSync(path.join(r.root, "proj-23")), false);
  });
});
