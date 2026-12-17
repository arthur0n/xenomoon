// The publish check in a two-repo project (#140): pull requests, commits and runs on the code
// repo, the issue on the issues repo, citations in the project's `(issue N)` form. gh and git are
// injected; the repos come from the real resolver over a temp project folder or are injected.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { publishReady, gatherPublishFacts } from "./publish-check.js";
import { asProjectServer, startedOn } from "../../core/gh-identity-test-support.js";

after(asProjectServer(undefined)); // puts back this run's marker; each settings write below sets it (#140)

const CODE = "acme-co/acme-api";
const ISSUES = "acme-co/acme-issues";
const MERGE = "m".repeat(40);
const ROOT = realpathSync(mkdtempSync(path.join(os.tmpdir(), "publish-two-")));
after(() => {
  rmSync(ROOT, { recursive: true, force: true });
});

/** @type {import("../../../lib/ways-of-working.js").WaysOfWorking} */
const MAIN = { way: "pr-into-main", main: "main", goLive: "ci" };

/** A project folder: `.issuekit.json` naming the code repo, settings with `issuesRepo` or none.
 * @param {string} name @param {boolean} twoRepos */
function project(name, twoRepos) {
  const dir = path.join(ROOT, name);
  mkdirSync(path.join(dir, ".xenomoon"), { recursive: true });
  writeFileSync(path.join(dir, ".issuekit.json"), JSON.stringify({ repo: CODE }));
  const github = { user: "acme-bot", commitEmail: "dev@example.invalid", issuesRepo: ISSUES };
  const settings = twoRepos ? { github, waysOfWorking: MAIN } : { waysOfWorking: MAIN };
  writeFileSync(path.join(dir, ".xenomoon", "settings.json"), JSON.stringify(settings));
  startedOn(path.join(dir, ".xenomoon", "settings.json")); // the server as started on it (#140)
  return dir;
}

/** A gh that answers a merged PR `title`, a green run of its merge commit, and logs every argv.
 * @param {string} title @param {string[][]} calls */
const fakeGh = (title, calls) => (/** @type {string[]} */ args) => {
  calls.push(args);
  const a = args.join(" ");
  if (a.startsWith("issue view")) return JSON.stringify({ body: "How far: go live" });
  if (a.startsWith("pr list")) {
    const pr = { number: 7, title, body: "", state: "MERGED", baseRefName: "main" };
    return JSON.stringify([{ ...pr, headRefName: "fix/5", mergeCommit: { oid: MERGE } }]);
  }
  if (a.includes("/commits?"))
    return JSON.stringify([{ sha: "x".repeat(40), commit: { message: title } }]);
  if (a.startsWith("run view")) return JSON.stringify({ jobs: [{ name: "deploy", conclusion: "success" }] }); // prettier-ignore
  if (a.startsWith("api repos/") && a.includes(`/commits/${MERGE}`)) return "2026-12-01T00:00:00Z";
  if (a.startsWith("api repos/") && a.includes("/actions/workflows/")) {
    const run = { databaseId: 1, headSha: MERGE, status: "completed", conclusion: "success" };
    return JSON.stringify([{ ...run, createdAt: "2026-12-07T10:00:00Z", url: "u" }]);
  }
  throw new Error(`unexpected gh ${a}`);
};

/** The deps of one check: gh faked, git answers no leftovers, the deploy workflow set; the repo
 * reader is the real one unless `repo` is given. @param {string} title @param {string[][]} calls
 * @param {import("./publish-check.js").PublishDeps["repo"]} [repo] */
const deps = (title, calls, repo) => ({
  gh: fakeGh(title, calls),
  git: () => "",
  ways: () => MAIN,
  config: () => ({ deployWorkflow: "deploy.yml" }),
  ...(repo ? { repo } : {}),
});

/** `<verb> <repo>` per call: the repo after `-R`. @param {string[][]} calls */
const repoOfEach = (calls) =>
  calls.map((c) =>
    c[0] === "api"
      ? `api ${String(c[1]).split("/").slice(1, 3).join("/")}`
      : `${c[0]} ${c[1]} ${c[c.indexOf("-R") + 1]}`,
  );

test("two repos: a PR citing (issue 5) in the code repo satisfies the check; issue read on the issues repo", () => {
  /** @type {string[][]} */ const calls = [];
  const f = gatherPublishFacts(5, project("words", true), deps("fix: a thing (issue 5)", calls));
  assert.deepEqual(publishReady(f), { ready: true });
  assert.deepEqual(repoOfEach(calls), [
    `issue view ${ISSUES}`,
    `pr list ${CODE}`,
    `api ${CODE}`,
    `api ${CODE}`,
    `run view ${CODE}`,
  ]);
});

test("two repos: a PR citing (#5) names the code repo's own issue 5 and does NOT count", () => {
  /** @type {string[][]} */ const calls = [];
  const f = gatherPublishFacts(5, project("hash-in-two", true), deps("fix: a thing (#5)", calls));
  assert.deepEqual(publishReady(f), {
    ready: false,
    missing: "no pull request cites (issue 5)",
  });
});

test("two repos injected: the repo seam takes { code, issues, form } and routes each read", () => {
  /** @type {string[][]} */ const calls = [];
  /** @type {import("./publish-check.js").PublishDeps["repo"]} */
  const repo = () => ({ code: CODE, issues: ISSUES, form: "words" });
  const f = gatherPublishFacts(5, "/p", deps("Refs (issue 5)", calls, repo));
  assert.deepEqual(publishReady(f), { ready: true });
  assert.deepEqual(repoOfEach(calls), [
    `issue view ${ISSUES}`,
    `pr list ${CODE}`,
    `api ${CODE}`,
    `api ${CODE}`,
    `run view ${CODE}`,
  ]);
});

test("two repos, push-to-main: a code-repo commit citing (issue 5) is found; one citing (#5) is not", () => {
  /** @type {string[][]} */ const calls = [];
  /** @type {import("./publish-check.js").PublishDeps["repo"]} */
  const repo = () => ({ code: CODE, issues: ISSUES, form: "words" });
  /** @type {import("../../../lib/ways-of-working.js").WaysOfWorking} */
  const pushWay = { way: "push-to-main", main: "main", goLive: "none" };
  const push = { ways: () => pushWay };
  const hit = gatherPublishFacts(5, "/p", { ...deps("Add thing (issue 5)", calls, repo), ...push });
  assert.equal(hit.mainCommit, "x".repeat(40));
  assert.equal(calls[1]?.[1], `repos/${CODE}/commits?sha=main&per_page=100&page=1`);
  const miss = gatherPublishFacts(5, "/p", { ...deps("Add thing (#5)", [], repo), ...push });
  assert.deepEqual(publishReady(miss), {
    ready: false,
    missing: "no commit on main cites (issue 5)",
  });
});

test("two repos: a failed issue read names the issue in the project's form and its repo", () => {
  /** @type {string[][]} */ const calls = [];
  const d = deps("fix (issue 5)", calls);
  const gh = (/** @type {string[]} */ a) => {
    if (a[0] === "issue") throw new Error("gh: HTTP 502");
    return d.gh(a);
  };
  const f = gatherPublishFacts(5, project("fail", true), { ...d, gh });
  assert.equal(f.errors[0], `cannot read issue 5 of ${ISSUES}: gh: HTTP 502`);
});

test("one repo (no issuesRepo): every read on the code repo, (#5) cites, (issue 5) does not, as on main", () => {
  /** @type {string[][]} */ const calls = [];
  const dir = project("one", false);
  const f = gatherPublishFacts(5, dir, deps("fix: a thing (#5)", calls));
  assert.deepEqual(publishReady(f), { ready: true });
  assert.equal("form" in f, false);
  assert.deepEqual(repoOfEach(calls), [
    `issue view ${CODE}`,
    `pr list ${CODE}`,
    `api ${CODE}`,
    `api ${CODE}`,
    `run view ${CODE}`,
  ]);
  const words = gatherPublishFacts(5, dir, deps("fix: a thing (issue 5)", []));
  assert.deepEqual(publishReady(words), { ready: false, missing: "no pull request cites #5" });
});
