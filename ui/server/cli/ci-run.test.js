// runOfCommit / branchTip with gh injected: run rows in, one verdict out. No network.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  runOfCommit, branchTip, firstFailedStep, workflowRunsPage, commitDate, commitContains, runJobs, PER_PAGE,
} from "./ci-run.js"; // prettier-ignore

const SHA = "a".repeat(40);
const OTHER = "b".repeat(40);
const Q = { repo: "o/r", workflow: "deploy.yml", branch: "main", sha: SHA };

/** @param {object[]} rows @param {object} [jobs] @param {string[][]} [calls] */
const fakeGh = (rows, jobs = { jobs: [] }, calls = []) => ({
  gh: (/** @type {string[]} */ args) => {
    calls.push(args);
    return JSON.stringify(args[1] === "view" ? jobs : rows);
  },
});

/** @param {Partial<Record<string, unknown>>} over */
const row = (over) => ({
  databaseId: 1,
  headSha: SHA,
  status: "completed",
  conclusion: "success",
  createdAt: "2026-12-07T10:00:00Z",
  url: "https://x/runs/1",
  ...over,
});

test("runOfCommit: a green run of the exact commit is success with its link, asked by workflow, branch and commit", () => {
  /** @type {string[][]} */
  const calls = [];
  assert.deepEqual(runOfCommit(Q, fakeGh([row({})], undefined, calls)), {
    state: "success",
    url: "https://x/runs/1",
  });
  const list = calls[0] ?? [];
  for (const a of ["--workflow=deploy.yml", "--branch=main", `--commit=${SHA}`, "-R"])
    assert.ok(list.includes(a), a);
});

test("runOfCommit: a run of another commit is not taken — none", () => {
  assert.deepEqual(runOfCommit(Q, fakeGh([row({ headSha: OTHER })])), { state: "none" });
  assert.deepEqual(runOfCommit(Q, fakeGh([])), { state: "none" });
});

test("runOfCommit: queued or in progress is running, with the link", () => {
  for (const status of ["queued", "in_progress"])
    assert.deepEqual(runOfCommit(Q, fakeGh([row({ status, conclusion: "" })])), {
      state: "running",
      url: "https://x/runs/1",
    });
});

test("runOfCommit: a red run names its first failed job and step", () => {
  const jobs = {
    jobs: [
      { name: "build", conclusion: "success", steps: [{ name: "Build", conclusion: "success" }] },
      {
        name: "deploy",
        conclusion: "failure",
        steps: [
          { name: "Checkout", conclusion: "success" },
          { name: "Upload", conclusion: "failure" },
          { name: "Notify", conclusion: "failure" },
        ],
      },
    ],
  };
  assert.deepEqual(runOfCommit(Q, fakeGh([row({ conclusion: "failure" })], jobs)), {
    state: "failed",
    url: "https://x/runs/1",
    failedStep: "deploy / Upload",
    conclusion: "failure",
  });
});

test("runOfCommit: several runs of one commit — the newest decides, either way", () => {
  const oldRed = row({ databaseId: 1, conclusion: "failure", createdAt: "2026-12-07T09:00:00Z" });
  const newGreen = row({ databaseId: 2, url: "https://x/runs/2", createdAt: "2026-12-07T11:00:00Z" }); // prettier-ignore
  assert.equal(runOfCommit(Q, fakeGh([oldRed, newGreen])).state, "success");
  const newRunning = row({ databaseId: 3, status: "in_progress", createdAt: "2026-12-07T12:00:00Z" }); // prettier-ignore
  assert.equal(runOfCommit(Q, fakeGh([newGreen, newRunning])).state, "running");
});

test("runOfCommit: gh failing or answering no list throws, naming what could not be read", () => {
  const boom = { gh: () => { throw new Error("gh timed out after 20000 ms and was stopped"); } }; // prettier-ignore
  assert.throws(
    () => runOfCommit(Q, boom),
    /^Error: cannot read the deploy\.yml runs on main of o\/r: gh timed out/,
  );
  assert.throws(() => runOfCommit(Q, { gh: () => "{}" }), /cannot read the deploy\.yml runs.*not answer a list/); // prettier-ignore
});

test("runOfCommit: the jobs of a red run that cannot be read throw, never a guessed step", () => {
  const deps = {
    gh: (/** @type {string[]} */ a) => {
      if (a[1] === "view") throw new Error("HTTP 502");
      return JSON.stringify([row({ databaseId: 7, conclusion: "failure" })]);
    },
  };
  assert.throws(
    () => runOfCommit(Q, deps),
    /^Error: cannot read the jobs of run 7 of o\/r: HTTP 502/,
  );
});

test("firstFailedStep: the job alone when no step failed; empty when no job failed", () => {
  assert.equal(firstFailedStep([{ name: "deploy", conclusion: "cancelled", steps: [] }]), "deploy");
  assert.equal(firstFailedStep([{ name: "a", conclusion: "success" }, { name: "b", conclusion: "skipped" }]), ""); // prettier-ignore
});

test("branchTip: the sha GitHub answers; a non-sha answer or a failed read throws", () => {
  assert.equal(branchTip("o/r", "main", { gh: () => `${SHA}\n` }), SHA);
  assert.throws(() => branchTip("o/r", "main", { gh: () => "Not Found" }), /cannot read the tip of main on o\/r/); // prettier-ignore
  assert.throws(
    () => branchTip("o/r", "main", { gh: () => { throw new Error("offline"); } }), // prettier-ignore
    /^Error: cannot read the tip of main on o\/r: offline/,
  );
});

const W = { repo: "o/r", workflow: "deploy.yml", branch: "main", since: "2026-12-01T10:00:00.000Z", page: 2 }; // prettier-ignore

test("workflowRunsPage: one GET of the REST run list of the workflow, by branch, created on or after `since`, the page asked", () => {
  /** @type {string[][]} */
  const calls = [];
  workflowRunsPage(W, fakeGh([], undefined, calls));
  assert.equal(calls.length, 1);
  const a = calls[0] ?? [];
  assert.equal(a[0], "api");
  const [path, query] = String(a[1]).split("?");
  assert.equal(path, "repos/o/r/actions/workflows/deploy.yml/runs");
  const q = new URLSearchParams(query);
  assert.equal(q.get("branch"), "main");
  assert.equal(q.get("created"), ">=2026-12-01T10:00:00.000Z");
  assert.equal(q.get("per_page"), String(PER_PAGE));
  assert.equal(q.get("page"), "2");
  assert.match(a[a.indexOf("--jq") + 1] ?? "", /databaseId: \.id, headSha: \.head_sha/);
});

test("workflowRunsPage: newest first by createdAt then run id, whatever the commit and the order gh gave", () => {
  const rows = [
    row({ databaseId: 1, headSha: SHA, createdAt: "2026-12-07T09:00:00Z" }),
    row({ databaseId: 3, headSha: OTHER, createdAt: "2026-12-07T11:00:00Z" }),
    row({ databaseId: 2, headSha: SHA, createdAt: "2026-12-07T11:00:00Z" }),
  ];
  const got = workflowRunsPage(W, fakeGh(rows));
  assert.deepEqual(
    got.map((r) => r.databaseId),
    [3, 2, 1],
  );
  assert.deepEqual(workflowRunsPage(W, fakeGh([])), []);
});

test("workflowRunsPage: gh failing, bad JSON or a non-list answer throws, naming what could not be read", () => {
  const boom = { gh: () => { throw new Error("HTTP 403"); } }; // prettier-ignore
  assert.throws(
    () => workflowRunsPage(W, boom),
    /^Error: cannot read the deploy\.yml runs on main of o\/r: HTTP 403/,
  );
  assert.throws(() => workflowRunsPage(W, { gh: () => "not json" }), /cannot read the deploy\.yml runs/); // prettier-ignore
  assert.throws(() => workflowRunsPage(W, { gh: () => "{}" }), /not answer a list/);
  assert.throws(() => workflowRunsPage(W, { gh: () => "" }), /not answer a list/);
});

test("commitDate: the committer date of the commit; an answer that is no date throws", () => {
  /** @type {string[][]} */
  const calls = [];
  const gh = { gh: (/** @type {string[]} */ a) => (calls.push(a), "2026-12-01T10:00:00Z\n") };
  assert.equal(commitDate("o/r", SHA, gh), "2026-12-01T10:00:00Z");
  assert.deepEqual(calls[0], ["api", `repos/o/r/commits/${SHA}`, "--jq", ".commit.committer.date"]);
  assert.throws(() => commitDate("o/r", SHA, { gh: () => "null" }), /cannot read the date of/);
});

test("commitContains: ahead and identical contain the base; behind and diverged do not; compare asked base...head", () => {
  /** @type {string[][]} */
  const calls = [];
  const answer = (/** @type {string} */ s) => ({ gh: (/** @type {string[]} */ a) => { calls.push(a); return `${s}\n`; } }); // prettier-ignore
  for (const s of ["ahead", "identical"])
    assert.equal(commitContains("o/r", SHA, OTHER, answer(s)), true, s);
  for (const s of ["behind", "diverged"])
    assert.equal(commitContains("o/r", SHA, OTHER, answer(s)), false, s);
  const a = calls[0] ?? [];
  assert.equal(a[0], "api");
  assert.equal(a[1], `repos/o/r/compare/${SHA}...${OTHER}`);
  assert.equal(a[a.indexOf("--jq") + 1], ".status");
});

test("commitContains: any other answer or a failed read throws, never a guessed false", () => {
  for (const s of ["", "Not Found", "AHEAD", "ahead behind"])
    assert.throws(
      () => commitContains("o/r", SHA, OTHER, { gh: () => s }),
      new RegExp(
        `^Error: cannot read the compare ${SHA}\\.\\.\\.${OTHER} of o/r: gh answered "${s}"$`,
      ),
      JSON.stringify(s),
    );
  assert.throws(
    () => commitContains("o/r", SHA, OTHER, { gh: () => { throw new Error("HTTP 404"); } }), // prettier-ignore
    /^Error: cannot read the compare .* of o\/r: HTTP 404/,
  );
});

test("runJobs: asks gh run view for the jobs of that run and returns them as given", () => {
  /** @type {string[][]} */
  const calls = [];
  const jobs = [{ name: "Deploy API", conclusion: "success", steps: [{ name: "Upload", conclusion: "success" }] }]; // prettier-ignore
  assert.deepEqual(runJobs("o/r", 42, fakeGh([], { jobs }, calls)), jobs);
  const a = calls[0] ?? [];
  assert.deepEqual(a.slice(0, 3), ["run", "view", "42"]);
  assert.ok(a.includes("o/r") && a[a.indexOf("-R") + 1] === "o/r");
  assert.equal(a[a.indexOf("--json") + 1], "jobs");
});

test("runJobs: a run with no jobs key or a null answer is an empty list; a failed or non-JSON read throws", () => {
  assert.deepEqual(runJobs("o/r", 1, { gh: () => "{}" }), []);
  assert.deepEqual(runJobs("o/r", 1, { gh: () => "" }), []);
  assert.throws(() => runJobs("o/r", 9, { gh: () => { throw new Error("HTTP 502"); } }), /^Error: cannot read the jobs of run 9 of o\/r: HTTP 502/); // prettier-ignore
  assert.throws(
    () => runJobs("o/r", 9, { gh: () => "<html>" }),
    /^Error: cannot read the jobs of run 9 of o\/r: /,
  );
});
