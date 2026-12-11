// `issuekit pr update <PR#> --resolve` (#172) on real temporary git repositories: a bare "remote",
// a clone with the pull request's head branch in a linked worktree, and a second clone that moves
// the base. The pull request is read through an injected reader; nothing reaches a network.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"; // prettier-ignore
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { formatReviewReceipt } from "../../lib/merge-decision.js";
import { readLibrary, syncIndex } from "../features/library/library-io.js";
import { resolvePr } from "./issuekit-plumb.resolve.js";
import { conflictBlocker } from "./issuekit-plumb.js";
import { pushGateVerdict } from "./issuekit-push.js";

const ROOT = realpathSync(mkdtempSync(path.join(os.tmpdir(), "ik-resolve-")));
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
const BRANCH = "fix/1-add-finding";
const KIND = "docs/library/findings";
const GH_URL = "https://github.com/acme/app.git";

/** @param {string} cwd @param {string[]} args */
function git(cwd, args) {
  const r = spawnSync("git", args, { cwd, encoding: "utf8" });
  assert.equal(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
}
/** Write a finding record and generate its kind index, as the library does. @param {string} dir
 * @param {string} slug @param {string} [title] */
function addRecord(dir, slug, title = `Finding ${slug}`) {
  const kind = path.join(dir, KIND);
  mkdirSync(kind, { recursive: true });
  writeFileSync(path.join(kind, `${slug}.md`), `---\ntitle: ${title}\ndescription: about ${slug}\nstatus: stable\n---\n\nBody of ${slug}.\n`); // prettier-ignore
  const root = path.dirname(kind);
  const kd = readLibrary(root, { strict: false }).find((k) => k.kind === "findings");
  if (kd) syncIndex(kd, true);
}
/** @param {string} dir @param {string} msg */
const commitAll = (dir, msg) => {
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-q", "-m", msg]);
};

/**
 * A remote whose `main` holds finding `a`; a clone `main` with the branch in the worktree `wt`
 * (finding `b` added there and committed); a clone `other` that pushed finding `c` to main. So the
 * index conflicts. `extra` also makes `notes.txt` conflict; `record` makes record `a` conflict.
 * The clones' `origin` reads as github.com/acme/app (an `insteadOf` maps it to the bare repo).
 * @param {string} name @param {{ extra?: boolean, record?: boolean }} [o] */
function fixture(name, o = {}) {
  const root = path.join(ROOT, name);
  const remote = path.join(root, "remote.git");
  const main = path.join(root, "main");
  const wt = path.join(root, "wt");
  const other = path.join(root, "other");
  mkdirSync(root, { recursive: true });
  git(root, ["init", "-q", "--bare", "-b", "main", remote]);
  git(root, ["clone", "-q", remote, main]);
  git(main, ["config", `url.${remote}.insteadOf`, GH_URL]);
  git(main, ["remote", "set-url", "origin", GH_URL]);
  writeFileSync(path.join(main, "notes.txt"), "one\n");
  mkdirSync(path.join(main, KIND), { recursive: true });
  writeFileSync(path.join(main, KIND, "index.md"), "# Findings\n\nThe project's findings.\n");
  addRecord(main, "a");
  commitAll(main, "chore: library");
  git(main, ["push", "-q", "origin", "main"]);
  git(main, ["worktree", "add", "-q", "-b", BRANCH, wt]);
  git(wt, ["push", "-q", "-u", "origin", BRANCH]);
  addRecord(wt, "b");
  if (o.record) addRecord(wt, "a", "Finding a-branch");
  if (o.extra) writeFileSync(path.join(wt, "notes.txt"), "branch\n");
  commitAll(wt, "docs: finding b (#1)");
  git(root, ["clone", "-q", remote, other]);
  addRecord(other, "c");
  if (o.record) addRecord(other, "a", "Finding a-base");
  if (o.extra) writeFileSync(path.join(other, "notes.txt"), "base\n");
  commitAll(other, "docs: finding c (#2)");
  git(other, ["push", "-q", "origin", "main"]);
  return { root, remote, main, wt, other };
}

const OPEN = { headRefName: BRANCH, baseRefName: "main", state: "OPEN" };
/** Run the verb from `cwd` for PR #7. @param {string} cwd @param {object} [pr] */
const resolve = (cwd, pr = OPEN, repo = "acme/app") => resolvePr("7", {}, { cwd, repo, readPr: () => pr }); // prettier-ignore
/** @param {string} wt */
const merging = (wt) => spawnSync("git", ["rev-parse", "-q", "--verify", "MERGE_HEAD"], { cwd: wt }).status === 0; // prettier-ignore

test("index-only conflict → regenerated from both sides' records, merge committed, nothing pushed", () => {
  const f = fixture("index-only");
  const remoteTip = git(f.remote, ["rev-parse", BRANCH]);
  const r = resolve(f.main);
  assert.equal(r.code, 0, r.lines.join("\n"));
  assert.match(r.lines.join("\n"), new RegExp(`regenerated ${KIND}/index.md from its records`));
  assert.match(r.lines.join("\n"), /merged ✓ origin\/main into fix\/1-add-finding \(PR #7\)/);
  assert.match(r.lines.join("\n"), /next: call publish for the issue \(it pushes and reviews the new head\)/); // prettier-ignore
  const index = readFileSync(path.join(f.wt, KIND, "index.md"), "utf8");
  assert.match(index, /^# Findings\n\nThe project's findings\.\n\n- \[Finding a\]\(a\.md\)/);
  for (const s of ["a", "b", "c"]) assert.match(index, new RegExp(`\\(${s}\\.md\\)`));
  assert.doesNotMatch(index, /<<<<<<<|>>>>>>>/);
  assert.equal(merging(f.wt), false);
  assert.equal(git(f.wt, ["log", "-1", "--format=%s"]), `merge: main into ${BRANCH} (PR #7)`);
  assert.equal(git(f.wt, ["rev-list", "--parents", "-n", "1", "HEAD"]).split(" ").length, 3);
  assert.equal(git(f.wt, ["status", "--porcelain"]), "");
  assert.equal(git(f.remote, ["rev-parse", BRANCH]), remoteTip, "nothing pushed");
});

test("another file conflicts → merge left open, files listed, exit 1; resolved and added → committed", () => {
  const f = fixture("other-file", { extra: true });
  const r = resolve(f.main);
  assert.equal(r.code, 1);
  const out = r.lines.join("\n");
  assert.match(out, /conflicts left in the merge of origin\/main into fix\/1-add-finding:\n {2}notes\.txt\n/); // prettier-ignore
  assert.match(out, new RegExp(`resolve them in ${f.wt}, \`git add\` each, then run \`issuekit pr update 7 --resolve\` again`)); // prettier-ignore
  assert.equal(merging(f.wt), true);
  writeFileSync(path.join(f.wt, "notes.txt"), "both\n");
  git(f.wt, ["add", "notes.txt"]);
  const again = resolve(f.wt);
  assert.equal(again.code, 0, again.lines.join("\n"));
  assert.equal(merging(f.wt), false);
  assert.equal(git(f.wt, ["log", "-1", "--format=%s"]), `merge: main into ${BRANCH} (PR #7)`);
});

test("re-run with a staged file the merge does not change, or an unstaged change → refused, naming it; nothing committed", () => {
  const f = fixture("foreign-staged", { extra: true });
  assert.equal(resolve(f.main).code, 1);
  writeFileSync(path.join(f.wt, "notes.txt"), "both\n");
  writeFileSync(path.join(f.wt, "stray.txt"), "unrelated\n");
  git(f.wt, ["add", "notes.txt", "stray.txt"]);
  const r = resolve(f.main);
  assert.equal(r.code, 1, r.lines.join("\n"));
  assert.match(r.lines.join("\n"), /changes that are not this merge's; nothing committed:\n {2}stray\.txt \(staged, but the merge does not change it: unstage it\)/); // prettier-ignore
  assert.equal(merging(f.wt), true);
  git(f.wt, ["rm", "-q", "--cached", "stray.txt"]);
  writeFileSync(path.join(f.wt, KIND, "b.md"), "edited by hand\n");
  const u = resolve(f.main);
  assert.equal(u.code, 1, u.lines.join("\n"));
  assert.match(u.lines.join("\n"), new RegExp(`  ${KIND}/b\\.md \\(changed, not staged`));
  assert.equal(merging(f.wt), true);
});

test("a conflicted record of the kind → its index waits; the record resolved by hand is listed in the committed index", () => {
  const f = fixture("record-clash", { record: true });
  const r = resolve(f.main);
  assert.equal(r.code, 1, r.lines.join("\n"));
  const out = r.lines.join("\n");
  assert.doesNotMatch(out, /regenerated/);
  assert.match(out, new RegExp(`  ${KIND}/a\\.md\n  ${KIND}/index\\.md\n`));
  addRecord(f.wt, "a", "Finding a-both"); // the developer's resolution (the index it writes is replaced)
  git(f.wt, ["add", `${KIND}/a.md`]);
  const again = resolve(f.wt);
  assert.equal(again.code, 0, again.lines.join("\n"));
  assert.match(again.lines.join("\n"), new RegExp(`regenerated ${KIND}/index.md from its records`));
  const index = readFileSync(path.join(f.wt, KIND, "index.md"), "utf8");
  assert.match(index, /\[Finding a-both\]\(a\.md\)/);
  for (const s of ["b", "c"]) assert.match(index, new RegExp(`\\(${s}\\.md\\)`));
  assert.equal(git(f.wt, ["status", "--porcelain"]), "");
});

test("the worktree's remote is another repository than the pull request's → refused, naming both; nothing merged", () => {
  const f = fixture("other-repo");
  assert.throws(() => resolve(f.main, OPEN, "acme/other"), /PR #7 was read from acme\/other, but the worktree .* pushes to acme\/app \(remote origin\); nothing done/); // prettier-ignore
  assert.equal(merging(f.wt), false);
});

test("conflict markers left in an added file → refused, nothing committed", () => {
  const f = fixture("markers", { extra: true });
  assert.equal(resolve(f.main).code, 1);
  git(f.wt, ["add", "notes.txt"]); // added with its markers still in it
  const r = resolve(f.main);
  assert.equal(r.code, 1);
  assert.match(r.lines.join("\n"), /conflict markers are left; nothing committed:\n {2}notes\.txt:1: leftover conflict marker/); // prettier-ignore
  assert.equal(merging(f.wt), true);
});

test("dirty tree → refused, naming the files; nothing merged", () => {
  const f = fixture("dirty");
  writeFileSync(path.join(f.wt, "notes.txt"), "edited\n");
  assert.throws(() => resolve(f.main), /uncommitted changes; nothing merged[^]*notes\.txt/);
  assert.equal(merging(f.wt), false);
});

test("already up to date → said so, exit 0, no commit", () => {
  const f = fixture("up-to-date");
  git(f.wt, ["pull", "-q", "--no-rebase", "--no-edit", "-X", "theirs", "origin", "main"]);
  const head = git(f.wt, ["rev-parse", "HEAD"]);
  const r = resolve(f.main);
  assert.equal(r.code, 0);
  assert.match(r.lines.join("\n"), /^up to date: fix\/1-add-finding already contains origin\/main; nothing merged, nothing committed\.$/); // prettier-ignore
  assert.equal(git(f.wt, ["rev-parse", "HEAD"]), head);
});

test("no local worktree of the head branch → refused, saying so", () => {
  const f = fixture("no-tree");
  assert.throws(
    () => resolve(f.main, { ...OPEN, headRefName: "fix/9-elsewhere" }),
    /no local worktree has fix\/9-elsewhere \(the head branch of PR #7\) checked out; nothing done/,
  );
});

test("a foreign merge in progress → refused, nothing committed", () => {
  const f = fixture("foreign");
  // A merge of another commit than origin/main: a side branch made from the base's parent.
  git(f.main, ["commit", "-q", "--allow-empty", "-m", "unrelated"]);
  git(f.main, ["branch", "-f", "side", "HEAD"]);
  git(f.wt, ["merge", "--no-commit", "--no-ff", "side"]);
  assert.equal(merging(f.wt), true);
  assert.throws(() => resolve(f.main), /a merge is in progress in .* it is not this verb's merge; nothing committed/); // prettier-ignore
  assert.equal(merging(f.wt), true);
});

test("the conflict blockers name the verb: push-check's text, and its STOP becomes a FLAG once the tip contains the base", () => {
  assert.equal(conflictBlocker(7), "mergeable=CONFLICTING (needs conflict resolution: `issuekit pr update 7 --resolve`)"); // prettier-ignore
  const checks = { kind: /** @type {const} */ ("pr"), pr: 7, failed: [], pending: [], hard: [conflictBlocker(7)], headSha: "", headRel: /** @type {const} */ ("unknown"), detail: "PR #7" }; // prettier-ignore
  const facts = { branch: BRANCH, current: BRANCH, remote: "origin", upstream: `origin/${BRANCH}`, setUpstream: false, dirty: [], ahead: 1, behind: 0, tip: "f".repeat(40), commits: [], rangeError: null, issues: [], checks, doctrine: null, reaches: null }; // prettier-ignore
  const open = pushGateVerdict(facts);
  assert.ok(open.stops.some((s) => s.includes("`issuekit pr update 7 --resolve`")), open.stops.join("\n")); // prettier-ignore
  const done = pushGateVerdict({ ...facts, checks: { ...checks, resolved: "origin/main" } });
  assert.ok(!done.stops.some((s) => s.includes("CONFLICTING")), done.stops.join("\n"));
  assert.ok(done.flags.some((s) => /already contains origin\/main, so this push resolves it/.test(s))); // prettier-ignore
});

test("pr merge --when-green on a conflicting pull request names `issuekit pr update <PR#> --resolve`", () => {
  const bin = path.join(ROOT, "bin");
  mkdirSync(bin, { recursive: true });
  writeFileSync(path.join(bin, "gh"), `#!/bin/sh\ncase "$1 $2" in\n  "pr view") printf '%s\\n' "$IK_PR" ;;\n  "issue view") printf '{"title":"Add thing","body":"How far: merged"}\\n' ;;\n  *) echo '{}' ;;\nesac\n`); // prettier-ignore
  chmodSync(path.join(bin, "gh"), 0o755);
  const dir = path.join(ROOT, "project");
  mkdirSync(path.join(dir, ".xenomoon"), { recursive: true });
  writeFileSync(path.join(dir, ".xenomoon", "settings.json"), JSON.stringify({ github: { user: "acme-bot", commitEmail: "dev@example.invalid" }, waysOfWorking: { way: "pr-into-main", main: "main", goLive: "none" } })); // prettier-ignore
  const head = "a".repeat(40);
  const receipt = formatReviewReceipt({ sha: head, verdict: "pass", counts: { p0: 0, p1: 0, p2: 0, p3: 0 } }); // prettier-ignore
  const pr = JSON.stringify({ title: "Add thing (#5)", body: "Refs #5", baseRefName: "main", headRefOid: head, comments: [{ body: receipt }], state: "OPEN", mergeable: "CONFLICTING", statusCheckRollup: [] }); // prettier-ignore
  const env = { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}`, XENOMOON_GH_IDENTITY: "acme-bot", IK_PR: pr }; // prettier-ignore
  const cli = fileURLToPath(new URL("./issuekit.js", import.meta.url));
  const r = spawnSync(process.execPath, [cli, "pr", "merge", "7", "--when-green", "--repo", "acme-co/acme-api"], { cwd: dir, env, encoding: "utf8" }); // prettier-ignore
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /mergeable=CONFLICTING \(needs conflict resolution: `issuekit pr update 7 --resolve`\)/); // prettier-ignore
  assert.match(r.stderr, /a conflict\? `issuekit pr update 7 --resolve`/);
});
