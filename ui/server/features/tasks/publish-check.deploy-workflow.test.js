// The close check with no deployWorkflow in .issuekit.json (#138): it finds the workflows that
// deploy on push to main as setup does; one is used and named, none or several refuse naming what
// was found; a set key always wins. gh, the way, the repo and the config injected.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { gatherPublishFacts, publishReady } from "./publish-check.js";

const MERGE = "m".repeat(40);
/** @type {import("../../../lib/ways-of-working.js").WaysOfWorking} */
const MAIN = { way: "pr-into-main", main: "main", goLive: "ci" };
const ON_MAIN = "on:\n  push:\n    branches: [main]\n";
const ROOT = realpathSync(mkdtempSync(path.join(os.tmpdir(), "publish-deploy-wf-")));
after(() => {
  rmSync(ROOT, { recursive: true, force: true });
});

/** One check of a merged, live issue. `runs`: the run list's answer. Records the run list argv.
 * @param {Partial<import("./publish-check.js").PublishDeps>} over @param {string} [dir] */
function check(over, dir = "/p", runs = "[]") {
  /** @type {string[][]} */
  const runCalls = [];
  const pr = {
    number: 7,
    title: "fix (#138)",
    body: "",
    state: "MERGED",
    baseRefName: "main",
    headRefName: "fix/138",
    headRefOid: "h".repeat(40),
    mergeCommit: { oid: MERGE },
  };
  /** @param {string[]} a */
  const gh = (a) => {
    if (a[0] === "issue") return JSON.stringify({ body: "How far: go live" });
    if (a[0] === "pr") return JSON.stringify([pr]);
    if (a[0] === "run" && a[1] === "view") return JSON.stringify({ jobs: [{ name: "deploy", conclusion: "success" }] }); // prettier-ignore
    if (a[0] === "api" && String(a[1]).startsWith(`repos/o/r/commits/${MERGE}`)) return "2026-12-01T10:00:00Z"; // prettier-ignore
    if (a[0] === "api" && String(a[1]).includes("/actions/workflows/")) {
      runCalls.push(a);
      return runs;
    }
    throw new Error(`unexpected gh ${a.join(" ")}`);
  };
  const f = gatherPublishFacts(138, dir, {
    gh,
    git: () => "",
    ways: () => MAIN,
    repo: () => "o/r",
    config: () => null,
    ...over,
  });
  return { f, r: publishReady(f), runCalls };
}

/** @param {string[]} names */
const files = (names) => () => names.map((name) => ({ name, text: ON_MAIN }));

/** @param {{ ready: boolean, missing?: string }} r */
const missing = (r) => r.missing ?? "";

const green = JSON.stringify([
  { databaseId: 1, headSha: MERGE, status: "completed", conclusion: "success", url: "u" },
]);

test("a set deployWorkflow is used and the workflows are not read", () => {
  let read = 0;
  const { f, r, runCalls } = check({
    config: () => ({ deployWorkflow: "set.yml" }),
    workflows: () => {
      read++;
      return [];
    },
  });
  assert.equal(read, 0);
  assert.equal(f.deployWorkflow, "set.yml");
  assert.equal(f.deployFound, undefined);
  assert.ok(String(runCalls[0]?.[1]).startsWith("repos/o/r/actions/workflows/set.yml/runs?"));
  assert.match(missing(r), /^no deploy run for mmmmmmm yet$/);
});

test("none set, one found: it is used and named in the reason and on a pass", () => {
  const { f, r, runCalls } = check({ workflows: files(["ci.yml"]) });
  assert.equal(f.deployWorkflow, "ci.yml");
  assert.ok(String(runCalls[0]?.[1]).startsWith("repos/o/r/actions/workflows/ci.yml/runs?"));
  assert.equal(
    missing(r),
    "no deploy run for mmmmmmm yet (deploy workflow ci.yml (found, not set in .issuekit.json))",
  );
  const pass = check({ workflows: files(["ci.yml"]) }, "/p", green).r;
  assert.deepEqual(pass, {
    ready: true,
    note: "deploy workflow ci.yml (found, not set in .issuekit.json)",
  });
});

test("none set, none found: the refusal says no workflow deploys on push to main", () => {
  const { r, runCalls } = check({ workflows: files([]) });
  assert.equal(runCalls.length, 0);
  assert.equal(missing(r), "no workflow deploys on push to main — set deployWorkflow in .issuekit.json"); // prettier-ignore
});

test("none set, two found: the refusal names both and no run is read", () => {
  const { r, runCalls } = check({ workflows: files(["a.yml", "b.yml"]) });
  assert.equal(runCalls.length, 0);
  assert.equal(
    missing(r),
    "several workflows deploy on push to main: a.yml, b.yml — set deployWorkflow in .issuekit.json",
  );
});

test("one-child workspace: the child's workflows are read and the run lookup uses the bare name", () => {
  const root = path.join(ROOT, "ws");
  mkdirSync(path.join(root, ".xenomoon"), { recursive: true });
  const repos = [{ name: "app", path: "app", remote: "https://example.invalid/app.git" }];
  writeFileSync(path.join(root, ".xenomoon", "workspace.json"), JSON.stringify({ version: 1, repos })); // prettier-ignore
  mkdirSync(path.join(root, "app", ".git"), { recursive: true });
  const wfDir = path.join(root, "app", ".github", "workflows");
  mkdirSync(wfDir, { recursive: true });
  writeFileSync(path.join(wfDir, "ci.yml"), ON_MAIN);
  /** @type {string[]} */
  const dirs = [];
  const { f, runCalls } = check({ config: (d) => (dirs.push(d), null) }, root);
  assert.deepEqual(dirs, [path.join(root, "app")]);
  assert.equal(f.deployWorkflow, "ci.yml");
  assert.ok(String(runCalls[0]?.[1]).startsWith("repos/o/r/actions/workflows/ci.yml/runs?"), runCalls[0]?.join(" ")); // prettier-ignore
  assert.ok(!runCalls[0]?.some((a) => a.includes("app/")));
});
