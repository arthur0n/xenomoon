import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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

// #138: a typed commit is refused whatever folder it would run in; the folder of `cd <child> &&
// git commit` is no longer read for the gate (issuekit commit runs in the code folder itself).
test(
  "commit-gate #138: a typed cd <child> && git commit from a workspace parent is refused, no issue read",
  { skip },
  () => {
    for (const [label, command, parentRepo] of /** @type {[string, string, boolean][]} */ ([
      ["cdws", `cd child && git commit -m "x (#5)"`, false],
      ["cdunk", `cd "$CHILD" && git commit -m "x (#5)"`, false],
      ["cdparent", `cd child && git commit -m "x (#5)"`, true],
    ])) {
      const r = wsGate(label, command, parentRepo);
      assert.equal(r.decision, "deny", `${command}: ${r.reason}`);
      assert.match(r.reason, /^Typed git commit is refused: use `issuekit commit/);
      assert.deepEqual(r.ghDirs, [], command);
    }
  },
);
