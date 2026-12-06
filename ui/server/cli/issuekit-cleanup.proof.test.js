// branch cleanup proof: odd file names, pr-into-develop, the --base refusal, rename/gitlink/symbolic-ref/tag edges and diff helpers (#103).
import { test, after, before, describe } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync, appendFileSync } from "node:fs";
import { join } from "node:path";
import {
  CLI,
  git,
  cleanRoots,
  plainRepo,
  commitFile,
  ownWork,
  cleanupIn,
  mark,
  LOCAL,
  localBranches,
} from "./issuekit-cleanup.fixture.js";

after(cleanRoots);

// F1: a name git quotes under core.quotePath (space, newline, quote, non-ASCII) is proven exactly.
const ODD = 'odd na\nme "é".txt';
const ODD2 = `${ODD}.landed`;
/** @type {ReturnType<typeof buildOdd> | undefined} */ let oddFx;
function buildOdd() {
  const { repo, env } = plainRepo();
  git(repo, ["switch", "-qc", "odd-only", "main"]);
  commitFile(repo, ODD, "odd-only");
  git(repo, ["switch", "-q", "main"]);
  commitFile(repo, ODD2, "squash of odd-landed"); // main now holds ODD2
  // odd-landed: the same change on its own commit off the old tip (what a squash merge leaves)
  const own = git(repo, ["commit-tree", "HEAD^{tree}", "-p", "HEAD~1", "-m", "odd-landed"]);
  git(repo, ["branch", "odd-landed", own]);
  return { res: cleanupIn(repo, env, []) };
}
const oddFixture = () => (oddFx ??= buildOdd());

describe("cleanup proof on an oddly named file", () => {
  before(oddFixture);
  test("cleanup: only change an oddly named file absent from main → not merged; landed in main → merged", () => {
    const { res } = oddFixture();
    assert.equal(res.status, 0, res.stderr);
    assert.equal(mark(res.stdout, LOCAL, "odd-only"), "not merged");
    assert.equal(mark(res.stdout, LOCAL, "odd-landed"), "merged");
  });
});

// F3: under pr-into-develop the proof is against main, never develop.
/** @type {ReturnType<typeof buildDevelop> | undefined} */ let devFx;
function buildDevelop() {
  const { root, repo, env } = plainRepo();
  mkdirSync(join(repo, ".xenomoon"));
  const ways = { way: "pr-into-develop", main: "main", develop: "develop", goLive: "ci" };
  writeFileSync(join(repo, ".xenomoon", "settings.json"), JSON.stringify({ waysOfWorking: ways }));
  appendFileSync(join(repo, ".git", "info", "exclude"), ".xenomoon/\n");
  git(repo, ["branch", "develop"]);
  ownWork(root, repo, "dev-only", false);
  git(repo, ["switch", "-q", "develop"]);
  git(repo, ["checkout", "-q", "dev-only", "--", "dev-only.txt"]);
  git(repo, ["commit", "-qm", "squash dev-only into develop"]);
  git(repo, ["switch", "-q", "main"]);
  /** @param {string[]} a */
  const cli = (a) =>
    spawnSync(process.execPath, [CLI, "cleanup", ...a], { cwd: repo, env, encoding: "utf8" });
  return { repo, res: cli(["--apply"]) };
}
const devFixture = () => (devFx ??= buildDevelop());

describe("cleanup under pr-into-develop", () => {
  before(devFixture);
  test("cleanup --apply: a branch merged into develop but not main is not merged and kept", () => {
    const { repo, res } = devFixture();
    assert.equal(res.status, 0, res.stderr);
    assert.match(res.stdout, /^# cleanup vs main /m);
    assert.equal(mark(res.stdout, LOCAL, "dev-only"), "not merged");
    assert.equal(mark(res.stdout, LOCAL, "develop"), "kept: main/develop of the way of working");
    assert.ok(localBranches(repo).includes("dev-only"));
  });
});

// F3 refusal: its own small fixture, the base repo plus the block; nothing else is built.
/** @type {ReturnType<typeof spawnSync> | undefined} */ let wrongBaseFx;
const wrongBaseFixture = () =>
  (wrongBaseFx ??= (() => {
    const { repo, env } = plainRepo();
    mkdirSync(join(repo, ".xenomoon"));
    const ways = { way: "pr-into-develop", main: "main", develop: "develop", goLive: "ci" };
    writeFileSync(
      join(repo, ".xenomoon", "settings.json"),
      JSON.stringify({ waysOfWorking: ways }),
    );
    const args = [CLI, "cleanup", "--base", "develop"];
    return spawnSync(process.execPath, args, { cwd: repo, env, encoding: "utf8" });
  })());

describe("cleanup --base refusal", () => {
  before(wrongBaseFixture);
  test("cleanup: a --base other than the recorded main is refused, saying so", () => {
    const r = wrongBaseFixture();
    assert.notEqual(r.status, 0);
    assert.match(String(r.stderr) + String(r.stdout), /--base develop is not this project's main/);
    assert.doesNotMatch(String(r.stdout), /removed/);
  });
});

// R1–R4: one light fixture. main: init (a.txt) → c2 (b.txt = a.txt's bytes, develop.txt; tag
// `main` here) → c3 (tagd.txt). `ren` renames a.txt to b.txt off init; `gl` only adds a gitlink
// under diff.ignoreSubmodules=all; `develop` landed in c2; `tagd` landed in c3; `alias` is a
// symbolic ref to develop. One --apply run.
/** @type {ReturnType<typeof buildRefs> | undefined} */ let refsFx;
function buildRefs() {
  const { root, repo, env } = plainRepo();
  const init = git(repo, ["rev-parse", "HEAD"]);
  git(repo, ["config", "diff.ignoreSubmodules", "all"]);
  git(repo, ["switch", "-qc", "ren"]);
  git(repo, ["mv", "a.txt", "b.txt"]);
  git(repo, ["commit", "-qm", "rename"]);
  git(repo, ["switch", "-qc", "gl", "main"]);
  git(repo, ["update-index", "--add", "--cacheinfo", `160000,${init},sub`]);
  git(repo, ["commit", "-qm", "gitlink"]);
  ownWork(root, repo, "develop", false);
  writeFileSync(join(repo, "b.txt"), "a.txt\n");
  commitFile(repo, "develop.txt", "squash develop"); // c2: develop.txt and b.txt
  ownWork(root, repo, "tagd", false);
  commitFile(repo, "tagd.txt", "squash tagd"); // c3
  git(repo, ["tag", "main", "HEAD~1"]); // last: after it, a bare `main` is ambiguous
  git(repo, ["symbolic-ref", "refs/heads/alias", "refs/heads/develop"]);
  return { repo, res: cleanupIn(repo, env, ["--apply"]) };
}
const refsFixture = () => (refsFx ??= buildRefs());

describe("cleanup proof edges: rename, gitlink, symbolic ref, ambiguous base", () => {
  before(refsFixture);
  test("cleanup: a branch that renames a file main keeps is not merged", () => {
    const { res } = refsFixture();
    assert.equal(res.status, 0, res.stderr);
    assert.equal(mark(res.stdout, LOCAL, "ren"), "not merged");
  });
  test("cleanup: a gitlink-only change hidden by diff.ignoreSubmodules=all is not merged", () => {
    assert.equal(mark(refsFixture().res.stdout, LOCAL, "gl"), "not merged");
  });
  test("cleanup --apply: a symbolic ref is kept and its target and main stay", () => {
    const { repo, res } = refsFixture();
    assert.equal(mark(res.stdout, LOCAL, "alias"), "kept: symbolic ref to refs/heads/develop");
    const left = git(repo, ["for-each-ref", "refs/heads", "--format=%(refname)"]).split("\n");
    for (const n of ["alias", "develop", "main"]) assert.ok(left.includes(`refs/heads/${n}`), n);
  });
  test("cleanup: a tag named main does not change the verdict on a branch merged into main", () => {
    assert.equal(mark(refsFixture().res.stdout, LOCAL, "tagd"), "removed");
  });
});

// Diff helpers must not fake equality. On git 2.51 `diff.external` alone does not fool `--quiet`;
// with `diff.trustExitCode=true` its exit 0 does. A textconv mapping every version to "" fools it
// too. `xd` changes b.txt (external helper only); `tc` changes a.txt (textconv driver `fake`).
/** @type {ReturnType<typeof buildHelpers> | undefined} */ let helpersFx;
function buildHelpers() {
  const { root, repo, env } = plainRepo();
  writeFileSync(join(root, "bin", "same"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  git(repo, ["config", "diff.external", join(root, "bin", "same")]);
  git(repo, ["config", "diff.trustExitCode", "true"]);
  git(repo, ["config", "diff.fake.textconv", "true"]);
  writeFileSync(join(repo, ".git", "info", "attributes"), "a.txt diff=fake\n");
  git(repo, ["switch", "-qc", "xd"]);
  commitFile(repo, "b.txt", "xd");
  git(repo, ["switch", "-qc", "tc", "main"]);
  writeFileSync(join(repo, "a.txt"), "changed\n");
  git(repo, ["commit", "-qam", "tc"]);
  git(repo, ["switch", "-q", "main"]);
  return { repo, res: cleanupIn(repo, env, ["--apply"]) };
}
const helpersFixture = () => (helpersFx ??= buildHelpers());

describe("cleanup proof ignores diff helpers", () => {
  before(helpersFixture);
  test("cleanup --apply: a file that differs under diff.external or textconv is not merged and kept", () => {
    const { repo, res } = helpersFixture();
    assert.equal(res.status, 0, res.stderr);
    assert.equal(mark(res.stdout, LOCAL, "xd"), "not merged");
    assert.equal(mark(res.stdout, LOCAL, "tc"), "not merged");
    const left = localBranches(repo);
    for (const n of ["xd", "tc"]) assert.ok(left.includes(n), n);
  });
});
