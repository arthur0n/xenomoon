// publishLesson (#147): one lesson becomes a pull request from a temporary worktree. Real git on one
// local bare repo (it plays the HTTPS address); gh is always faked.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { run } from "../../cli/issuekit-lib.js";
import { PACK_TAKEN } from "./promote-lesson.js";
import { LESSON_LINE, publishLesson } from "./promote-lesson.publish.js";

const CLIENT = "Zorblaxcorp";
const PR_URL = "https://github.com/owner/fw/pull/7";
let root = "";
let bare = "";
let fw = "";
/** @type {string | undefined} */
let savedTerms;

/** @param {string} cwd @param {string[]} args */
const git = (cwd, args) => run("git", ["-C", cwd, ...args]).out;

before(() => {
  savedTerms = process.env.XENOMOON_DENYLIST_TERMS;
  process.env.XENOMOON_DENYLIST_TERMS = CLIENT;
  root = mkdtempSync(path.join(tmpdir(), "xm-lesson-pub-"));
  bare = path.join(root, "bare.git");
  fw = path.join(root, "fw");
  run("git", ["init", "--quiet", "--bare", "-b", "main", bare]);
  run("git", ["clone", "--quiet", bare, fw]);
  git(fw, ["config", "user.name", "tester"]);
  git(fw, ["config", "user.email", "tester"]);
  writeFileSync(path.join(fw, "README.md"), "framework\n");
  git(fw, ["add", "README.md"]);
  git(fw, ["commit", "--quiet", "-m", "init"]);
  git(fw, ["push", "--quiet", "origin", "main"]);
  git(fw, ["switch", "--quiet", "-c", "work"]);
  writeFileSync(path.join(fw, "README.md"), "framework, edited and not committed\n");
  writeFileSync(path.join(fw, "loose.txt"), "untracked\n");
});

after(() => {
  if (savedTerms === undefined) delete process.env.XENOMOON_DENYLIST_TERMS;
  else process.env.XENOMOON_DENYLIST_TERMS = savedTerms;
  rmSync(root, { recursive: true, force: true });
});

/** @param {string} slug @param {string} [extra] @returns {import("./promote-lesson.js").Lesson} */
const lessonOf = (slug, extra = "") => ({
  kind: "findings",
  slug,
  relPath: `findings/${slug}.md`,
  text: `---\ntype: findings\ntitle: Retries stop\ndescription: retries back off and stop after a limit\n---\n\nA retry without a limit turns one slow call into a storm.${extra}\n`,
  title: "Retries stop",
  description: "retries back off and stop after a limit",
  source: { file: "", audience: "client", sha256: "" },
});

/** @typedef {{ cmd: string, args: string[], env?: Record<string, string | undefined> }} Call */

/** A recording exec: git runs for real, gh is faked (`open`: the open PR it lists).
 * @param {{ open?: { number: number, url: string } | null, throwOn?: string }} [opts] */
function makeExec({ open = null, throwOn } = {}) {
  /** @type {Call[]} */
  const calls = [];
  /** @type {import("../../core/framework-publish.js").Exec} */
  const exec = (cmd, args, opts = {}) => {
    calls.push({ cmd, args, env: opts.env });
    if (cmd === "git" && args[0] === throwOn) throw new Error("git stopped");
    if (cmd !== "gh") return run(cmd, args, opts);
    if (args[1] === "list") return { status: 0, out: JSON.stringify(open ? [open] : []), err: "" };
    return { status: 0, out: PR_URL, err: "" };
  };
  return { exec, calls };
}

/** @param {ReturnType<typeof makeExec>["exec"]} exec @param {object} [more] */
const depsOf = (exec, more = {}) => ({
  exec,
  httpsUrl: () => ({ url: bare, repo: "owner/fw" }),
  ownerEnv: () => ({ env: { ...process.env, LESSON_OWNER: "yes" } }),
  ...more,
});

const PROJECT = { denylist: ["quuxlantis"], businessTerms: [] };

/** @param {import("./promote-lesson.js").Lesson} lesson @param {object} deps */
const publish = (lesson, deps) =>
  publishLesson({ frameworkDir: fw, domain: "webapp", lesson, project: PROJECT }, deps);

/** The remote branch's sha, or "" when it does not exist. @param {string} slug */
const remoteSha = (slug) =>
  run("git", ["-C", bare, "rev-parse", "--verify", "--quiet", `lesson/webapp-findings-${slug}`], {
    allowFail: true,
  }).out;

/** The checkout's branch, status and working text. */
const checkoutState = () => ({
  branch: git(fw, ["rev-parse", "--abbrev-ref", "HEAD"]),
  status: git(fw, ["status", "--porcelain"]),
  readme: readFileSync(path.join(fw, "README.md"), "utf8"),
  branches: git(fw, ["branch", "--list"]),
  worktrees: git(fw, ["worktree", "list", "--porcelain"]),
});

/** @param {{ ok: boolean, refusal?: string }} out @param {RegExp} re */
function refused(out, re) {
  assert.equal(out.ok, false);
  if (!out.ok && "refusal" in out) assert.match(String(out.refusal), re);
}

test("a lesson is one two-file commit on its branch and a PR without a label; the checkout is untouched", () => {
  const before = checkoutState();
  const { exec, calls } = makeExec();
  const out = publish(lessonOf("first"), depsOf(exec));
  assert.deepEqual(out, {
    ok: true,
    url: PR_URL,
    branch: "lesson/webapp-findings-first",
    existing: false,
  });
  assert.deepEqual(checkoutState(), before);
  const sha = remoteSha("first");
  const files = git(bare, ["show", "--name-only", "--format=%s", sha]).split("\n");
  assert.deepEqual(files, [
    "feat(webapp): lesson findings/first",
    "",
    "domains/webapp/plugin/library/findings/first.md",
    "domains/webapp/plugin/library/findings/index.md",
  ]);
  const create = calls.find((c) => c.cmd === "gh" && c.args[1] === "create");
  assert.ok(create);
  assert.ok(!create.args.includes("--label"));
  assert.equal(create.args[create.args.indexOf("--title") + 1], "lesson(webapp): Retries stop");
  const body = create.args[create.args.indexOf("--body") + 1];
  assert.equal(body, `retries back off and stop after a limit\n\n${LESSON_LINE}`);
});

test("every git and gh child gets the owner's env", () => {
  const { exec, calls } = makeExec();
  assert.equal(publish(lessonOf("env"), depsOf(exec)).ok, true);
  const children = calls.filter((c) => c.cmd === "git" || c.cmd === "gh");
  assert.ok(children.length > 8);
  for (const c of children) assert.equal(c.env?.LESSON_OWNER, "yes", c.args.join(" "));
});

test("a client name in the record is refused before any push", () => {
  const { exec, calls } = makeExec();
  refused(
    publish(lessonOf("named", ` Built for ${CLIENT}.`), depsOf(exec)),
    /the name check refused[\s\S]*Zorblaxcorp/,
  );
  assert.equal(remoteSha("named"), "");
  assert.ok(!calls.some((c) => c.args[0] === "push"));
  assert.equal(checkoutState().worktrees.split("worktree ").length, 2);
});

test("a contamination signal in the record is refused before any push", () => {
  const { exec } = makeExec();
  const out = publish(lessonOf("mapped", " It fits our project stack."), depsOf(exec));
  refused(out, /contamination check refused[\s\S]*one-project-mapping/);
  assert.equal(remoteSha("mapped"), "");
});

test("a client name in the title is refused before any git child", () => {
  const { exec, calls } = makeExec();
  const lesson = { ...lessonOf("titled"), title: `Retries at ${CLIENT}` };
  refused(publish(lesson, depsOf(exec)), /Zorblaxcorp/);
  assert.ok(!calls.some((c) => c.cmd === "git"));
});

// The next two reuse the branch the first test pushed (tests in a file run in order).
test("the same text on an existing branch makes no second commit and returns the open PR", () => {
  const sha = remoteSha("first");
  assert.notEqual(sha, "");
  const open = { number: 7, url: PR_URL };
  const out = publish(lessonOf("first"), depsOf(makeExec({ open }).exec));
  assert.deepEqual(out, {
    ok: true,
    url: PR_URL,
    branch: "lesson/webapp-findings-first",
    existing: true,
  });
  assert.equal(remoteSha("first"), sha);
});

test("a different text on an existing branch is refused, naming the branch; the worktree is gone", () => {
  const out = publish(lessonOf("first", " Changed."), depsOf(makeExec().exec));
  refused(out, /lesson\/webapp-findings-first[\s\S]*delete that branch, or rename the lesson/);
  const state = checkoutState();
  assert.equal(state.worktrees.split("worktree ").length, 2);
  assert.doesNotMatch(state.branches, /lesson\//);
});

test("a thrown error still removes the worktree and the local branch", () => {
  const tmp = mkdtempSync(path.join(root, "tmp-"));
  const { exec } = makeExec({ throwOn: "commit" });
  assert.throws(() => publish(lessonOf("thrown"), depsOf(exec, { tmp })), /git stopped/);
  const state = checkoutState();
  assert.equal(state.worktrees.split("worktree ").length, 2);
  assert.doesNotMatch(state.branches, /lesson\//);
  assert.equal(existsSync(tmp) && run("ls", ["-A", tmp]).out, "");
});

test("this function's own worktree left by a crashed run on the same branch is removed first; one on a longer branch is untouched", () => {
  const tmp = mkdtempSync(path.join(root, "tmp-"));
  const left = path.join(mkdtempSync(path.join(tmp, "xm-lesson-wt-")), "wt");
  const longer = path.join(mkdtempSync(path.join(tmp, "xm-lesson-wt-")), "wt");
  git(fw, ["worktree", "add", "--quiet", "-b", "lesson/webapp-findings-crashed", left, "main"]);
  git(fw, ["worktree", "add", "--quiet", "-b", "lesson/webapp-findings-crashed-too", longer, "main"]); // prettier-ignore
  const out = publish(lessonOf("crashed"), depsOf(makeExec().exec, { tmp }));
  assert.equal(out.ok, true, out.ok ? "" : out.refusal);
  assert.equal(existsSync(left), false);
  assert.equal(existsSync(longer), true);
  git(fw, ["worktree", "remove", "--force", longer]);
  git(fw, ["branch", "-D", "lesson/webapp-findings-crashed-too"]);
});

test("a worktree elsewhere on the same branch is refused and kept", () => {
  const other = path.join(root, "other-wt");
  git(fw, ["worktree", "add", "--quiet", "-b", "lesson/webapp-findings-mine", other, "main"]);
  const { exec, calls } = makeExec();
  refused(publish(lessonOf("mine"), depsOf(exec)), /checked out in .*other-wt, a worktree this promotion did not make/); // prettier-ignore
  assert.ok(!calls.some((c) => ["ls-remote", "fetch", "push"].includes(String(c.args[0]))));
  assert.equal(existsSync(other), true);
  assert.match(git(fw, ["branch", "--list"]), /lesson\/webapp-findings-mine$/m);
  git(fw, ["worktree", "remove", "--force", other]);
  git(fw, ["branch", "-D", "lesson/webapp-findings-mine"]);
});

test("a local branch of that name this function did not make is refused and kept", () => {
  git(fw, ["branch", "lesson/webapp-findings-local", "main"]);
  refused(publish(lessonOf("local"), depsOf(makeExec().exec)), /local branch lesson\/webapp-findings-local exists that this promotion did not make/); // prettier-ignore
  assert.match(git(fw, ["branch", "--list"]), /lesson\/webapp-findings-local/);
  git(fw, ["branch", "-D", "lesson/webapp-findings-local"]);
});

test("a project name in the slug is refused before any git child", () => {
  const { exec, calls } = makeExec();
  refused(publish(lessonOf("quuxlantis-retries"), depsOf(exec)), /names the project[\s\S]*quuxlantis/); // prettier-ignore
  assert.ok(!calls.some((c) => c.cmd === "git"));
});

test("a git url rewrite of the address refuses before any network step", () => {
  git(fw, ["config", "url.ssh://nowhere.invalid/x.insteadOf", bare]);
  try {
    const { exec, calls } = makeExec();
    refused(publish(lessonOf("rewritten"), depsOf(exec)), /url\.ssh:\/\/nowhere\.invalid\/x\.insteadof/); // prettier-ignore
    assert.ok(!calls.some((c) => ["ls-remote", "fetch", "push"].includes(String(c.args[0]))));
  } finally {
    git(fw, ["config", "--unset", "url.ssh://nowhere.invalid/x.insteadOf"]);
  }
});

/** Run `fn` with a conditional include `[includeIf "<cond>"]` in the checkout's config whose file
 * rewrites the address; the include and its file are removed after. @param {string} cond @param {() => void} fn */
function withIncludedRewrite(cond, fn) {
  const inc = path.join(root, "rewrite.gitconfig");
  writeFileSync(inc, `[url "ssh://nowhere.invalid/x"]\n\tinsteadOf = ${bare}\n`);
  git(fw, ["config", `includeIf.${cond}.path`, inc]);
  try {
    fn();
  } finally {
    git(fw, ["config", "--remove-section", `includeIf.${cond}`]);
    rmSync(inc);
  }
}

test("a rewrite included only on the lesson branch (onbranch) refuses before the push, and cleans up", () => {
  withIncludedRewrite("onbranch:lesson/**", () => {
    const { exec, calls } = makeExec();
    const before = checkoutState();
    refused(publish(lessonOf("onbranch-rewrite"), depsOf(exec)), /url\.ssh:\/\/nowhere\.invalid\/x\.insteadof/); // prettier-ignore
    assert.ok(!calls.some((c) => c.args[0] === "push"));
    assert.equal(remoteSha("onbranch-rewrite"), "");
    assert.deepEqual(checkoutState(), before);
  });
});

test("a lesson name taken on the freshly fetched main is refused; nothing is pushed", () => {
  const other = path.join(root, "other-clone");
  run("git", ["clone", "--quiet", bare, other]);
  const rel = "domains/webapp/plugin/library/findings/taken.md";
  mkdirSync(path.join(other, path.dirname(rel)), { recursive: true });
  writeFileSync(path.join(other, rel), "someone else's lesson\n");
  git(other, ["add", rel]);
  git(other, ["-c", "user.name=t", "-c", "user.email=t", "commit", "--quiet", "-m", "taken"]);
  git(other, ["push", "--quiet", "origin", "HEAD:main"]);
  const { exec, calls } = makeExec();
  refused(
    publish(lessonOf("taken"), depsOf(exec)),
    new RegExp(PACK_TAKEN.replace(/[.:]/g, "\\$&")),
  );
  assert.ok(!calls.some((c) => c.args[0] === "push"));
  assert.equal(remoteSha("taken"), "");
});

test("the owner env refusal is returned as is, with no git child", () => {
  const { exec, calls } = makeExec();
  const out = publish(lessonOf("owner"), depsOf(exec, { ownerEnv: () => ({ refusal: "log in" }) }));
  assert.deepEqual(out, { ok: false, refusal: "log in" });
  assert.ok(!calls.some((c) => c.cmd === "git"));
});
