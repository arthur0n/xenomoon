import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import {
  GREEN,
  HOOK,
  childEnv,
  contentOf,
  decisionOf,
  initRepo,
  qaPass,
  reviewPass,
  skip,
  writeGh,
} from "./commit-gate-test-support.js";

const root = mkdtempSync(path.join(os.tmpdir(), "commit-gate-dir-"));
after(() => {
  rmSync(root, { recursive: true, force: true });
});
const env = childEnv(path.join(root, "none"));

/** @param {string} cmd @param {string[]} args */
function run(cmd, args) {
  const r = spawnSync(cmd, args, { env, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
}

/** A workspace parent (not a repo unless `parentRepo`) holding the repo `child` with one staged file:
 * its HEAD and content id. @param {string} label @param {boolean} [parentRepo] */
function workspace(label, parentRepo = false) {
  const ws = path.join(root, label);
  const dir = path.join(ws, "child");
  if (parentRepo) initRepo(ws, `${label}-parent`, env);
  initRepo(dir, label, env);
  writeFileSync(path.join(dir, "a.txt"), "a\n");
  run("git", ["-C", dir, "add", "a.txt"]);
  return {
    ws,
    dir,
    sha: run("git", ["-C", dir, "rev-parse", "HEAD"]),
    content: contentOf(dir, env),
  };
}

/** Run the hook from the workspace parent on `command`, with an issue green for the child.
 * @param {string} label @param {string} command @param {boolean} [parentRepo] */
function wsGate(label, command, parentRepo = false) {
  const w = workspace(label, parentRepo);
  const bin = path.join(root, `${label}-bin`);
  const log = path.join(root, `${label}-gh-dirs`);
  const fixture = path.join(root, `${label}-issue.json`);
  mkdirSync(bin);
  writeGh(bin, fixture, `pwd -P >> "${log}"`);
  const comments = [qaPass(w.sha, w.content), reviewPass(w.sha, w.content)];
  const labels = GREEN.map((name) => ({ name }));
  writeFileSync(fixture, JSON.stringify({ labels, comments: comments.map((body) => ({ body })) }));
  const r = spawnSync("bash", [HOOK], {
    input: JSON.stringify({ tool_input: { command }, cwd: w.ws }),
    cwd: w.ws,
    env: childEnv(bin),
    encoding: "utf8",
  });
  const ghDirs = existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : [];
  return { ...w, ...decisionOf(r), ghDirs };
}

test(
  "commit-gate #140: cd <child> && git commit from a workspace parent judges the child",
  { skip },
  () => {
    const r = wsGate("cdws", `cd child && git commit -m "x (#5)"`);
    assert.deepEqual(r.ghDirs, [realpathSync(r.dir)]);
    assert.equal(r.decision, "allow", r.reason);
    assert.match(r.reason, new RegExp(r.sha.slice(0, 7)));
  },
);

test(
  "commit-gate #140: a cd the gate cannot read asks, naming git -C and issuekit commit",
  { skip },
  () => {
    const r = wsGate("cdunk", `cd "$CHILD" && git commit -m "x (#5)"`);
    assert.equal(r.decision, "ask");
    assert.match(r.reason, /could not read the folder this commit runs in/);
    assert.match(r.reason, /git -C <dir> commit/);
    assert.match(r.reason, /issuekit commit/);
    assert.deepEqual(r.ghDirs, [], "the issue is not read for an unknown folder");
  },
);

test(
  "commit-gate #140: a parent that is itself a repo is not judged; the cd target is",
  { skip },
  () => {
    // The pass is for the child's HEAD and content: judging the parent repo would not allow.
    const r = wsGate("cdparent", `cd child && git commit -m "x (#5)"`, true);
    assert.deepEqual(r.ghDirs, [realpathSync(r.dir)]);
    assert.equal(r.decision, "allow", r.reason);
    assert.match(r.reason, new RegExp(r.sha.slice(0, 7)));
  },
);
