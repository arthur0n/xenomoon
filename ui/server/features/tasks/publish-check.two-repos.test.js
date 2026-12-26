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

// ── #265: a workspace of repos x, y, z, each with its own issue list ─────────────────────────────

/** @type {import("../../../lib/ways-of-working.js").WaysOfWorking} */
const WAYS_XYZ = { way: "pr-into-main", main: "main", goLive: "none" };
const NOT_IN_LIST = "GraphQL: Could not resolve to an issue or pull request with the number of 1.";

/** The deps of a check at /w with children x, y, z (code and issues repo `acme/<name>`). `lists`:
 * the issue body per list that has issue 1 (a string starting `!`: that read fails with it);
 * `prs`: the PR rows per code repo; `branch`: the subject of the one commit of `feat/thing`, checked
 * out in each named child. Every gh argv is logged in `calls`.
 * @param {{ lists: Record<string, string>, prs?: Record<string, unknown[]>,
 *   branch?: Record<string, string> }} o @param {string[][]} calls
 * @returns {import("./publish-check.js").PublishDeps} */
const xyz = (o, calls) => ({
  workspace: () => ({ repos: ["x", "y", "z"].map((name) => ({ name, dir: `/w/${name}` })) }),
  repo: (dir) => `acme/${path.basename(dir)}`,
  ways: () => WAYS_XYZ,
  config: () => null,
  gh: (args) => {
    calls.push(args);
    if (args[0] === "issue") {
      const body = o.lists[String(args[4])];
      if (body === undefined) throw new Error(NOT_IN_LIST);
      if (body.startsWith("!")) throw new Error(body.slice(1));
      return JSON.stringify({ body, state: "OPEN", url: `https://github.com/${args[4]}/issues/1` }); // prettier-ignore
    }
    return JSON.stringify(o.prs?.[String(args[3])] ?? []);
  },
  git: (args, _slice, dir) => {
    const subject = o.branch?.[path.basename(dir)];
    const a = args.join(" ");
    const checked = subject ? ["main", "feat/thing"] : ["main"];
    if (a === "worktree list --porcelain")
      return checked.map((b) => `worktree ${dir}-${b}\nHEAD x\nbranch refs/heads/${b}\n`).join("\n"); // prettier-ignore
    if (a.startsWith("branch --list --format")) return checked.join("\n");
    if (args[0] === "log" && args[1] !== "--merges" && subject) return `${"c".repeat(40)}\t${subject}`; // prettier-ignore
    return "";
  },
});

/** The `issue view` reads of `calls`: `<number> <list> <fields>`. @param {string[][]} calls */
const issueReads = (calls) => calls.filter((c) => c[0] === "issue").map((c) => `${c[2]} ${c[4]} ${c[6]}`); // prettier-ignore

test("x#1: the issue in x's list only, work in x and y, z skipped with its line; How far read once at x; nothing refused", () => {
  /** @type {string[][]} */ const calls = [];
  const branch = { x: "feat: a thing (x#1)", y: "feat: its other half (x#1)" };
  const f = gatherPublishFacts("x#1", "/w", xyz({ lists: { "acme/x": "How far: commit" }, branch }, calls)); // prettier-ignore
  assert.deepEqual(publishReady(f), {
    ready: true,
    note: "z · skipped: no pull request, commit on main or branch of x#1",
  });
  assert.deepEqual(issueReads(calls), ["1 acme/x body"]);
  assert.equal(f.howFar, "commit");
  assert.deepEqual(f.repos?.map((r) => [r.child, r.takesPart, r.facts.howFar]), [["x", true, "commit"], ["y", true, "commit"], ["z", false, "commit"]]); // prettier-ignore
});

test("a bare 1 of an older flow: its home found by the new-flow list read (x); PRs in x and y; z skipped", () => {
  /** @type {string[][]} */ const calls = [];
  const row = (/** @type {number} */ number) => ({ number, title: "fix (#1)", body: "", state: "OPEN", baseRefName: "main", headRefName: "f", headRefOid: "h" }); // prettier-ignore
  const prs = { "acme/x": [row(7)], "acme/y": [row(8)] };
  const f = gatherPublishFacts(1, "/w", xyz({ lists: { "acme/x": "How far: pull request opened" }, prs }, calls)); // prettier-ignore
  assert.deepEqual(publishReady(f), {
    ready: true,
    note: "z · skipped: no pull request, commit on main or branch of #1",
  });
  const lists = ["x", "y", "z"].map((r) => `1 acme/${r} state,url`);
  assert.deepEqual(issueReads(calls), [...lists, "1 acme/x body"]);
  assert.equal(f.howFar, "pr");
});

test("a bare 1 in two lists is refused, naming both keys; a list that cannot be read refuses", () => {
  const both = { "acme/x": "How far: commit", "acme/y": "How far: commit" };
  const two = publishReady(gatherPublishFacts(1, "/w", xyz({ lists: both }, [])));
  assert.equal(two.ready, false);
  assert.match(two.ready ? "" : two.missing, /^issue #1 is in 2 issue lists: x#1 \(open\), y#1 \(open\)\./); // prettier-ignore
  const down = { "acme/x": "How far: commit", "acme/y": "!gh: HTTP 502" };
  const unread = publishReady(gatherPublishFacts(1, "/w", xyz({ lists: down }, [])));
  assert.match(unread.ready ? "" : unread.missing, /the issue list of repo y \(acme\/y\) could not be read \(gh: HTTP 502\)/); // prettier-ignore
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
