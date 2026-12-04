// The picklists' two jobs: order the options by what the project actually does, and read the
// answer without guessing. Both pure, so neither needs a repo or a terminal.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  deploysOnPush,
  wayOrder,
  goLiveOrder,
  wayPromptOpts,
  goLivePromptOpts,
  prompt,
  choose,
  workspaceBranchFacts,
} from "./branch-model.js";
import { SETUP_QUESTIONS } from "../../lib/ways-of-working.js";
import { childDefaultBranch } from "../../lib/git-branches.js";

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

test("deploying from the default branch puts the pull-request way and ci first", () => {
  assert.equal(wayOrder(true)[0]?.id, "pr-into-main");
  assert.equal(wayOrder(false)[0]?.id, "push-to-main");
  assert.equal(goLiveOrder(true)[0]?.id, "ci");
  assert.equal(goLiveOrder(false)[0]?.id, "none");
  assert.equal(wayOrder(true).length, 3);
  assert.equal(goLiveOrder(true).length, 2);
});

test("the picklist rows are the shared definition, the real branch named in place of main", () => {
  const rows = wayPromptOpts({ options: wayOrder(false), branch: "master", deployWorkflows: [] });
  const def = SETUP_QUESTIONS.way.options[0];
  assert.equal(rows.items[0]?.id, def?.id);
  assert.equal(rows.items[0]?.summary, "Push directly to `master` (POC, MVP, experiments)");
  assert.match(rows.title, /`master`/);
  const golive = goLivePromptOpts({
    options: goLiveOrder(true),
    branch: "main",
    deployWorkflows: [],
  });
  assert.equal(golive.items[0]?.summary, "A CI workflow deploys what lands on `main`");
});

test("empty picks the recommended option, not a fixed one", () => {
  assert.equal(choose("", wayOrder(true)), "pr-into-main");
  assert.equal(choose("", wayOrder(false)), "push-to-main");
  assert.equal(choose("", goLiveOrder(true)), "ci");
});

test("a number or a name both select", () => {
  const ways = wayOrder(true);
  assert.equal(choose("2", ways), "push-to-main");
  assert.equal(choose("pr-into-develop", ways), "pr-into-develop");
  assert.equal(choose(" PR-INTO-MAIN ", ways), "pr-into-main");
});

test("nonsense and the retired words select nothing rather than the default", () => {
  const ways = wayOrder(true);
  for (const a of ["9", "0", "prmain", "trunk", "pr-main", "staged"])
    assert.equal(choose(a, ways), null, a);
});

test("the deploy warning appears only when earned, and the guideline note always does", () => {
  const withDeploy = prompt(
    wayPromptOpts({ options: wayOrder(true), branch: "main", deployWorkflows: ["deploy-api.yml"] }),
  );
  assert.match(withDeploy, /deploy-api\.yml/);
  assert.match(withDeploy, /ships to production/);
  assert.match(withDeploy, /push gates draw/);
  const without = prompt(
    wayPromptOpts({ options: wayOrder(false), branch: "main", deployWorkflows: [] }),
  );
  assert.doesNotMatch(without, /ships to production/);
  assert.match(without, /push gates draw/);
  const g = prompt(
    goLivePromptOpts({ options: goLiveOrder(true), branch: "main", deployWorkflows: ["d.yml"] }),
  );
  assert.match(g, /d\.yml run on push to `main`/);
});

/** workspaceBranchFacts over children whose guess and warnings come from childDefaultBranch,
 * as projectBranchFacts (ui/lib/git-branches.js) gives them to the installer.
 * @param {{ name: string, branch: string | null, workflows: { name: string, text: string }[] }[]} repos */
const facts = (repos) => workspaceBranchFacts({ ...childDefaultBranch(repos), repos });

test("workspace facts: children agree → their branch, deploys prefixed by child name", () => {
  const deploy = "on:\n  push:\n    branches: [main]\n";
  const f = facts([
    { name: "acme-api", branch: "main", workflows: [{ name: "deploy.yml", text: deploy }] },
    { name: "acme-web", branch: "main", workflows: [] },
  ]);
  assert.deepEqual(f, { branch: "main", deployWorkflows: ["acme-api/deploy.yml"], warnings: [] });
});

test("workspace facts: disagreement and unreadable children are WARNED, never silent", () => {
  const f = facts([
    { name: "acme-api", branch: "master", workflows: [] },
    { name: "acme-web", branch: "main", workflows: [] },
    { name: "acme-ops", branch: null, workflows: [] },
  ]);
  assert.equal(f.branch, "main");
  assert.equal(f.warnings.length, 3);
  assert.match(f.warnings.join("|"), /acme-ops: not a readable git repo/);
  assert.match(f.warnings.join("|"), /disagree.*acme-api=master, acme-web=main/);
  const last = facts([]).warnings.at(-1) ?? "";
  assert.match(last, /no way of working is assumed/);
  assert.match(last, /the first Direction asks for it, or the install asks for the main branch/);
  assert.doesNotMatch(f.warnings.join("|"), /assuming/);
});
