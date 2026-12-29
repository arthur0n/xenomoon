// The Publish push part with the REAL `issuekit push-check` and the real runner (#177): a temp
// clone of a bare origin, a `gh` stub on PATH, and no XENOMOON_* variable of the outer session.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "../../lib/test-temp-dir.js";
import { defaultRun, io } from "./publish-parts.io.js";
import { pushPart } from "./publish-parts.pr.js";

/** @param {string} cwd @param {string[]} args @returns {string} */
const git = (cwd, args) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8", stdio: "pipe" }).trim(); // prettier-ignore

const root = realpathSync(testTempDir("publish-push-real-"));
const origin = path.join(root, "origin.git");
const clone = path.join(root, "proj");
/** @type {NodeJS.ProcessEnv} */
const saved = { ...process.env };

before(() => {
  git(root, ["init", "-q", "--bare", "-b", "main", origin]);
  git(root, ["clone", "-q", origin, clone]);
  git(clone, ["commit", "-q", "--allow-empty", "-m", "one"]);
  git(clone, ["push", "-q", "origin", "HEAD:main"]);
  const bin = path.join(root, "bin");
  mkdirSync(bin);
  // push-check asks gh: `repo view` (the repo name), `pr list` and `run list` (none on a new branch).
  const stub = `#!/bin/sh\nif [ "$1" = repo ]; then echo o/r; else echo '[]'; fi\n`;
  writeFileSync(path.join(bin, "gh"), stub);
  chmodSync(path.join(bin, "gh"), 0o755);
  for (const k of Object.keys(process.env)) if (k.startsWith("XENOMOON_")) delete process.env[k];
  process.env.PATH = `${bin}:${saved.PATH ?? ""}`;
});

after(() => {
  for (const k of Object.keys(process.env)) delete process.env[k];
  Object.assign(process.env, saved);
});

/** A new local branch with one commit, never pushed, checked out in the clone. @param {string} branch */
function newBranch(branch) {
  git(clone, ["switch", "-q", "--no-track", "-c", branch, "origin/main"]);
  git(clone, ["commit", "-q", "--allow-empty", "-m", `work on ${branch}`]);
}

/** The push part's run for issue 12 on `branch`, with the real runner. @param {string} branch */
const push = (branch) =>
  pushPart(io(defaultRun)).run({ issue: "12", branch, worktree: clone, mainDir: clone, projectDir: clone, ways: null, howFar: "none" }); // prettier-ignore

test("a never-pushed branch named for the issue is pushed and tracks origin/<branch>", async () => {
  newBranch("fix/12-first-push");
  assert.deepEqual(await push("fix/12-first-push"), { ok: true, facts: { pushed: { branch: "fix/12-first-push", remote: "origin" } } }); // prettier-ignore
  assert.equal(git(clone, ["rev-parse", "--abbrev-ref", "@{u}"]), "origin/fix/12-first-push");
  assert.equal(git(origin, ["rev-parse", "fix/12-first-push"]), git(clone, ["rev-parse", "HEAD"]));
});

test("a never-pushed branch not named for the issue is blocked and nothing is pushed", async () => {
  newBranch("wip/other-work");
  const r = await push("wip/other-work");
  assert.equal("blocked" in r && r.blocked, "push-refused");
  assert.match(JSON.stringify(r), /no upstream for wip\/other-work/);
  assert.equal(git(clone, ["ls-remote", "--heads", "origin", "wip/other-work"]), "");
});
