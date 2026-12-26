// #265 slice 3: the commit gate takes a repo key `x#1` in `xenomoon_issue` (issuekit commit sends it
// for a keyed issue) and hands it to its issue reader, which refuses it outside a multi-repo project; a
// field that is neither digits nor a key is still no issue.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { HOOK, childEnv, decisionOf, initRepo, skip } from "./commit-gate-test-support.js";

const TMP = mkdtempSync(path.join(tmpdir(), "xm-gate-keys-"));
after(() => {
  rmSync(TMP, { recursive: true, force: true });
});
const env = childEnv(TMP);
const REPO = path.join(TMP, "x");

/** The gate's decision on `issue`. @param {number | string} issue */
function gate(issue) {
  const input = JSON.stringify({ tool_input: { command: "git commit -m a" }, cwd: REPO, xenomoon_issue: issue }); // prettier-ignore
  return decisionOf(spawnSync("bash", [HOOK], { input, env, encoding: "utf8" }));
}

test("the gate reads x#1 as a key and asks in a one-repo project", { skip }, () => {
  initRepo(REPO, "base", env);
  const keyed = gate("x#1");
  assert.equal(keyed.decision, "ask");
  assert.match(keyed.reason, /could not tell which repo holds issue x#1 \(issue x#1: repo "x" is not a GitHub repo of this workspace\)/); // prettier-ignore
  const junk = gate("x#");
  assert.equal(junk.decision, "ask");
  assert.match(junk.reason, /is not an issue number \(digits, or a repo key x#N\)/);
});
