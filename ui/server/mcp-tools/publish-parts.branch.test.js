// The cleanup part's delete of the run's own merged branch on origin (#202): exactly one branch, at
// exactly the merged commit, and every case where it stays. Real git and the real `issuekit cleanup`
// on a throwaway bare repository; only the gh reads are answered here.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { baseRepo, cleanRoots, commitFile, git, land, localBranches } from "../cli/issuekit-cleanup.fixture.js"; // prettier-ignore
import { cleanupPart } from "./publish-parts.after.js";
import { runChain } from "../features/tasks/publish-chain.js";
import { defaultRun, io } from "./publish-parts.io.js";
import { deleteMergedBranch } from "./publish-parts.branch.js";
import { BRANCH, HEAD, ctxOf, fail, ok, parts } from "./publish-parts.fixture.js";
import { readOwnState, updateOwnState } from "../../lib/own-folder-changes.js";

/** @typedef {import("./publish-parts.io.js").PublishCtx} PublishCtx */
/** @typedef {import("./publish-parts.io.js").RunOut} RunOut */

process.env.XENOMOON_REGISTRY = join(baseRepo().root, "no-registry.json");
after(cleanRoots);

const MINE = "fix/12-mine";

/** Branch `name` with one commit, pushed to origin, its local branch kept. @returns {string} the commit
 * @param {string} repo @param {string} name @param {string} file */
function pushed(repo, name, file) {
  git(repo, ["switch", "-qc", name, "main"]);
  commitFile(repo, `${file}.txt`, file);
  git(repo, ["push", "-q", "origin", name]);
  const sha = git(repo, ["rev-parse", "HEAD"]);
  git(repo, ["switch", "-q", "main"]);
  return sha;
}

const INTO_MAIN = /** @type {const} */ ({ way: "pr-into-main", main: "main", goLive: "ci" });
/** Each project's landed squash commit on main: the merge commit GitHub names. @type {Map<string, string>} */
const LANDED = new Map();

/** The project after this run pushed and merged `branch` for issue 12, and the ctx the chain hands
 * to cleanup. `github`: the project's settings block of that name.
 * @param {string} [branch] @param {object} [github] */
function merged(branch = MINE, github) {
  const { root, repo } = baseRepo();
  git(join(root, "remote.git"), ["symbolic-ref", "HEAD", "refs/heads/main"]);
  mkdirSync(join(repo, ".xenomoon"));
  writeFileSync(
    join(repo, ".xenomoon", "settings.json"),
    JSON.stringify({ waysOfWorking: INTO_MAIN, github }),
  );
  writeFileSync(join(repo, ".git", "info", "exclude"), ".xenomoon/\n");
  const sha = pushed(repo, branch, "mine");
  land(repo, ["mine"]);
  LANDED.set(repo, git(repo, ["rev-parse", "HEAD"]));
  const ctx = ctxOf({ issue: "12", projectDir: repo, mainDir: repo, worktree: repo, branch, ways: INTO_MAIN, pr: 7, head: sha, pushed: { branch, remote: "origin" }, merged: { branch, sha } }); // prettier-ignore
  return { root, repo, sha, ctx, bare: join(root, "remote.git") };
}

/** The cleanup part's answer with real git; gh is answered here: the merged pull request, and the
 * open ones by side. `before`: runs just before the delete is pushed.
 * @param {PublishCtx} ctx @param {{ view?: object | null, head?: unknown, base?: unknown,
 *   before?: () => void, realOwner?: boolean, unread?: string, mainPrs?: object[], mainView?: object }} [o] `realOwner`: the owner-only check is the
 *   real one, over the project's settings; `unread`: the first git call that starts so fails;
 *   `mainPrs`: the develop → main pull requests GitHub shows merged; `mainView`: the one of `ctx.mainPr`. */
async function cleanup(
  ctx,
  { view = {}, head = [], base = [], before, realOwner, unread, mainPrs = [], mainView } = {},
) {
  let failing = unread;
  /** @type {string[]} */ const pushes = [];
  /** gh's answer: the develop → main pull requests, the issue's pull request, the open ones by side.
   * @param {string[]} args */
  const gh = (args) => {
    if (args[1] === "list" && args.includes("merged")) return ok(JSON.stringify(mainPrs));
    if (args[1] === "view" && ctx.mainPr && args[2] === String(ctx.mainPr)) return ok(JSON.stringify(mainView ?? null)); // prettier-ignore
    const pr = { state: "MERGED", headRefOid: ctx.head, headRefName: ctx.branch, baseRefName: "main", isCrossRepository: false, mergeCommit: { oid: LANDED.get(ctx.mainDir) }, ...view }; // prettier-ignore
    const a = args[1] === "view" ? view && pr : args.includes("--head") ? head : base;
    return a === null ? fail("HTTP 502") : ok(JSON.stringify(a));
  };
  /** @type {import("./publish-parts.io.js").Run} */
  const run = async (cmd, args, opts) => {
    if (cmd === "gh") return gh(args);
    if (failing && args.join(" ").startsWith(failing)) {
      failing = undefined;
      return fail("could not read from remote repository");
    }
    if (cmd === "git" && args[0] === "push") {
      pushes.push(args.join(" "));
      before?.();
    }
    return defaultRun(cmd, args, opts);
  };
  const part = cleanupPart(io(run), realOwner ? undefined : () => null);
  const chain = /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (ctx));
  const r = /** @type {{ ok?: true, note?: string, warn?: string, blocked?: string, text?: string }} */ (await part.run(chain)); // prettier-ignore
  return { r, pushes, text: r.warn ?? r.text ?? "" };
}

/** @param {string} repo */
const onOrigin = (repo) =>
  git(repo, ["ls-remote", "--heads", join(repo, "..", "remote.git")]).split("\n").map((l) => l.split("refs/heads/")[1] ?? "").sort(); // prettier-ignore

test("after the confirmed merge the cleanup marks the own folder changes the issue took landed, and no other issue's", async () => {
  const { repo, ctx } = merged();
  updateOwnState(repo, (s) => {
    s.changes.push({ file: "README.md", why: "order", at: "t", issue: "12", copy: "c1" });
    s.changes.push({ file: "CLAUDE.md", why: "order", at: "t", issue: "13", copy: "c2" });
  });
  await cleanup(ctx);
  const marks = readOwnState(repo).changes.map((c) => [c.issue, c.landed === true]);
  assert.deepEqual(marks, [["12", true], ["13", false]]); // prettier-ignore
});

test("a merge GitHub does not show done (queued, the pull request still open) marks nothing", async () => {
  const { repo, ctx } = merged();
  updateOwnState(repo, (s) => {
    s.changes.push({ file: "README.md", why: "order", at: "t", issue: "12", copy: "c1" });
  });
  await cleanup(ctx, { view: { state: "OPEN" } });
  assert.equal(readOwnState(repo).changes[0]?.landed, undefined);
});

const INTO_DEVELOP = /** @type {const} */ ({ way: "pr-into-develop", main: "main", develop: "develop", goLive: "ci" }); // prettier-ignore

/** The project after issue 12 merged, with one own folder change issue 12 took. @param {string} [branch] */
function mergedWithChange(branch) {
  const fx = merged(branch);
  updateOwnState(fx.repo, (s) => {
    s.changes.push({ file: "README.md", why: "order", at: "t", issue: "12", copy: "c1" });
  });
  return fx;
}

/** The develop way after issue 12 merged into develop (its merge commit M on origin's develop, one
 * commit past `before`, main's tip then). `promote(kind)` brings develop to main on origin by a
 * squash or a real merge and gives the develop → main pull request GitHub would show merged.
 * @param {"merged" | "merged-main"} [howFar] */
function onDevelop(howFar = "merged-main") {
  const fx = mergedWithChange();
  const before = git(fx.repo, ["rev-parse", "HEAD"]);
  git(fx.repo, ["switch", "-qc", "develop", "main"]);
  commitFile(fx.repo, "dev.txt", "issue 12 on develop");
  const m = git(fx.repo, ["rev-parse", "HEAD"]);
  git(fx.repo, ["push", "-q", "origin", "develop"]);
  git(fx.repo, ["switch", "-q", "main"]);
  const ctx = { ...fx.ctx, ways: INTO_DEVELOP, howFar };
  const view = { baseRefName: "develop", mergeCommit: { oid: m } };
  /** @param {"squash" | "merge"} kind @param {string} [head] the pull request's head */
  const promote = (kind, head = m) => {
    if (kind === "squash") {
      git(fx.repo, ["checkout", "-q", "develop", "--", "dev.txt"]);
      git(fx.repo, ["commit", "-qm", "develop into main (squash)"]);
    } else git(fx.repo, ["merge", "-q", "--no-ff", "-m", "develop into main", "develop"]);
    git(fx.repo, ["push", "-q", "origin", "main"]);
    const landed = git(fx.repo, ["rev-parse", "HEAD"]);
    return { number: 8, state: "MERGED", baseRefName: "main", headRefName: "develop", headRefOid: head, mergeCommit: { oid: landed } }; // prettier-ignore
  };
  const landed = () => readOwnState(fx.repo).changes[0]?.landed;
  return { ...fx, ctx, view, before, promote, landed };
}

test("the develop way: develop → main by squash or by a real merge marks the changes landed", async () => {
  for (const kind of /** @type {const} */ (["squash", "merge"])) {
    const d = onDevelop();
    await cleanup(d.ctx, { view: d.view, mainPrs: [d.promote(kind)] });
    assert.equal(d.landed(), true, kind);
  }
});

test("the develop way marks nothing: develop → main not merged yet, its head older than the issue's merge, or the stop at develop", async () => {
  const notYet = onDevelop();
  await cleanup(notYet.ctx, { view: notYet.view });
  assert.equal(notYet.landed(), undefined, "not merged yet");
  const older = onDevelop();
  await cleanup(older.ctx, { view: older.view, mainPrs: [older.promote("squash", older.before)] });
  assert.equal(older.landed(), undefined, "its head does not hold the issue's merge");
  const atDevelop = onDevelop("merged");
  await cleanup(atDevelop.ctx, { view: atDevelop.view, mainPrs: [atDevelop.promote("merge")] });
  assert.equal(atDevelop.landed(), undefined, "the stop is develop");
});

test("the develop way with the develop → main pull request the chain recorded: read by its number", async () => {
  const d = onDevelop();
  const mainView = d.promote("squash");
  await cleanup({ ...d.ctx, mainPr: 8 }, { view: d.view, mainView });
  assert.equal(d.landed(), true);
});

test("a publish resumed after the merge (merge found done, so this call merged nothing) marks the changes landed", async () => {
  const { repo, ctx } = mergedWithChange();
  const { merged: _m, pushed: _p, ...resumed } = ctx;
  await cleanup(resumed);
  assert.equal(readOwnState(repo).changes[0]?.landed, true);
});

test("issue x#12 landing marks its own changes, never those of y#12", async () => {
  const { repo, ctx } = merged("fix/x-12-mine");
  updateOwnState(repo, (s) => {
    s.changes.push({ file: "README.md", why: "order", at: "t", issue: "x#12", copy: "c1" });
    s.changes.push({ file: "CLAUDE.md", why: "order", at: "t", issue: "y#12", copy: "c2" });
  });
  await cleanup({ ...ctx, issue: "x#12", child: "x" });
  const marks = readOwnState(repo).changes.map((c) => [c.issue, c.landed === true]);
  assert.deepEqual(marks, [["x#12", true], ["y#12", false]]); // prettier-ignore
});

test("the run's own merged branch is deleted on origin with a lease on the merged commit, and no other branch", async () => {
  const { repo, sha, ctx } = merged();
  // Every branch the rejected sweep took: each reads as merged by its content or its name.
  pushed(repo, "release/2-0", "rel");
  pushed(repo, "feature/2026-roadmap", "road");
  pushed(repo, "backup/12-keep", "keep");
  pushed(repo, "fix/12-other", "other");
  land(repo, ["rel", "road", "keep", "other"]);
  git(repo, ["push", "-q", "origin", "main~1:refs/heads/fix/15-teammate-fresh"]);
  git(repo, ["switch", "-qc", "fix/16-net-empty", "main"]);
  commitFile(repo, "gone.txt", "work");
  git(repo, ["rm", "-q", "gone.txt"]);
  git(repo, ["commit", "-qm", "removed again"]);
  git(repo, ["commit", "-q", "--allow-empty", "-m", "notes"]);
  git(repo, ["push", "-q", "origin", "fix/16-net-empty"]);
  git(repo, ["switch", "-q", "main"]);
  const others = onOrigin(repo).filter((b) => b !== MINE);
  const { r, pushes } = await cleanup(ctx);
  assert.deepEqual(r, { ok: true });
  assert.deepEqual(pushes, [`push --porcelain --force-with-lease=refs/heads/${MINE}:${sha} origin :refs/heads/${MINE}`]); // prettier-ignore
  assert.deepEqual(onOrigin(repo), others);
  assert.equal(others.length, 7);
  assert.ok(!localBranches(repo).includes(MINE));
});

/** The branch is still on origin after the part, no delete was sent, and the answer says why: a
 * warning (#320), or with `blocked` (the merge is no proven fact, or the branch has more work) a block.
 * @param {ReturnType<typeof merged>} fx @param {Awaited<ReturnType<typeof cleanup>>} got @param {RegExp | string} why
 * @param {boolean} [blocked] */
function stays(fx, got, why, blocked = false) {
  assert.deepEqual(got.pushes, []);
  assert.ok(onOrigin(fx.repo).includes(fx.ctx.branch));
  assert.deepEqual([got.r.ok, got.r.blocked], blocked ? [undefined, "cleanup-left"] : [true, undefined]); // prettier-ignore
  const line = got.text.split("\n").filter((l) => l.includes("still on origin"));
  assert.equal(line.length, 1);
  assert.ok(typeof why === "string" ? line[0]?.endsWith(why) : why.test(line[0] ?? ""), line[0]);
  // A warning names what stays and why, never a command (the main session may not run it).
  if (!blocked) assert.doesNotMatch(got.text, /\bgit |--force|push --|branch -D|:refs\//);
}

test("stays: a branch this call did not both push and merge, or an adopted one", async () => {
  for (const extra of /** @type {Partial<PublishCtx>[]} */ ([
    { pushed: undefined },
    { pushed: { branch: "fix/12-other", remote: "origin" } },
    { merged: undefined },
    { adopted: true },
    { merged: { branch: "fix/12-other", sha: HEAD } },
  ])) {
    const fx = merged();
    stays(fx, await cleanup({ ...fx.ctx, ...extra }), `branch ${MINE} is still on origin: this publish call did not both push and merge it`); // prettier-ignore
  }
});

test("stays: the tip moved after the merge", async () => {
  const fx = merged();
  git(fx.repo, ["switch", "-q", MINE]);
  commitFile(fx.repo, "late.txt", "late");
  git(fx.repo, ["push", "-q", "origin", MINE]);
  git(fx.repo, ["switch", "-q", "main"]);
  stays(fx, await cleanup(fx.ctx), `it is no longer at the merged commit ${fx.sha.slice(0, 7)}`, true); // prettier-ignore
});

test("stays: the tip moves between the read and the delete; origin refuses by the lease", async () => {
  const fx = merged();
  const main = git(fx.repo, ["rev-parse", "main"]);
  const got = await cleanup(fx.ctx, { before: () => git(fx.bare, ["update-ref", `refs/heads/${MINE}`, main]) }); // prettier-ignore
  assert.equal(got.pushes.length, 1);
  assert.match(got.text, /still on origin: origin did not delete it: .*stale info/);
  assert.equal(git(fx.bare, ["rev-parse", `refs/heads/${MINE}`]), main);
});

test("stays: an open pull request has it as head or base, or the open ones cannot be read", async () => {
  for (const [o, why] of /** @type {const} */ ([
    [{ head: [{ number: 9 }] }, "an open pull request uses it"],
    [{ base: [{ number: 9 }] }, "an open pull request uses it"],
    [{ head: null }, "its open pull requests could not be read"],
    [{ base: null }, "its open pull requests could not be read"],
  ])) {
    const fx = merged();
    stays(fx, await cleanup(fx.ctx, o), why);
  }
});

test("stays: GitHub does not show the run's pull request merged at that commit (a merge queue, a fork, no answer)", async () => {
  for (const view of [
    { state: "OPEN" },
    { headRefOid: HEAD },
    { headRefName: "x" },
    { isCrossRepository: true },
    null,
  ]) {
    const fx = merged();
    const warns = view?.isCrossRepository; // merged at the very commit: nothing else is on the branch
    stays(fx, await cleanup(fx.ctx, { view }), /pull request #7 does not read as merged at/, !warns); // prettier-ignore
  }
});

test("stays: a project whose settings hold github.noAgentPush; the line says the owner deletes it", async () => {
  const fx = merged(MINE, { user: "acme-bot", commitEmail: "dev@example.invalid", noAgentPush: true }); // prettier-ignore
  stays(fx, await cleanup(fx.ctx, { realOwner: true }), "the owner deletes it (github.noAgentPush)"); // prettier-ignore
});

test("stays: origin has a separate push address, or a second one", async () => {
  for (const add of [["--push"], ["--add"]]) {
    const fx = merged();
    git(fx.repo, ["remote", "set-url", ...add, "origin", join(fx.root, "elsewhere.git")]);
    stays(fx, await cleanup(fx.ctx), /origin has a separate push address/);
  }
});

test("stays: origin's tip or its default branch cannot be read", async () => {
  const tip = merged();
  stays(tip, await cleanup(tip.ctx, { unread: "ls-remote --heads" }), "still on origin: origin could not be read"); // prettier-ignore
  const def = merged();
  stays(def, await cleanup(def.ctx, { unread: "ls-remote --symref" }), "the default branch of origin could not be read"); // prettier-ignore
  const unborn = merged();
  git(unborn.bare, ["symbolic-ref", "HEAD", "refs/heads/nowhere"]);
  stays(unborn, await cleanup(unborn.ctx), "the default branch of origin could not be read");
});

test("stays: a branch that is not the issue's work branch, in a one-repo project too", async () => {
  for (const b of ["release/2.0", "staging", "teammate/x", "fix/13-other", "12-no-prefix"]) {
    const fx = merged(b);
    stays(fx, await cleanup(fx.ctx), "it is not the work branch of #12");
  }
});

test("a repo key's branch is the issue's own only in that repo", async () => {
  const fx = merged("fix/12-mine");
  stays(fx, await cleanup({ ...fx.ctx, issue: "x#12", child: "y" }), "it is not the work branch of x#12"); // prettier-ignore
  const home = await cleanup({ ...fx.ctx, issue: "x#12", child: "x" });
  assert.equal(home.pushes.length, 1);
  assert.ok(!onOrigin(fx.repo).includes("fix/12-mine"));
});

test("stays: the default branch of origin, though named like the issue's branch", async () => {
  const fx = merged();
  git(fx.bare, ["symbolic-ref", "HEAD", `refs/heads/${MINE}`]);
  stays(fx, await cleanup(fx.ctx), "it is the default branch of origin");
});

test("stays: the pull request went into another branch than this run publishes to, or no way is recorded", async () => {
  const fx = merged();
  stays(fx, await cleanup(fx.ctx, { view: { baseRefName: "feature/parent" } }), "pull request #7 went into feature/parent, not main", true); // prettier-ignore
  const none = merged();
  stays(none, await cleanup({ ...none.ctx, ways: null }), "no way of working is recorded, so its target is not known"); // prettier-ignore
});

test("stays: the push went to another remote", async () => {
  const fx = merged();
  stays(fx, await cleanup({ ...fx.ctx, pushed: { branch: MINE, remote: "fork" } }), "it was pushed to fork, not origin"); // prettier-ignore
});

test("the develop way: kept until the work reaches main, then deleted when its pull request went into develop", async () => {
  const fx = merged();
  const ways = /** @type {const} */ ({ way: "pr-into-develop", main: "main", develop: "develop", goLive: "ci" }); // prettier-ignore
  const view = { baseRefName: "develop" };
  const kept = await cleanup({ ...fx.ctx, ways, howFar: "merged" }, { view });
  assert.deepEqual(kept.pushes, []);
  assert.ok(onOrigin(fx.repo).includes(MINE));
  const gone = await cleanup({ ...fx.ctx, ways, howFar: "merged-main" }, { view });
  assert.equal(gone.pushes.length, 1);
  assert.ok(!onOrigin(fx.repo).includes(MINE));
});

test("origin refuses the delete: one line says so, and the local branch is still there", async () => {
  const fx = merged();
  git(fx.bare, ["config", "receive.denyDeletes", "true"]);
  const got = await cleanup(fx.ctx);
  assert.equal(got.r.ok, true);
  assert.match(got.text, /still on origin: origin did not delete it: .*deletion prohibited/);
  assert.ok(onOrigin(fx.repo).includes(MINE));
  assert.ok(localBranches(fx.repo).includes(MINE));
});

test("already gone on origin (the merge deleted it): nothing is sent, the local cleanup runs", async () => {
  const fx = merged();
  git(fx.bare, ["update-ref", "-d", `refs/heads/${MINE}`]);
  const got = await cleanup(fx.ctx);
  assert.deepEqual(got.r, { ok: true });
  assert.deepEqual(got.pushes, []);
});

test("a level of the project is never sent, by its usual name or by its configured one, whatever the run recorded", async () => {
  const run = async () => assert.fail("no call");
  const develop = /** @type {const} */ ({ way: "pr-into-develop", main: "rel/12-prod", develop: "rel/12-next", goLive: "ci" }); // prettier-ignore
  for (const [b, ways] of /** @type {[string, PublishCtx["ways"]][]} */ ([
    ...["main", "master", "develop", "trunk"].map((n) => [n, null]),
    ["rel/12-prod", develop],
    ["rel/12-next", develop],
  ])) {
    const ctx = ctxOf({ issue: "12", ways, branch: b, pushed: { branch: b, remote: "origin" }, merged: { branch: b, sha: HEAD } }); // prettier-ignore
    assert.deepEqual(await deleteMergedBranch(io(run), ctx), { why: "it is a level of this project, not a work branch" }); // prettier-ignore
  }
});

test("the chain hands push's branch and merge's commit to cleanup; a merge found done records nothing", async () => {
  const { p } = parts([["issuekit pr merge", ok()]]);
  const ctx = ctxOf({ pr: 7, head: HEAD, reviewed: { head: HEAD, verdict: "pass" } });
  assert.deepEqual((await p.merge.run(ctx)).facts, { merged: { branch: BRANCH, sha: HEAD } });
  /** @type {unknown} */ let seen;
  const chain = [
    {
      name: "push",
      run: async () => ({
        ok: /** @type {const} */ (true),
        facts: { pushed: { branch: BRANCH, remote: "origin" } },
      }),
    },
    { name: "merge", done: async () => true, run: async () => assert.fail("already merged") },
    {
      name: "cleanup",
      run: async (/** @type {Record<string, unknown>} */ c) => (
        (seen = [c.pushed, c.merged]),
        { ok: /** @type {const} */ (true) }
      ),
    },
  ];
  await runChain(/** @type {any} */ (chain), {});
  assert.deepEqual(seen, [{ branch: BRANCH, remote: "origin" }, undefined]);
});

/** The merged project with the issue's worktree, and main changed since in the branch's own file, so
 * `issuekit cleanup` cannot prove the branch by content and leaves both (#320). */
function unproven() {
  const fx = merged();
  const tree = join(fx.root, "tree");
  git(fx.repo, ["worktree", "add", "-q", tree, MINE]);
  writeFileSync(join(fx.repo, "mine.txt"), "changed since\n");
  git(fx.repo, ["commit", "-qam", "later change"]);
  git(fx.repo, ["push", "-q", "origin", "main"]);
  return { ...fx, tree, ctx: { ...fx.ctx, worktree: tree } };
}

test("merged, cleanup left the branch, its worktree and a main that is behind: the step removes them and says so", async () => {
  const fx = unproven();
  git(fx.repo, ["switch", "-qc", "fix/99-other", "main"]);
  git(fx.repo, ["branch", "-qf", "main", "main~1"]);
  writeFileSync(join(fx.repo, "wip.txt"), "another session's file\n");
  const { r, text } = await cleanup(fx.ctx);
  assert.deepEqual([r.ok, r.warn], [true, undefined], text);
  for (const want of [`removed worktree ${fx.tree}`, `removed local branch ${MINE}`, "moved the local main up to origin/main"]) assert.ok(r.note?.includes(want), r.note); // prettier-ignore
  assert.ok(!existsSync(fx.tree));
  assert.deepEqual(localBranches(fx.repo), ["fix/99-other", "main"]);
  assert.equal(git(fx.repo, ["rev-parse", "main"]), git(fx.repo, ["rev-parse", "origin/main"]));
  assert.ok(existsSync(join(fx.repo, "wip.txt")));
});

/** The worktree and its local branch are both still there, and one warning line says why.
 * @param {ReturnType<typeof unproven>} fx @param {Awaited<ReturnType<typeof cleanup>>} got @param {string} why */
function treeStays(fx, got, why) {
  assert.equal(got.r.warn, `worktree ${fx.tree} and its local branch ${MINE} stay: ${why}`, got.text); // prettier-ignore
  assert.equal(got.r.ok, true);
  assert.ok(existsSync(join(fx.tree, "mine.txt")));
  assert.ok(localBranches(fx.repo).includes(MINE));
}

test("a worktree with ignored files goes, its line gives their count; one with files git is told to skip stays", async () => {
  const env = unproven();
  writeFileSync(join(env.repo, ".git", "info", "exclude"), ".xenomoon/\n.env\nbuild/\n");
  writeFileSync(join(env.tree, ".env"), "KEY=made-up\n");
  mkdirSync(join(env.tree, "build"));
  writeFileSync(join(env.tree, "build", "out.js"), "x\n");
  const { r, text } = await cleanup(env.ctx);
  assert.deepEqual([r.ok, r.warn], [true, undefined], text);
  assert.ok(r.note?.split("\n").includes(`removed worktree ${env.tree} with 2 ignored files or folders`), r.note); // prettier-ignore
  assert.ok(!existsSync(env.tree));
  assert.ok(!localBranches(env.repo).includes(MINE));
  for (const flag of ["--skip-worktree", "--assume-unchanged"]) {
    const fx = unproven();
    git(fx.tree, ["update-index", flag, "a.txt"]);
    writeFileSync(join(fx.tree, "a.txt"), "hidden change\n");
    treeStays(fx, await cleanup(fx.ctx), "it holds 1 file git was told not to check");
  }
});

test("a locked worktree stays with its branch: one warning line", async () => {
  const fx = unproven();
  git(fx.repo, ["worktree", "lock", fx.tree]);
  treeStays(fx, await cleanup(fx.ctx), "it is locked");
});

test("the branch checked out in the main checkout stays, with a warning", async () => {
  const fx = unproven();
  git(fx.repo, ["worktree", "remove", fx.tree]);
  git(fx.repo, ["switch", "-q", MINE]);
  const { r } = await cleanup({ ...fx.ctx, worktree: fx.repo });
  assert.equal(r.warn, `local branch ${MINE} stays: it is checked out in the main checkout`);
  assert.ok(localBranches(fx.repo).includes(MINE));
});

/** Blocked, and the worktree (when there is one) and the local branch are as they were.
 * @param {ReturnType<typeof unproven>} fx @param {Awaited<ReturnType<typeof cleanup>>} got */
function untouched(fx, got) {
  assert.equal(got.r.blocked, "cleanup-left", got.text);
  assert.ok(localBranches(fx.repo).includes(fx.ctx.branch));
}

test("each guard alone blocks: a level's name, a sha that is not a full one, a worktree's own commit, a branch's own commit", async () => {
  const level = merged("develop");
  untouched({ ...level, tree: "" }, await cleanup(level.ctx));
  const short = unproven();
  untouched(short, await cleanup(short.ctx, { view: { headRefOid: short.sha.slice(0, 12) } }));
  assert.ok(existsSync(short.tree));
  const tree = unproven();
  git(tree.tree, ["switch", "-q", "--detach"]);
  commitFile(tree.tree, "late.txt", "late");
  untouched(tree, await cleanup(tree.ctx));
  assert.ok(existsSync(join(tree.tree, "late.txt")));
  const tip = unproven();
  commitFile(tip.tree, "late.txt", "late");
  git(tip.repo, ["worktree", "remove", tip.tree]);
  untouched(tip, await cleanup(tip.ctx));
});

test("merged, but a leftover holds unmerged work (a commit, a file, a commit on main): blocked, nothing removed", async () => {
  const commit = unproven();
  commitFile(commit.tree, "late.txt", "late");
  const file = unproven();
  writeFileSync(join(file.tree, "late.txt"), "late\n");
  const main = unproven();
  commitFile(main.repo, "local.txt", "not pushed");
  for (const fx of [commit, file, main]) {
    const { r, text } = await cleanup(fx.ctx);
    assert.equal(r.blocked, "cleanup-left", text);
    assert.ok(existsSync(fx.tree));
    assert.ok(localBranches(fx.repo).includes(MINE));
  }
});
