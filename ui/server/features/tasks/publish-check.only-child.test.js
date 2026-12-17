// The publish check at the parent of a one-child workspace (#140 G4): the repo, the deploy
// workflow and the local leftovers are read in the only child, so the parent run makes exactly the
// child run's calls (argv and folder). Two children: the parent, as before. One injected runner.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { gatherPublishFacts, publishReady } from "./publish-check.js";

const ROOT = realpathSync(mkdtempSync(path.join(os.tmpdir(), "publish-one-child-")));
after(() => {
  rmSync(ROOT, { recursive: true, force: true });
});
const MERGE = "m".repeat(40);
/** @type {import("../../../lib/ways-of-working.js").WaysOfWorking} */
const MAIN = { way: "pr-into-main", main: "main", goLive: "ci" };

/** A workspace parent listing `names` (non-GitHub remotes, so gh is asked in the folder); the
 * first child holds a `.git` and `.issuekit.json` with the deploy workflow. @param {string[]} names */
function workspace(names) {
  const root = path.join(ROOT, `ws${names.length}`);
  mkdirSync(path.join(root, ".xenomoon"), { recursive: true });
  const repos = names.map((n) => ({ name: n, path: n, remote: `https://example.invalid/${n}.git` })); // prettier-ignore
  writeFileSync(path.join(root, ".xenomoon", "workspace.json"), JSON.stringify({ version: 1, repos })); // prettier-ignore
  writeFileSync(path.join(root, ".xenomoon", "settings.json"), JSON.stringify({ waysOfWorking: MAIN })); // prettier-ignore
  for (const n of names) mkdirSync(path.join(root, n, ".git"), { recursive: true });
  writeFileSync(path.join(root, names[0] ?? "", ".issuekit.json"), JSON.stringify({ deployWorkflow: "deploy.yml" })); // prettier-ignore
  return root;
}

/** One check through a recording runner: "<cwd>|<cmd argv>" per call. @param {string} dir */
function check(dir) {
  /** @type {string[]} */
  const calls = [];
  /** @type {import("./publish-check.js").PublishDeps["run"]} */
  const run = (cmd, args, o) => {
    const cwd = o?.cwd ?? "-";
    calls.push(`${cwd}|${cmd} ${args.join(" ")}`);
    const a = args.join(" ");
    let out = "";
    if (a === "rev-parse --show-toplevel") out = cwd;
    else if (a.startsWith("repo view")) out = "acme-co/acme-api";
    else if (a.startsWith("issue view")) out = JSON.stringify({ body: "How far: go live" });
    else if (a.startsWith("pr list")) out = JSON.stringify([{ number: 7, title: "fix (#5)", body: "", state: "MERGED", baseRefName: "main", headRefName: "fix/5", mergeCommit: { oid: MERGE } }]); // prettier-ignore
    else if (a.startsWith("run view")) out = JSON.stringify({ jobs: [{ name: "deploy", conclusion: "success" }] }); // prettier-ignore
    else if (a.startsWith(`api repos/acme-co/acme-api/commits/${MERGE}`)) out = "2026-12-01T10:00:00Z";
    else if (a.startsWith("api repos/acme-co/acme-api/actions/workflows/")) out = JSON.stringify([{ databaseId: 1, headSha: MERGE, status: "completed", conclusion: "success", createdAt: "2026-12-07T10:00:00Z", url: "u" }]); // prettier-ignore
    return { status: 0, out, err: "" };
  };
  const f = gatherPublishFacts(5, dir, { run, ways: () => MAIN });
  return { calls, f };
}

test("one child: the parent run makes the child run's calls, git and gh repo view in the child", () => {
  const root = workspace(["acme-api"]);
  const child = path.join(root, "acme-api");
  const parent = check(root);
  assert.deepEqual(publishReady(parent.f), { ready: true });
  assert.deepEqual(parent.calls, check(child).calls);
  assert.ok(parent.calls.includes(`${child}|git branch --list fix/5`), parent.calls.join("\n"));
  assert.ok(parent.calls.includes(`${child}|gh repo view --json nameWithOwner -q .nameWithOwner`));
});

test("two children: the parent run reads each child in its own folder (#198)", () => {
  const root = workspace(["acme-api", "acme-web"]);
  const { calls } = check(root);
  for (const name of ["acme-api", "acme-web"]) {
    const child = path.join(root, name);
    assert.ok(calls.includes(`${child}|gh repo view --json nameWithOwner -q .nameWithOwner`), calls.join("\n")); // prettier-ignore
    assert.ok(calls.includes(`${child}|git branch --list fix/5`), calls.join("\n"));
  }
});
