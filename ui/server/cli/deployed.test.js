// deployedVerdict and issueDeployed with gh injected: runs in, one verdict out. No network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { deployedVerdict, issueDeployed } from "./deployed.js";

const LANDING = "a".repeat(40);
const NEWER = "c".repeat(40);
const OLDER = "b".repeat(40);
/** Commits that contain LANDING. */
const CARRIES = new Set([LANDING, NEWER]);
const contains = (/** @type {string} */ sha) => CARRIES.has(sha);

/** @param {string} sha @param {number} id @param {object[]} jobs @param {object} [over] */
const run = (sha, id, jobs, over = {}) => ({
  id, url: `https://x/runs/${id}`, sha, status: "completed", conclusion: "success", jobs, ...over,
}); // prettier-ignore
const job = (/** @type {string} */ name, /** @type {string} */ conclusion) => ({
  name,
  conclusion,
});
/** @param {import("./deployed.js").VerdictRun[]} runs @param {string[]} [deployJobs] */
const verdict = (runs, deployJobs) => deployedVerdict({ landing: LANDING, runs, contains, deployJobs }); // prettier-ignore

test("rule 2: a green push run whose deploy jobs were skipped is waiting, not deployed", () => {
  const v = verdict([run(LANDING, 1, [job("build", "success"), job("Deploy API", "skipped")])]);
  assert.equal(v.state, "waiting");
  assert.notEqual(v.state, "deployed");
  assert.deepEqual(verdict([run(LANDING, 1, [job("build", "success")])]), { state: "waiting" });
});

test("rule 2: a deployed run of a commit that does not contain landing is ignored; an in-progress carrying run gives its link", () => {
  const runs = [
    run(NEWER, 3, [], { status: "in_progress", conclusion: "" }),
    run(OLDER, 2, [job("Deploy API", "success")]),
    run(LANDING, 1, [job("Deploy API", "skipped")]),
  ];
  assert.deepEqual(verdict(runs), { state: "waiting", url: "https://x/runs/3" });
});

test("rule 1: a later scheduled run of a newer commit that deploys carries landing — deployed, oldest such run; a skipped sibling deploy does not block", () => {
  const runs = [
    run(NEWER, 4, [job("deploy web", "success")]),
    run(NEWER, 3, [job("Deploy API", "success"), job("Deploy Web", "skipped")]),
    run(LANDING, 1, [job("Deploy API", "skipped")]),
  ];
  assert.deepEqual(verdict(runs), { state: "deployed", url: "https://x/runs/3", sha: NEWER });
});

test("rule 3: a failed deploy job is failed with its name; a success beside it does not make it deployed", () => {
  const runs = [run(LANDING, 1, [job("Deploy API", "success"), job("Deploy Web", "failure")])];
  assert.deepEqual(verdict(runs), {
    state: "failed", url: "https://x/runs/1", sha: LANDING, failedJob: "Deploy Web",
  }); // prettier-ignore
});

test("rule 1 over 3: a later successful deploy carrying landing wins over an earlier failure", () => {
  const runs = [
    run(NEWER, 2, [job("Deploy API", "success")]),
    run(LANDING, 1, [job("Deploy API", "failure")], { conclusion: "failure" }),
  ];
  assert.deepEqual(verdict(runs), { state: "deployed", url: "https://x/runs/2", sha: NEWER });
});

test("deployJobs from .issuekit.json: only the named jobs count, not the default pattern", () => {
  const runs = [run(LANDING, 1, [job("Deploy docs", "success"), job("ship", "skipped")])];
  assert.equal(verdict(runs).state, "deployed");
  assert.deepEqual(verdict(runs, ["ship"]), { state: "waiting" });
  const shipped = [run(LANDING, 1, [job("Deploy docs", "failure"), job("ship", "success")])];
  assert.equal(verdict(shipped, ["ship"]).state, "deployed");
});

test("edge: no runs at all is waiting with no url key, not deployed, not failed", () => {
  const v = verdict([]);
  assert.deepEqual(v, { state: "waiting" });
  assert.ok(!("url" in v));
  assert.deepEqual(verdict([], ["ship"]), { state: "waiting" });
});

test('deployJobs list: a failed or green "Deploy X" that is not listed counts for nothing; a listed job without the prefix counts; an empty list falls back to the default', () => {
  const unlistedFailure = [run(LANDING, 1, [job("Deploy X", "failure"), job("ship", "skipped")])];
  assert.deepEqual(verdict(unlistedFailure, ["ship"]), { state: "waiting" });
  assert.equal(verdict(unlistedFailure, []).state, "failed", "empty list = default pattern");
  const listedFailure = [run(LANDING, 1, [job("Deploy X", "success"), job("ship", "failure")])];
  assert.deepEqual(verdict(listedFailure, ["ship"]), {
    state: "failed", url: "https://x/runs/1", sha: LANDING, failedJob: "ship",
  }); // prettier-ignore
  assert.notEqual(verdict(listedFailure, ["ship"]).state, "deployed");
  const exact = [run(LANDING, 1, [job("ship it", "success")])];
  assert.deepEqual(verdict(exact, ["ship"]), { state: "waiting" }, "names are exact, not prefixes");
});

test("a cancelled deploy job alone is waiting; a timed_out one is failed at that job", () => {
  const cancelled = verdict([run(LANDING, 1, [job("Deploy API", "cancelled")], { conclusion: "failure" })]); // prettier-ignore
  assert.deepEqual(cancelled, { state: "waiting" });
  const timedOut = verdict([run(LANDING, 1, [job("Deploy API", "timed_out")], { conclusion: "failure" })]); // prettier-ignore
  assert.deepEqual(timedOut, { state: "failed", url: "https://x/runs/1", sha: LANDING, failedJob: "Deploy API" }); // prettier-ignore
});

test("a cancelled deploy job beside a success does not block deployed; a timed_out one does, and is the failed job", () => {
  const ok = verdict([run(LANDING, 1, [job("Deploy API", "success"), job("Deploy Web", "cancelled")])]); // prettier-ignore
  assert.deepEqual(ok, { state: "deployed", url: "https://x/runs/1", sha: LANDING });
  const timedOut = verdict([run(LANDING, 1, [job("Deploy API", "success"), job("Deploy Web", "timed_out")])]); // prettier-ignore
  assert.equal(timedOut.state === "failed" && timedOut.failedJob, "Deploy Web");
  for (const c of ["cancelled", "timed_out"]) {
    const bad = verdict([run(LANDING, 1, [job("Deploy API", c), job("Deploy Web", "failure")])]);
    assert.equal(bad.state === "failed" && bad.failedJob, c === "timed_out" ? "Deploy API" : "Deploy Web", c); // prettier-ignore
  }
});

/** The kind of one gh call: "list" (the REST run list), "date" (the landing commit's date),
 * "view" (a run's jobs) or "api" (a compare). @param {string[]} a */
const kindOf = (a) => {
  if (a[0] !== "api") return a[1] ?? "";
  if (String(a[1]).includes("/actions/workflows/")) return "list";
  return String(a[1]).includes("/compare/") ? "api" : "date";
};
/** @param {object[]} rows @param {Record<string, object[]>} jobsById
 * @param {Record<string, string>} compare @param {string[][]} [calls] */
const fakeGh = (rows, jobsById, compare, calls = []) => ({
  gh: (/** @type {string[]} */ args) => {
    calls.push(args);
    if (kindOf(args) === "date") return "2026-12-01T00:00:00Z\n";
    if (kindOf(args) === "list") return JSON.stringify(rows);
    if (args[1] === "view") return JSON.stringify({ jobs: jobsById[args[2] ?? ""] ?? [] });
    const head = String(args[1]).split("...")[1] ?? "";
    if (!(head in compare)) throw new Error("HTTP 404: Not Found");
    return compare[head] + "\n";
  },
});
const row = (/** @type {string} */ headSha, /** @type {number} */ databaseId) => ({
  databaseId, headSha, status: "completed", conclusion: "success",
  createdAt: `2026-12-1${databaseId}T00:00:00Z`, url: `https://x/runs/${databaseId}`,
}); // prettier-ignore
const Q = { repo: "o/r", workflow: "deploy.yml", branch: "main", landing: LANDING };

test("issueDeployed: compare decides containment (ahead yes, behind no) and only carrying runs' jobs are read", async () => {
  /** @type {string[][]} */
  const calls = [];
  const gh = fakeGh(
    [row(OLDER, 2), row(NEWER, 3), row(LANDING, 1)],
    { 3: [job("Deploy API", "success")], 2: [job("Deploy API", "success")], 1: [job("Deploy API", "skipped")] },
    { [NEWER]: "ahead", [OLDER]: "behind" },
    calls,
  ); // prettier-ignore
  assert.deepEqual(issueDeployed(Q, gh), { state: "deployed", url: "https://x/runs/3", sha: NEWER }); // prettier-ignore
  assert.ok(!calls.some((c) => c[1] === "view" && c[2] === "2"), "the jobs of a run that does not carry landing are not read"); // prettier-ignore
  const behindOnly = fakeGh([row(OLDER, 2)], { 2: [job("Deploy API", "success")] }, { [OLDER]: "behind" }); // prettier-ignore
  assert.deepEqual(issueDeployed(Q, behindOnly), { state: "waiting" });
});

test("issueDeployed: a gh failure is undecided gh-error, never waiting or deployed", async () => {
  const gh = fakeGh([row(NEWER, 3)], { 3: [job("Deploy API", "success")] }, {});
  const v = issueDeployed(Q, gh);
  assert.equal(v.state, "undecided");
  assert.equal(v.state === "undecided" && v.reason, "gh-error");
  assert.match(v.state === "undecided" ? v.detail : "", /404/);
  const listFails = { gh: () => { throw new Error("gh: rate limited"); } }; // prettier-ignore
  assert.equal(issueDeployed(Q, listFails).state, "undecided");
});

/** @param {string[][]} calls @param {string} verb */
const callsOf = (calls, verb) => calls.filter((c) => kindOf(c) === verb);

test("issueDeployed: compare is asked once per distinct sha, never for landing itself, and the jobs of a repeated sha's runs are each read", async () => {
  /** @type {string[][]} */
  const calls = [];
  const gh = fakeGh(
    [row(NEWER, 5), row(OLDER, 4), row(NEWER, 3), row(OLDER, 2), row(LANDING, 1)],
    { 5: [job("Deploy API", "skipped")], 3: [job("Deploy API", "skipped")], 1: [job("Deploy API", "skipped")] },
    { [NEWER]: "ahead", [OLDER]: "behind" },
    calls,
  ); // prettier-ignore
  assert.deepEqual(issueDeployed(Q, gh), { state: "waiting" });
  const compares = callsOf(calls, "api")
    .map((c) => c[1])
    .sort();
  assert.deepEqual(compares, [`repos/o/r/compare/${LANDING}...${NEWER}`, `repos/o/r/compare/${LANDING}...${OLDER}`].sort()); // prettier-ignore
  assert.deepEqual(
    callsOf(calls, "view")
      .map((c) => c[2])
      .sort(),
    ["1", "3", "5"],
  );
});

test("issueDeployed: a run without a head sha is not carrying — no compare, no jobs read for it", async () => {
  /** @type {string[][]} */
  const calls = [];
  const noSha = { databaseId: 9, status: "completed", conclusion: "success", createdAt: "2026-12-19T00:00:00Z", url: "https://x/runs/9" }; // prettier-ignore
  const gh = fakeGh([noSha, row(LANDING, 1)], { 9: [job("Deploy API", "success")], 1: [job("Deploy API", "skipped")] }, {}, calls); // prettier-ignore
  assert.deepEqual(issueDeployed(Q, gh), { state: "waiting" });
  assert.equal(callsOf(calls, "api").length, 0);
  assert.deepEqual(
    callsOf(calls, "view").map((c) => c[2]),
    ["1"],
  );
});

test("issueDeployed: a gh error in the run list, the compare or the jobs read is undecided gh-error with gh's text, never waiting or deployed", async () => {
  /** @param {"list" | "api" | "view"} failing @param {string} text */
  const failAt = (failing, text) => ({
    gh: (/** @type {string[]} */ a) => {
      const kind = kindOf(a);
      if (kind === failing) throw new Error(text);
      if (kind === "date") return "2026-12-01T00:00:00Z";
      if (kind === "list") return JSON.stringify([row(NEWER, 3)]);
      if (kind === "view") return JSON.stringify({ jobs: [job("Deploy API", "success")] });
      return "ahead\n";
    },
  });
  for (const [failing, text, shown] of [
    ["list", "HTTP 403 rate limit", /the deploy\.yml runs on main of o\/r: HTTP 403 rate limit/],
    ["api", "HTTP 502 compare", /the compare .* of o\/r: HTTP 502 compare/],
    ["view", "HTTP 500 jobs", /the jobs of run 3 of o\/r: HTTP 500 jobs/],
  ]) {
    const v = issueDeployed(Q, failAt(/** @type {"list"|"api"|"view"} */ (failing), String(text)));
    assert.equal(v.state, "undecided", String(failing));
    assert.equal(v.state === "undecided" && v.reason, "gh-error", String(failing));
    assert.match(v.state === "undecided" ? v.detail : "", /** @type {RegExp} */ (shown));
    assert.ok(!["waiting", "deployed", "failed"].includes(v.state), String(failing));
  }
  const odd = issueDeployed(Q, { gh: (a) => (kindOf(a) === "list" ? JSON.stringify([row(NEWER, 3)]) : kindOf(a) === "date" ? "2026-12-01T00:00:00Z" : "weird") }); // prettier-ignore
  assert.equal(odd.state, "undecided");
});
