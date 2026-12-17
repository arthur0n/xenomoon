// `issuekit deploy-check <issue#>` (#201): the issue's landing commit, then the shared verdict, as
// one line and a pass/refusal. gh is a fake keyed on its argv; no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cmdDeployCheck, issueDeployCheck, issueDeployLine, landingWays, readIssueDeployLine } from "./issuekit-plumb.deploy.js"; // prettier-ignore

const LANDING = "a".repeat(40);
const RUN_URL = "https://x/runs/3";
/** @type {import("../../lib/ways-of-working.js").WaysOfWorking} */
const WAYS = { way: "pr-into-main", main: "main", goLive: "ci" };
const Q = { repo: "o/r", workflow: "deploy.yml", branch: "main", issue: "7", ways: WAYS };
const MERGED = { number: 12, title: "Fix the thing (#7)", body: "", state: "MERGED", baseRefName: "main", headRefName: "fix/7", headRefOid: "f".repeat(40), mergeCommit: { oid: LANDING } }; // prettier-ignore

/** A fake gh: the citing PR list, one run of the landing commit with `jobs`, or a throw on `fail`.
 * @param {{ pr?: object, jobs?: object[], status?: string, fail?: "pr" | "run" }} o @param {string[][]} [calls] */
const fake = (o, calls = []) => ({
  gh: (/** @type {string[]} */ a) => {
    calls.push(a);
    if (a[0] === "pr" && a[1] === "list") {
      if (o.fail === "pr") throw new Error("gh: HTTP 502 from pr list");
      return JSON.stringify([o.pr ?? MERGED]);
    }
    if (a[0] === "api" && a[1] === `repos/o/r/commits/${LANDING}`) return "2026-12-01T10:00:00Z\n";
    if (a[0] === "api" && String(a[1]).startsWith("repos/o/r/actions/workflows/deploy.yml/runs?")) {
      if (o.fail === "run") throw new Error("gh: API rate limit exceeded");
      return JSON.stringify([{ databaseId: 3, headSha: LANDING, status: o.status ?? "completed", conclusion: "success", createdAt: "t", url: RUN_URL }]); // prettier-ignore
    }
    if (a[0] === "run" && a[1] === "view") return JSON.stringify({ jobs: o.jobs ?? [] });
    throw new Error(`unexpected gh ${a.join(" ")}`);
  },
});
const job = (/** @type {string} */ name, /** @type {string | undefined} */ conclusion) => ({ name, conclusion }); // prettier-ignore

/** A refusal: exit 1 (ok false), and no ✓ line. @param {{ ok: boolean, line: string }} v */
const refused = (v) => {
  assert.equal(v.ok, false, v.line);
  assert.doesNotMatch(v.line, /✓/);
};

test("deploy-check <issue#>: deployed passes with the ✓ line, the workflow, the short sha and the run url", async () => {
  const v = await issueDeployCheck(Q, fake({ jobs: [job("build", "success"), job("Deploy API", "success")] })); // prettier-ignore
  assert.equal(v.ok, true);
  assert.equal(v.line, `deploy-check ✓ #7: deployed by deploy.yml (aaaaaaa) — ${RUN_URL}`);
});

test("deploy-check <issue#>: deploy jobs skipped on a run still going is waiting, with that run's url — exit 1", async () => {
  const v = await issueDeployCheck(Q, fake({ status: "in_progress", jobs: [job("Deploy API", "skipped")] })); // prettier-ignore
  refused(v);
  assert.match(v.line, /^deploy-check … #7: waiting for the next deploy/);
  assert.ok(v.line.includes(RUN_URL), v.line);
});

test("deploy-check <issue#>: a failed deploy job is failed at that job with the run url — exit 1", async () => {
  const v = await issueDeployCheck(Q, fake({ jobs: [job("Deploy API", "failure")] }));
  refused(v);
  assert.match(v.line, /^deploy-check ✗ #7: deploy failed at "Deploy API"/);
  assert.ok(v.line.includes(RUN_URL), v.line);
});

test("deploy-check <issue#>: a gh failure, on the runs or on the landing read, says GitHub could not be read with gh's text — exit 1", async () => {
  for (const [fail, text] of /** @type {const} */ ([
    ["run", "rate limit"],
    ["pr", "HTTP 502"],
  ])) {
    const v = await issueDeployCheck(Q, fake({ fail, jobs: [job("Deploy API", "success")] }));
    refused(v);
    assert.match(v.line, /^deploy-check ✗ #7: GitHub could not be read: /, fail);
    assert.ok(v.line.includes(text), v.line);
  }
});

test("deploy-check <issue#>: an issue whose pull request is not merged has not landed — exit 1, no run read", async () => {
  /** @type {string[][]} */
  const calls = [];
  const v = await issueDeployCheck(Q, fake({ pr: { ...MERGED, state: "OPEN", mergeCommit: null }, jobs: [job("Deploy API", "success")] }, calls)); // prettier-ignore
  refused(v);
  assert.match(v.line, /^deploy-check … #7: no commit of #7 has landed on main yet/);
  assert.ok(!calls.some((c) => c[0] === "run" || String(c[1]).includes("/actions/")), "no run is read before the issue landed"); // prettier-ignore
});

test("deploy-check <issue#>: deployJobs names the deploy jobs exactly", async () => {
  const gh = fake({ jobs: [job("ship", "success")] });
  assert.equal((await issueDeployCheck({ ...Q, deployJobs: ["ship"] }, gh)).ok, true);
  refused(await issueDeployCheck(Q, gh));
});

test("deploy-check <issue#>: every line reads back (readIssueDeployLine, the Publish deploy part's reader); the failed line names the landing commit", async () => {
  const deployed = await issueDeployCheck(Q, fake({ jobs: [job("Deploy API", "success")] }));
  assert.deepEqual(readIssueDeployLine(deployed.line), {
    state: "deployed",
    sha7: "aaaaaaa",
    url: RUN_URL,
  });
  const running = await issueDeployCheck(Q, fake({ status: "in_progress", jobs: [] }));
  assert.deepEqual(readIssueDeployLine(running.line), { state: "waiting", workflow: "deploy.yml", runId: 3, url: RUN_URL }); // prettier-ignore
  const idle = issueDeployLine("7", "deploy.yml", "main", { state: "waiting" });
  assert.deepEqual(readIssueDeployLine(idle.line), { state: "waiting", workflow: "deploy.yml", runId: null, url: "" }); // prettier-ignore
  const failed = await issueDeployCheck(Q, fake({ jobs: [job("Deploy API", "failure")] }));
  assert.match(failed.line, /\(aaaaaaa; #7 landed as aaaaaaa\)/);
  assert.deepEqual(readIssueDeployLine(failed.line), { state: "failed", job: "Deploy API", sha7: "aaaaaaa", landing7: "aaaaaaa", url: RUN_URL }); // prettier-ignore
  const gh = await issueDeployCheck(Q, fake({ fail: "run" }));
  assert.equal(readIssueDeployLine(gh.line)?.state, "undecided");
  const open = await issueDeployCheck(Q, fake({ pr: { ...MERGED, state: "OPEN" } }));
  assert.deepEqual(readIssueDeployLine(open.line), { state: "not-landed" });
  assert.equal(readIssueDeployLine("deploy-check needs --workflow <file.yml>"), null);
  assert.equal(readIssueDeployLine('deploy-check ✗ deploy.yml on main (aaaaaaa): failed at "x" — u'), null); // prettier-ignore
});

test("deploy-check <issue#>: a non-number argument stops with what to pass, before any gh read", async () => {
  for (const bad of ["abc", "7x", "1.5", ""])
    await assert.rejects(cmdDeployCheck({ repo: "o/r", workflow: "deploy.yml" }, bad), (/** @type {Error} */ e) => {
      assert.match(e.message, /takes an issue number/, bad);
      assert.ok(e.message.includes("issuekit deploy-check 42"), e.message);
      return true;
    }); // prettier-ignore
});

test("deploy-check <issue#>: no waysOfWorking block stops with what to do, and reads nothing from gh", async () => {
  /** @type {string[][]} */ const calls = [];
  await assert.rejects(issueDeployCheck({ ...Q, ways: null }, fake({}, calls)), (/** @type {Error} */ e) => {
    assert.match(e.message, /needs the waysOfWorking block/);
    assert.match(e.message, /run the project setup, or run deploy-check without an issue number/);
    return true;
  }); // prettier-ignore
  assert.deepEqual(calls, []);
  assert.equal(landingWays(null), null, "cmdDeployCheck hands the no-block case on as null");
  assert.deepEqual(landingWays({ model: "pr-into-develop", prod: "main", dev: "develop", worktrees: false }), { way: "pr-into-develop", main: "main", develop: "develop", goLive: "none" }); // prettier-ignore
});

test("deploy-check (no issue number): reads the branch tip and its run, never the issue's landing", async () => {
  const dir = mkdtempSync(join(tmpdir(), "dc-gh-"));
  const sha = "b".repeat(40);
  const gh = join(dir, "gh");
  const run = JSON.stringify([{ databaseId: 3, headSha: sha, status: "completed", conclusion: "success", createdAt: "t", url: RUN_URL }]); // prettier-ignore
  writeFileSync(gh, `#!/bin/sh\necho "$*" >> "${dir}/log"\ncase "$1 $2" in\n"api repos/o/r/commits/main") echo ${sha};;\n"run list") echo '${run}';;\n*) echo "unexpected $*" >&2; exit 1;;\nesac\n`); // prettier-ignore
  chmodSync(gh, 0o755);
  const { PATH } = process.env;
  const log = console.log;
  /** @type {string[]} */ const out = [];
  process.env.PATH = `${dir}:${PATH}`;
  console.log = (/** @type {string} */ l) => void out.push(l);
  try {
    await cmdDeployCheck({ repo: "o/r", workflow: "deploy.yml", branch: "main" });
  } finally {
    console.log = log;
    process.env.PATH = PATH;
  }
  const calls = readFileSync(join(dir, "log"), "utf8").trim().split("\n");
  rmSync(dir, { recursive: true });
  assert.equal(out.length, 1);
  assert.equal(out[0], `deploy-check ✓ deploy.yml on main (bbbbbbb): success — ${RUN_URL}`);
  assert.ok(
    calls.some((c) => c.startsWith("api repos/o/r/commits/main")),
    "the tip is read",
  );
  assert.ok(!calls.some((c) => c.startsWith("pr list")), "no issue landing is read");
});

test("deploy-check <issue#>: each of the five lines names the issue; deployed and failed carry the run url; the four non-deployed lines end with what to do next, exit 1, no ✓", () => {
  const sha = "a".repeat(40);
  const again = "run issuekit deploy-check 7 again";
  const lines = {
    deployed: issueDeployLine("7", "deploy.yml", "main", { state: "deployed", sha, url: RUN_URL }),
    failed: issueDeployLine("7", "deploy.yml", "main", { state: "failed", sha, url: RUN_URL, failedJob: "Deploy API" }), // prettier-ignore
    waiting: issueDeployLine("7", "deploy.yml", "main", { state: "waiting", url: RUN_URL }),
    undecided: issueDeployLine("7", "deploy.yml", "main", { state: "undecided", reason: "gh-error", detail: "HTTP 502" }), // prettier-ignore
    none: issueDeployLine("7", "deploy.yml", "main", null),
  };
  for (const [name, v] of Object.entries(lines)) assert.ok(v.line.includes("#7"), name);
  for (const name of /** @type {const} */ (["deployed", "failed", "waiting"]))
    assert.ok(lines[name].line.includes(RUN_URL), name);
  assert.equal(lines.deployed.ok, true);
  for (const name of /** @type {const} */ (["failed", "waiting", "undecided", "none"])) {
    refused(lines[name]);
    assert.match(lines[name].line, new RegExp(`${again}( after it)?$`), name);
  }
});
