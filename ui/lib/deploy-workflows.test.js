// The deploy-on-push detection shared by setup and the close check (#138). Pure over the
// {name, text} list, plus the folder reader on a temp dir.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { deploysOnPush, projectWorkflows } from "./deploy-workflows.js";

/** @param {string} text */
const wf = (text) => [{ name: "w.yml", text }];

test("a push trigger listing the branch is a deploy trigger", () => {
  assert.deepEqual(deploysOnPush(wf("on:\n  push:\n    branches: [main]\n"), "main"), ["w.yml"]);
  assert.deepEqual(deploysOnPush(wf("on:\n  push:\n    branches:\n      - main\n"), "main"), [
    "w.yml",
  ]);
});

test("a push with no branch filter fires on every branch, including this one", () => {
  assert.deepEqual(deploysOnPush(wf("on:\n  push:\n"), "main"), ["w.yml"]);
});

test("another branch is not this branch", () => {
  assert.deepEqual(deploysOnPush(wf("on:\n  push:\n    branches: [develop]\n"), "main"), []);
});

test("a similarly-named branch does not match", () => {
  assert.deepEqual(deploysOnPush(wf("on:\n  push:\n    branches: [maintenance]\n"), "main"), []);
});

test("pull_request alone is not a push", () => {
  assert.deepEqual(
    deploysOnPush(wf("on:\n  pull_request:\n    branches: [main]\n"), "main"),
    [],
    "a PR check is not a deployment",
  );
});

test("the word deploy is not evidence — only the trigger is", () => {
  // A false warning trains people to ignore the true one.
  assert.deepEqual(deploysOnPush(wf("name: deploy docs\non:\n  workflow_dispatch:\n"), "main"), []);
});

const ROOT = mkdtempSync(path.join(os.tmpdir(), "deploy-workflows-"));
after(() => {
  rmSync(ROOT, { recursive: true, force: true });
});

test("projectWorkflows reads the yml and yaml files of .github/workflows; none is empty", () => {
  const wfDir = path.join(ROOT, "repo", ".github", "workflows");
  mkdirSync(wfDir, { recursive: true });
  writeFileSync(path.join(wfDir, "ci.yml"), "on: push\n");
  writeFileSync(path.join(wfDir, "b.yaml"), "x");
  writeFileSync(path.join(wfDir, "README.md"), "x");
  const names = projectWorkflows(path.join(ROOT, "repo")).map((w) => w.name);
  assert.deepEqual(names.sort(), ["b.yaml", "ci.yml"]);
  assert.deepEqual(projectWorkflows(path.join(ROOT, "missing")), []);
});
