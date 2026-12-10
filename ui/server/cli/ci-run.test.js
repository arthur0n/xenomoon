// runOfCommit / branchTip with gh injected: run rows in, one verdict out. No network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { runOfCommit, branchTip, firstFailedStep } from "./ci-run.js";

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
