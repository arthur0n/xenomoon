// `issuekit branch update <N>` (#180) on real temporary git repositories: a bare "remote", a clone
// with issue 180's branch in a linked worktree (no pull request), and a second clone that moves the
// base. The tree, the repos, the pull request and How far are injected; nothing reaches a network.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"; // prettier-ignore
import os from "node:os";
import path from "node:path";
import { readLibrary, syncIndex } from "../features/library/library-io.js";
import { branchUpdate } from "./issuekit-plumb.branch-update.js";
import { startedOn } from "../core/gh-identity-test-support.js";

const ROOT = realpathSync(mkdtempSync(path.join(os.tmpdir(), "ik-branch-update-")));
after(() => {
  rmSync(ROOT, { recursive: true, force: true });
});
// Every git call of this file (the fixture's and the verb's) sees only the repos' own config.
Object.assign(process.env, {
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "Dev",
  GIT_AUTHOR_EMAIL: "dev@example.invalid",
  GIT_COMMITTER_NAME: "Dev",
  GIT_COMMITTER_EMAIL: "dev@example.invalid",
});
const BRANCH = "fix/180-merge-main";
const GH_URL = "https://github.com/acme/app.git";
const KIND = "docs/library/findings";

/** @param {string} cwd @param {string[]} args */
function git(cwd, args) {
  const r = spawnSync("git", args, { cwd, encoding: "utf8" });
  assert.equal(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
}
/** Write a finding record and generate its kind index. @param {string} dir @param {string} slug */
function addRecord(dir, slug) {
  const kind = path.join(dir, KIND);
  mkdirSync(kind, { recursive: true });
  writeFileSync(path.join(kind, `${slug}.md`), `---\ntitle: Finding ${slug}\ndescription: about ${slug}\nstatus: stable\n---\n\nBody of ${slug}.\n`); // prettier-ignore
  const kd = readLibrary(path.dirname(kind), { strict: false }).find((k) => k.kind === "findings");
  if (kd) syncIndex(kd, true);
}
/** @param {string} dir @param {string} msg */
const commitAll = (dir, msg) => {
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-q", "-m", msg]);
};

/** A remote whose `main` holds finding `a`; the branch in worktree `wt` adds `b`; a clone `other`
 * pushed `c` to main, so the index conflicts. `extra` also makes `notes.txt` conflict.
 * @param {string} name @param {{ extra?: boolean }} [o] */
function fixture(name, o = {}) {
  const root = path.join(ROOT, name);
  const remote = path.join(root, "remote.git");
  const main = path.join(root, "main");
  const wt = path.join(root, "wt");
  const other = path.join(root, "other");
  mkdirSync(root, { recursive: true });
  git(root, ["init", "-q", "--bare", "-b", "main", remote]);
  git(root, ["clone", "-q", remote, main]);
  // origin reads as github.com/acme/app; an insteadOf maps it to the bare repo.
  git(main, ["config", `url.${remote}.insteadOf`, GH_URL]);
  git(main, ["remote", "set-url", "origin", GH_URL]);
  writeFileSync(path.join(main, "notes.txt"), "one\n");
  mkdirSync(path.join(main, KIND), { recursive: true });
  writeFileSync(path.join(main, KIND, "index.md"), "# Findings\n\nThe project's findings.\n");
  addRecord(main, "a");
  commitAll(main, "chore: library");
  git(main, ["push", "-q", "origin", "main"]);
  git(main, ["worktree", "add", "-q", "-b", BRANCH, wt, "origin/main"]);
  addRecord(wt, "b");
  if (o.extra) writeFileSync(path.join(wt, "notes.txt"), "branch\n");
  commitAll(wt, "docs: finding b (issue 180)");
  git(root, ["clone", "-q", remote, other]);
  addRecord(other, "c");
  if (o.extra) writeFileSync(path.join(other, "notes.txt"), "base\n");
  commitAll(other, "docs: finding c (issue 2)");
  git(other, ["push", "-q", "origin", "main"]);
  return { root, remote, main, wt, other };
}

/** @typedef {import("./issuekit-plumb.branch-update.js").BranchUpdateDeps} Deps */
/** Run the verb for issue 180 in fixture `f`, with no pull request and How far allowing.
 * @param {{ wt: string, main: string }} f @param {Deps} [over] */
const update = (f, over = {}) =>
  branchUpdate("180", "main", {}, {
    cwd: f.main,
    locate: () => ({ worktree: f.wt, branch: BRANCH, head: "", main: f.main }),
    repos: () => ({ code: "acme/app", issues: "acme/app", form: "words" }),
    readPr: () => ({ state: "none" }),
    howFar: () => "",
    ...over,
  }); // prettier-ignore
/** @param {string} wt */
const merging = (wt) => spawnSync("git", ["rev-parse", "-q", "--verify", "MERGE_HEAD"], { cwd: wt }).status === 0; // prettier-ignore
/** The remote holds no branch of the issue. @param {string} remote */
const remoteBranches = (remote) => git(remote, ["for-each-ref", "--format=%(refname)", "refs/heads"]); // prettier-ignore

test("no PR: the base is merged (2 parents), the index regenerated, the subject cites (issue 180), nothing pushed", () => {
  const f = fixture("merge");
  const r = update(f);
  const out = r.lines.join("\n");
  assert.equal(r.code, 0, out);
  assert.match(out, new RegExp(`regenerated ${KIND}/index.md from its records`));
  assert.match(out, /merged ✓ origin\/main into fix\/180-merge-main \(issue 180\): new head \w{7} in .*\. Nothing pushed\./); // prettier-ignore
  const index = readFileSync(path.join(f.wt, KIND, "index.md"), "utf8");
  for (const s of ["a", "b", "c"]) assert.match(index, new RegExp(`\\(${s}\\.md\\)`));
  assert.doesNotMatch(index, /<<<<<<<|>>>>>>>/);
  assert.equal(merging(f.wt), false);
  assert.equal(git(f.wt, ["log", "-1", "--format=%s"]), `merge: main into ${BRANCH} (issue 180)`);
  assert.equal(git(f.wt, ["rev-list", "--parents", "-n", "1", "HEAD"]).split(" ").length, 3);
  assert.equal(remoteBranches(f.remote), "refs/heads/main", "nothing pushed");
});

test("the hash form cites (#180) in the subject", () => {
  const f = fixture("hash");
  // A separate issues repo: the PR is read from the code repo, How far from the issues repo.
  const r = update(f, { repos: () => ({ code: "acme/app", issues: "acme/issues", form: "hash" }) }); // prettier-ignore
  assert.equal(r.code, 0, r.lines.join("\n"));
  assert.equal(git(f.wt, ["log", "-1", "--format=%s"]), `merge: main into ${BRANCH} (#180)`);
});

test("another file conflicts → listed, exit 1, names branch update; resolved and added → committed", () => {
  const f = fixture("conflict", { extra: true });
  const r = update(f);
  assert.equal(r.code, 1);
  const out = r.lines.join("\n");
  assert.match(out, /conflicts left in the merge of origin\/main into fix\/180-merge-main:\n {2}notes\.txt\n/); // prettier-ignore
  assert.match(out, /then run `issuekit branch update 180` again/);
  assert.equal(merging(f.wt), true);
  writeFileSync(path.join(f.wt, "notes.txt"), "both\n");
  git(f.wt, ["add", "notes.txt"]);
  const again = update(f);
  assert.equal(again.code, 0, again.lines.join("\n"));
  assert.equal(merging(f.wt), false);
  assert.equal(git(f.wt, ["log", "-1", "--format=%s"]), `merge: main into ${BRANCH} (issue 180)`);
});

test("conflict markers left in an added file → refused, nothing committed", () => {
  const f = fixture("markers", { extra: true });
  assert.equal(update(f).code, 1);
  git(f.wt, ["add", "notes.txt"]);
  const r = update(f);
  assert.equal(r.code, 1);
  assert.match(r.lines.join("\n"), /conflict markers are left; nothing committed:\n {2}notes\.txt:\d+: leftover conflict marker/); // prettier-ignore
  assert.equal(merging(f.wt), true);
});

test("a staged file the merge does not change → refused, naming it; nothing committed", () => {
  const f = fixture("foreign", { extra: true });
  assert.equal(update(f).code, 1);
  writeFileSync(path.join(f.wt, "notes.txt"), "both\n");
  writeFileSync(path.join(f.wt, "stray.txt"), "unrelated\n");
  git(f.wt, ["add", "notes.txt", "stray.txt"]);
  const r = update(f);
  assert.equal(r.code, 1);
  assert.match(r.lines.join("\n"), /changes that are not this merge's; nothing committed:\n {2}stray\.txt \(staged, but the merge does not change it: unstage it\)\nthen run `issuekit branch update 180` again/); // prettier-ignore
  assert.equal(merging(f.wt), true);
});

test("the commit identity is not the project's → refused, the merge stays in progress", () => {
  const f = fixture("identity");
  // A linked worktree reads the settings of its main checkout.
  mkdirSync(path.join(f.main, ".xenomoon"), { recursive: true });
  writeFileSync(path.join(f.main, ".xenomoon", "settings.json"), JSON.stringify({ github: { user: "acme-bot", commitEmail: "bot@example.invalid" } })); // prettier-ignore
  const restore = startedOn(path.join(f.main, ".xenomoon", "settings.json")); // the server as started on it (#140)
  try {
    assert.throws(() => update(f), /bot@example\.invalid[\s\S]*The merge stays in progress; nothing committed\./); // prettier-ignore
  } finally {
    restore();
  }
  assert.equal(merging(f.wt), true);
});

test('How far "no commit" → refused before the merge, and before the commit of a merge in progress', () => {
  const f = fixture("howfar", { extra: true });
  const head = git(f.wt, ["rev-parse", "HEAD"]);
  const howFar = () => "How far is no commit.";
  assert.throws(() => update(f, { howFar }), /the issue's How far line refuses this commit:\n {2}How far is no commit\./); // prettier-ignore
  assert.equal(merging(f.wt), false, "nothing merged");
  assert.equal(git(f.wt, ["rev-parse", "HEAD"]), head);
  assert.equal(update(f).code, 1);
  writeFileSync(path.join(f.wt, "notes.txt"), "both\n");
  git(f.wt, ["add", "notes.txt"]);
  assert.throws(() => update(f, { howFar }), /How far line refuses this commit/);
  assert.equal(merging(f.wt), true, "nothing committed");
});

test("an open PR → refused, naming pr update --resolve; an unreadable PR → stopped; nothing merged", () => {
  const f = fixture("refusals");
  const head = git(f.wt, ["rev-parse", "HEAD"]);
  assert.throws(() => update(f, { readPr: () => ({ state: "open", pr: 12 }) }), /fix\/180-merge-main has an open pull request \(#12\); nothing done\. Run `issuekit pr update 12 --resolve` instead\./); // prettier-ignore
  assert.throws(() => update(f, { readPr: () => ({ state: "unreadable", reason: "gh failed" }) }), /the open pull request of fix\/180-merge-main could not be read \(gh failed\); nothing done\./); // prettier-ignore
  assert.equal(merging(f.wt), false);
  assert.equal(git(f.wt, ["rev-parse", "HEAD"]), head);
});

test("the main checkout on another issue's branch, or on the dev/prod branch → refused, nothing merged", () => {
  const f = fixture("owner");
  git(f.main, ["checkout", "-q", "-b", "fix/181-other"]);
  const head = git(f.main, ["rev-parse", "HEAD"]);
  const locate = () => ({ worktree: f.main, branch: "fix/181-other", head: "", main: f.main });
  assert.throws(() => update(f, { locate }), /is on fix\/181-other, which is not issue #180's branch/); // prettier-ignore
  // A dev branch named like issue 180's: only the dev/prod guard refuses it.
  git(f.main, ["checkout", "-q", "-b", "team/180-dev"]);
  const onDev = () => ({ worktree: f.main, branch: "team/180-dev", head: "", main: f.main });
  assert.throws(() => update(f, { locate: onDev, guarded: ["team/180-dev", "main"] }), /is on team\/180-dev, a base branch/); // prettier-ignore
  assert.equal(merging(f.main), false);
  assert.equal(git(f.main, ["rev-parse", "HEAD"]), head);
});

test("the issue cannot be read → refused, nothing merged; on a merge in progress → not committed", () => {
  const f = fixture("unreadable", { extra: true });
  const head = git(f.wt, ["rev-parse", "HEAD"]);
  const failed = { howFar: undefined, gh: () => ({ status: 1, out: "", err: "boom" }) };
  const garbled = { howFar: undefined, gh: () => ({ status: 0, out: "not json", err: "" }) };
  assert.throws(() => update(f, failed), /issue #180 could not be read from acme\/app \(gh exited 1\), so its How far line is unknown; nothing done\./); // prettier-ignore
  assert.throws(() => update(f, garbled), /issue #180 could not be read/);
  for (const out of ["[]", "{}"]) {
    const notIssue = { howFar: undefined, gh: () => ({ status: 0, out, err: "" }) };
    assert.throws(() => update(f, notIssue), /issue #180 could not be read/, out);
  }
  assert.equal(merging(f.wt), false, "nothing merged");
  assert.equal(git(f.wt, ["rev-parse", "HEAD"]), head);
  assert.equal(update(f).code, 1);
  writeFileSync(path.join(f.wt, "notes.txt"), "both\n");
  git(f.wt, ["add", "notes.txt"]);
  assert.throws(() => update(f, failed), /issue #180 could not be read/);
  assert.equal(merging(f.wt), true, "nothing committed");
});

test("the worktree pushes to another repo than the code repo named → refused, nothing merged", () => {
  const f = fixture("samerepo");
  const head = git(f.wt, ["rev-parse", "HEAD"]);
  const repos = () => ({ code: "acme/other", issues: "acme/other", form: /** @type {const} */ ("words") }); // prettier-ignore
  assert.throws(() => update(f, { repos }), /read from acme\/other, but the worktree .* pushes to acme\/app \(remote origin\); nothing done\./); // prettier-ignore
  assert.equal(merging(f.wt), false);
  assert.equal(git(f.wt, ["rev-parse", "HEAD"]), head);
});
