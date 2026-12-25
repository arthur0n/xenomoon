// `issuekit branch update <N> --upstream` and `issuekit commit <N>` (#236) on real temporary git
// repositories: a bare base repo (alpha-site), a bare code repo (alpha-app) copied from it, its main
// checkout with the recorded base repo, and issue 236's branch in a linked worktree. Both GitHub
// addresses are mapped to the bare repos by `insteadOf`; the gate, gh and the pull request are
// fakes, so nothing reaches a network.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { branchUpdate } from "./issuekit-plumb.branch-update.js";
import { PIN_FILE } from "./issuekit-plumb.branch-update.upstream.js";
import { resolvePr } from "./issuekit-plumb.resolve.js";
import { cmdCommit } from "./issuekit-commit.js";

const ROOT = realpathSync(mkdtempSync(path.join(os.tmpdir(), "ik-upstream-")));
after(() => {
  rmSync(ROOT, { recursive: true, force: true });
});
Object.assign(process.env, {
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "Dev",
  GIT_AUTHOR_EMAIL: "dev@example.invalid",
  GIT_COMMITTER_NAME: "Dev",
  GIT_COMMITTER_EMAIL: "dev@example.invalid",
});
const BRANCH = "fix/236-take-update";
const BASE_URL = "https://github.com/alpha/alpha-site.git";
const CODE_URL = "https://github.com/alpha/alpha-app.git";
const CODE = "alpha/alpha-app";
const SHARED = "a\nb\nc\nd\ne\nf\n";

/** @param {string} cwd @param {string[]} args */
function git(cwd, args) {
  const r = spawnSync("git", args, { cwd, encoding: "utf8" });
  assert.equal(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
}
/** @param {string} dir @param {Record<string, string>} files @param {string} msg */
function commitFiles(dir, files, msg) {
  for (const [f, body] of Object.entries(files)) writeFileSync(path.join(dir, f), body);
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-q", "-m", msg]);
}

/**
 * The base repo and the code repo copied from it; issue 236's branch in `wt` changes `ours.txt`;
 * then the base repo moves (`theirs`, by default a new `theirs.txt`). `baseRepo` is what the
 * settings record for alpha/alpha-app (undefined: not asked). `branch: false` puts issue 236's
 * commit on main in the main checkout (push-to-main); `ours` replaces that commit's files.
 * @param {string} name @param {{ theirs?: Record<string, string>, baseRepo?: string | null,
 *   branch?: boolean, ours?: Record<string, string> }} [o] */
function fixture(name, o = {}) {
  const root = path.join(ROOT, name);
  const at = (/** @type {string} */ d) => path.join(root, d);
  const [baseBare, codeBare, seed, main, wt] = [at("alpha-site.git"), at("alpha-app.git"), at("seed"), at("main"), at("wt")]; // prettier-ignore
  mkdirSync(root, { recursive: true });
  git(root, ["init", "-q", "--bare", "-b", "main", baseBare]);
  git(root, ["init", "-q", "--bare", "-b", "main", codeBare]);
  git(root, ["clone", "-q", baseBare, seed]);
  commitFiles(seed, { "app.js": "v1\n", "ours.txt": "one\n", "shared.txt": SHARED }, "feat: start (#900)"); // prettier-ignore
  git(seed, ["push", "-q", "origin", "main"]);
  git(seed, ["push", "-q", codeBare, "main"]);
  git(root, ["clone", "-q", codeBare, main]);
  git(main, ["config", `url.${baseBare}.insteadOf`, BASE_URL]);
  git(main, ["config", `url.${codeBare}.insteadOf`, CODE_URL]);
  git(main, ["remote", "set-url", "origin", CODE_URL]);
  if (o.baseRepo !== undefined) {
    mkdirSync(path.join(main, ".xenomoon"), { recursive: true });
    writeFileSync(path.join(main, ".xenomoon", "settings.json"), JSON.stringify({ baseRepo: { [CODE]: o.baseRepo } })); // prettier-ignore
  }
  const tree = o.branch === false ? main : wt;
  if (o.branch !== false) git(main, ["worktree", "add", "-q", "-b", BRANCH, wt, "origin/main"]);
  commitFiles(tree, o.ours ?? { "ours.txt": "ours\n" }, "feat: ours (#236)");
  commitFiles(seed, o.theirs ?? { "theirs.txt": "theirs\n" }, "feat: theirs (#901)");
  git(seed, ["push", "-q", "origin", "main"]);
  return { root, seed, main, tree, base: git(seed, ["rev-parse", "HEAD"]) };
}
const RECORDED = { baseRepo: BASE_URL };

/** @typedef {import("./issuekit-plumb.branch-update.js").BranchUpdateDeps} Deps */
/** `issuekit branch update 236 --upstream` in fixture `f`; How far must not be read.
 * @param {{ main: string, tree: string }} f @param {Deps} [over] */
const update = (f, over = {}) =>
  branchUpdate("236", "main", { upstream: true }, {
    cwd: f.main,
    locate: () => ({ worktree: f.tree, branch: BRANCH, head: "", main: f.main }),
    repos: () => ({ code: CODE, issues: CODE, form: "hash" }),
    readPr: () => ({ state: "none" }),
    howFar: () => { throw new Error("How far was read"); },
    ...over,
  }); // prettier-ignore

/** `issuekit commit 236` in `dir` with a gate answering `decision` and gh printing issue `body`.
 * @param {string} dir @param {{ decision?: string, body?: string }} [o] */
function commit(dir, o = {}) {
  const before = process.cwd();
  /** @type {string[][]} */ const calls = [];
  /** @param {string[]} args */
  const gh = (args) => {
    calls.push(args);
    if (args[1] === "view") return { status: 0, out: JSON.stringify({ body: o.body ?? "How far: push\n" }), err: "" }; // prettier-ignore
    return { status: 0, out: args[0] === "label" ? "[]" : "", err: "" };
  };
  let gateCalls = 0;
  const log = console.log;
  console.log = () => {};
  process.chdir(dir);
  try {
    cmdCommit("236", { repo: CODE, m: "chore: take the base repo update" }, {
      folderRepo: () => ({ repo: CODE, err: "" }),
      askGate: () => (gateCalls++, { decision: o.decision ?? "allow", reason: "no QA pass, no review pass" }),
      gh,
    }); // prettier-ignore
    return { error: null, gateCalls };
  } catch (e) {
    return { error: /** @type {Error} */ (e), gateCalls };
  } finally {
    console.log = log;
    process.chdir(before);
  }
}

/** @param {string} dir */
const mergeHead = (dir) => spawnSync("git", ["rev-parse", "-q", "--verify", "MERGE_HEAD"], { cwd: dir, encoding: "utf8" }).stdout.trim(); // prettier-ignore
/** @param {string} dir */
const parents = (dir) => git(dir, ["rev-list", "--parents", "-n", "1", "HEAD"]).split(" ").slice(1); // prettier-ignore
/** @param {string} dir */
const pinFile = (dir) => path.resolve(dir, git(dir, ["rev-parse", "--git-path", PIN_FILE]));

test("--upstream merges the base repo's newest commit and stops before the commit; issuekit commit makes ONE commit with two parents", () => {
  const f = fixture("lands", RECORDED);
  const start = git(f.tree, ["rev-parse", "HEAD"]);
  const r = update(f);
  assert.equal(r.code, 0, r.lines.join("\n"));
  assert.match(r.lines.join("\n"), /update ✓ https:\/\/github\.com\/alpha\/alpha-site\.git \(\w{7}\) merged into fix\/236-take-update .*NOT committed/); // prettier-ignore
  assert.equal(git(f.tree, ["rev-parse", "HEAD"]), start, "nothing committed");
  assert.equal(mergeHead(f.tree), f.base, "the merge in progress takes the base commit");
  const c = commit(f.tree);
  assert.equal(c.error, null);
  assert.equal(c.gateCalls, 1);
  assert.deepEqual(parents(f.tree), [start, f.base]);
  assert.equal(
    git(f.tree, ["rev-list", "--count", `${start}..HEAD`, "--first-parent"]),
    "1",
    "one commit",
  );
  assert.equal(
    git(f.tree, ["log", "-1", "--format=%s"]),
    "chore: take the base repo update (#236)",
  );
  // Slice 3: the mark that says which commits are the base repo's, as the message's last line.
  assert.equal(git(f.tree, ["log", "-1", "--format=%B"]).trim().split("\n").at(-1), `Base-commit: ${f.base}`); // prettier-ignore
  assert.equal(mergeHead(f.tree), "");
  assert.equal(existsSync(pinFile(f.tree)), false, "the pin is gone after the commit");
});

test("no base repo recorded (not asked, or No base repo) → stopped, naming the question; nothing merged", () => {
  for (const [name, o, why] of /** @type {const} */ ([
    ["unasked", {}, /no base repo is recorded for alpha\/alpha-app: the owner must be asked with the base-repo question/], // prettier-ignore
    ["none", { baseRepo: null }, /alpha\/alpha-app has no base repo: the owner answered "No base repo"; nothing merged/], // prettier-ignore
  ])) {
    const f = fixture(name, o);
    const head = git(f.tree, ["rev-parse", "HEAD"]);
    assert.throws(() => update(f), why);
    assert.equal(mergeHead(f.tree), "", name);
    assert.equal(git(f.tree, ["rev-parse", "HEAD"]), head);
    assert.equal(existsSync(pinFile(f.tree)), false);
  }
});

test("a run again after the base repo moved checks the pin and does not fetch: the commit takes the pinned base commit", () => {
  const f = fixture("rerun", { ...RECORDED, theirs: { "ours.txt": "theirs\n" } });
  const r = update(f);
  assert.equal(r.code, 1);
  assert.match(r.lines.join("\n"), /conflicts left in the merge of .*alpha-site\.git \(\w{7}\) into fix\/236-take-update:\n {2}ours\.txt\n.*then run `issuekit branch update 236 --upstream` again/s); // prettier-ignore
  commitFiles(f.seed, { "later.txt": "later\n" }, "feat: later (#902)");
  git(f.seed, ["push", "-q", "origin", "main"]);
  const later = git(f.seed, ["rev-parse", "HEAD"]);
  writeFileSync(path.join(f.tree, "ours.txt"), "both\n");
  git(f.tree, ["add", "ours.txt"]);
  const again = update(f);
  assert.equal(again.code, 0, again.lines.join("\n"));
  assert.equal(mergeHead(f.tree), f.base);
  const seen = spawnSync("git", ["cat-file", "-e", `${later}^{commit}`], { cwd: f.tree });
  assert.notEqual(seen.status, 0, "the base repo's newer commit was not fetched");
  assert.equal(commit(f.tree).error, null);
  assert.equal(parents(f.tree)[1], f.base);
});

test("another merge in progress is refused at commit and by a run again; nothing committed", () => {
  const f = fixture("foreign", RECORDED);
  git(f.main, ["checkout", "-q", "-b", "side", "origin/main"]);
  commitFiles(f.main, { "side.txt": "side\n" }, "feat: side");
  git(f.main, ["checkout", "-q", "main"]);
  const head = git(f.tree, ["rev-parse", "HEAD"]);
  git(f.tree, ["merge", "-q", "--no-commit", "--no-ff", "side"]);
  const c = commit(f.tree);
  assert.match(c.error?.message ?? "", /a merge is in progress in .* that is not issue #236's base repo update \(no base repo update was started here\)/); // prettier-ignore
  assert.equal(c.gateCalls, 0);
  assert.throws(() => update(f), /not issue #236's base repo update/);
  assert.equal(git(f.tree, ["rev-parse", "HEAD"]), head);
  assert.notEqual(mergeHead(f.tree), "");
});

test("refused without QA and review (the gate asks or denies), and by How far no commit; the update stays in progress", () => {
  const f = fixture("gate", RECORDED);
  const head = git(f.tree, ["rev-parse", "HEAD"]);
  assert.equal(update(f).code, 0);
  assert.match(commit(f.tree, { decision: "ask" }).error?.message ?? "", /the commit gate did not clear this commit \(ask\):\n {2}no QA pass, no review pass/); // prettier-ignore
  assert.match(commit(f.tree, { decision: "deny" }).error?.message ?? "", /the commit gate refused this commit/); // prettier-ignore
  const no = commit(f.tree, { body: "How far: no commit\n" });
  assert.match(no.error?.message ?? "", /How far line refuses this commit/);
  assert.equal(no.gateCalls, 0);
  assert.equal(git(f.tree, ["rev-parse", "HEAD"]), head);
  assert.equal(mergeHead(f.tree), f.base);
});

test("push-to-main: the update runs in the main checkout on main and commits there with two parents", () => {
  const f = fixture("to-main", { ...RECORDED, branch: false });
  const start = git(f.main, ["rev-parse", "HEAD"]);
  const locate = () => ({ worktree: f.main, branch: "main", head: "", main: f.main });
  assert.throws(
    () => update(f, { locate }),
    /is on main, a base branch/,
    "without push-to-main main is refused",
  );
  const r = update(f, { locate, pushToMain: "main" });
  assert.equal(r.code, 0, r.lines.join("\n"));
  assert.equal(mergeHead(f.main), f.base);
  assert.equal(commit(f.main).error, null);
  assert.deepEqual(parents(f.main), [start, f.base]);
  assert.equal(git(f.main, ["branch", "--show-current"]), "main");
});

/** The section of `lines` under the header that starts with `title`: its indented lines.
 * @param {string[]} lines @param {string} title */
function section(lines, title) {
  const at = lines.findIndex((l) => l.startsWith(title));
  assert.ok(at >= 0, `no "${title}" in:\n${lines.join("\n")}`);
  const end = lines.findIndex((l, i) => i > at && !l.startsWith("  "));
  return lines.slice(at + 1, end < 0 ? undefined : end);
}

test("the update prints what review reads, our side only: our resolution, the files both sides changed, our commits; a run again prints the same", () => {
  const f = fixture("review", {
    ...RECORDED,
    ours: { "ours.txt": "ours\n", "shared.txt": SHARED.replace("a\n", "A\n") },
    theirs: { "ours.txt": "theirs\n", "shared.txt": SHARED.replace("f\n", "F\n"), "theirs.txt": "base only\n" }, // prettier-ignore
  });
  assert.equal(update(f).code, 1, "the conflict on ours.txt stops it first");
  writeFileSync(path.join(f.tree, "ours.txt"), "resolved by us\n");
  git(f.tree, ["add", "ours.txt"]);
  const r = update(f);
  assert.equal(r.code, 0, r.lines.join("\n"));
  const review = r.lines.slice(r.lines.indexOf("review, our side only (QA reads the whole merged tree):")); // prettier-ignore
  assert.ok(review.length > 1, r.lines.join("\n"));
  const diff = section(review, "merge diff, what we changed in git's own merge").join("\n");
  assert.match(diff, /^ {2}diff --git a\/ours\.txt b\/ours\.txt$/m);
  assert.match(diff, /^ {2}\+resolved by us$/m);
  assert.doesNotMatch(diff, /shared\.txt|theirs\.txt/, "a clean take of the base is not in the merge diff"); // prettier-ignore
  assert.deepEqual(section(review, "files both sides changed since"), ["  ours.txt", "  shared.txt"]); // prettier-ignore
  const commits = section(review, "our commits, not the base repo's");
  assert.equal(commits.length, 1, commits.join("\n"));
  assert.match(commits[0] ?? "", /^ {2}[0-9a-f]{7,} feat: ours \(#236\)$/);
  assert.doesNotMatch(review.join("\n"), /theirs\.txt|#900|#901/, "nothing of the base repo's own");
  assert.deepEqual(update(f).lines, r.lines, "a run again prints the same");
  // After the update is committed, the next update lists only our commits made since.
  assert.equal(commit(f.tree).error, null);
  commitFiles(f.tree, { "app.js": "v2\n" }, "feat: after (#236)");
  commitFiles(f.seed, { "later.txt": "later\n" }, "feat: later (#902)");
  git(f.seed, ["push", "-q", "origin", "main"]);
  const next = update(f);
  assert.equal(next.code, 0, next.lines.join("\n"));
  assert.deepEqual(section(next.lines, "our commits, not the base repo's").map((l) => l.replace(/^ {2}[0-9a-f]+ /, "")), ["feat: after (#236)"]); // prettier-ignore
  assert.deepEqual(section(next.lines, "merge diff, what we changed in git's own merge"), ["  none"]); // prettier-ignore
});

test("while an update is pinned, plain branch update and pr update --resolve refuse and commit nothing", () => {
  const f = fixture("pinned", RECORDED);
  const head = git(f.tree, ["rev-parse", "HEAD"]);
  assert.equal(update(f).code, 0);
  // origin/main is the base commit too: the ordinary resolvers would take MERGE_HEAD as theirs.
  git(f.seed, ["push", "-q", "-f", path.join(f.root, "alpha-app.git"), "main"]);
  git(f.tree, ["fetch", "-q", "origin"]);
  const why = /a base repo update is in progress in .*; this verb never commits it\. `issuekit commit 236` finishes the update/; // prettier-ignore
  const plain = () => branchUpdate("236", "main", {}, { cwd: f.main, locate: () => ({ worktree: f.tree, branch: BRANCH, head: "", main: f.main }), repos: () => ({ code: CODE, issues: CODE, form: "hash" }), readPr: () => ({ state: "none" }), howFar: () => "" }); // prettier-ignore
  assert.throws(plain, why);
  const readPr = () => ({ headRefName: BRANCH, baseRefName: "main", state: "OPEN" });
  assert.throws(() => resolvePr("7", {}, { cwd: f.main, repo: CODE, readPr }), why);
  assert.equal(git(f.tree, ["rev-parse", "HEAD"]), head, "nothing committed");
  assert.equal(mergeHead(f.tree), f.base);
  assert.equal(existsSync(pinFile(f.tree)), true);
});

test("from the linked issue tree, the base repo recorded in the main checkout is found", () => {
  const f = fixture("from-tree", RECORDED);
  const r = update(f, { cwd: f.tree });
  assert.equal(r.code, 0, r.lines.join("\n"));
  assert.equal(mergeHead(f.tree), f.base);
});

test("an ordinary merge of ours with an edit of its own: the edit is in what review reads", () => {
  const f = fixture("plain-merge", RECORDED);
  git(f.tree, ["switch", "-q", "-c", "side"]);
  commitFiles(f.tree, { "side.txt": "side\n" }, "feat: side");
  git(f.tree, ["switch", "-q", BRANCH]);
  git(f.tree, ["merge", "-q", "--no-ff", "--no-commit", "side"]);
  commitFiles(f.tree, { "evil.txt": "own edit\n" }, "merge: side");
  const r = update(f);
  assert.equal(r.code, 0, r.lines.join("\n"));
  const merges = section(r.lines, "our merges, what each changed beyond git's own merge").join("\n"); // prettier-ignore
  assert.match(merges, /^ {2}[0-9a-f]{7,} merge: side$/m);
  assert.match(merges, /^ {2}\+own edit$/m);
});

test("an update that changes no file still makes the one commit with two parents", () => {
  const f = fixture("empty", { ...RECORDED, theirs: { "ours.txt": "ours\n" } });
  const start = git(f.tree, ["rev-parse", "HEAD"]);
  assert.equal(update(f).code, 0);
  assert.equal(git(f.tree, ["diff", "--cached", "--name-only"]), "", "nothing staged");
  const c = commit(f.tree);
  assert.equal(c.error, null);
  assert.deepEqual(parents(f.tree), [start, f.base]);
});
