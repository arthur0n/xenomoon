// #345 slice 4: nothing goes out after a stop. Right before the push and the merges, inside the
// repo's turn: no stop, no pause, the issue still at Publish, the branch head the reviewed commit.
// A stop during the push itself: it is waited for, then origin is read (landed, not landed, not
// known). The push tests run real git on temp repos (a bare origin and a clone); issuekit and gh
// are fakes. The global git config is never read or written (GIT_CONFIG_GLOBAL below).
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { testTempDir } from "../../lib/test-temp-dir.js";
import { hurryStops } from "../core/kill-tree.js";
import { runChain } from "../features/tasks/publish-chain.js";
import { defaultRun, io } from "./publish-parts.io.js";
import { pushPart } from "./publish-parts.pr.js";
import { mayGoOut, mergeAfterStop, outward } from "./publish-parts.out.js";
import { BRANCH, HEAD, ctxOf, fail, ok, parts } from "./publish-parts.fixture.js";

process.env.GIT_CONFIG_GLOBAL = "/dev/null";
process.env.GIT_CONFIG_NOSYSTEM = "1";
const WHO = { GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" }; // prettier-ignore

/** @typedef {import("./publish-parts.io.js").Run} Run */
/** @typedef {import("./publish-parts.out.js").OutReads} OutReads */

/** @param {string} cwd @param {...string} args */
const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", env: { ...process.env, ...WHO } }).trim(); // prettier-ignore
/** A commit of file `name` in `cwd`; its sha. @param {string} cwd @param {string} name */
const commit = (cwd, name) => {
  writeFileSync(join(cwd, name), name);
  git(cwd, "add", name);
  git(cwd, "commit", "-q", "-m", name);
  return git(cwd, "rev-parse", "HEAD");
};

/** A bare origin and a clone on BRANCH: origin's branch at `c1`, the clone one commit ahead (`c2`). */
function repos() {
  const root = testTempDir("xm-out-");
  const origin = join(root, "origin.git");
  const w = join(root, "w");
  git(root, "init", "-q", "--bare", "-b", "main", origin);
  git(root, "init", "-q", "-b", "main", w);
  commit(w, "a");
  git(w, "remote", "add", "origin", origin);
  git(w, "checkout", "-q", "-b", BRANCH);
  const c1 = commit(w, "b");
  git(w, "push", "-q", "origin", BRANCH);
  const c2 = commit(w, "c");
  const atOrigin = () => git(origin, "rev-parse", `refs/heads/${BRANCH}`);
  return { root, origin, w, c1, c2, atOrigin };
}

/** The one check's reads: open, at Publish, unless `o` says else. @param {Partial<OutReads>} [o] @returns {OutReads} */
const outOf = (o = {}) => ({ paused: () => null, atPublish: () => true, ...o });

/** Real git, fake issuekit (the review passes, push-check prints the push); `o.during(verb)` runs in
 * the review, `o.push` replaces the push's runner, `o.headRead(n)` runs after the n-th head read.
 * @param {{ during?: () => void, push?: Run, lsRemote?: Run, headRead?: (n: number) => void }} o
 * @returns {Run} */
const runner = (o) => {
  let reads = 0;
  /** @type {Run} */
  const run = async (cmd, args, opts) => {
    if (cmd === "git" && args[0] === "rev-parse" && args[1] === "--verify" && o.headRead) {
      const got = await defaultRun(cmd, args, opts);
      o.headRead(++reads);
      return got;
    }
    return runOne(o, cmd, args, opts);
  };
  return run;
};
/** @param {Parameters<typeof runner>[0]} o @param {string} cmd @param {string[]} args
 * @param {Parameters<Run>[2]} opts */
const runOne = async (o, cmd, args, opts) => {
  if (cmd === process.execPath) {
    if (args[1] === "security-review") {
      o.during?.();
      return ok("PASS");
    }
    return args[1] === "push-check" ? ok(`publish with exactly this\n  git push origin ${BRANCH}\n`) : fail("no rule"); // prettier-ignore
  }
  if (cmd === "git" && args[0] === "push" && o.push) return o.push(cmd, args, opts);
  if (cmd === "git" && args[0] === "ls-remote" && o.lsRemote) return o.lsRemote(cmd, args, opts);
  return defaultRun(cmd, args, opts);
};

/** pushPart in a chain on the repos, with the stop `ac`. @param {ReturnType<typeof repos>} r
 * @param {AbortController} ac @param {Parameters<typeof runner>[0]} o @param {{ out?: OutReads, lateMs?: number }} [c] */
const publish = (r, ac, o, c = {}) => {
  const x = io(runner(o), { signal: ac.signal, out: c.out ?? outOf(), lateMs: c.lateMs ?? 60_000 });
  const ctx = { ...ctxOf({ mainDir: r.w, worktree: r.w, projectDir: r.w }) };
  const next = { name: "pull-request", run: () => ({ ok: /** @type {const} */ (true) }) };
  return runChain([pushPart(x), next], /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (ctx)), ac.signal); // prettier-ignore
};

describe("#345 nothing goes out after a stop: before the push", () => {
  test("a stop during the review → halted, origin unchanged", async () => {
    const r = repos();
    const ac = new AbortController();
    const res = await publish(r, ac, {
      during: () => {
        ac.abort();
      },
    });
    assert.equal(res.failed?.kind, "halted");
    assert.match(String(res.failed?.text), /push was not started/);
    assert.equal(r.atOrigin(), r.c1);
    // the check itself, for a stop that comes once the turn is held
    const x = io(runner({}), { signal: ac.signal, out: outOf() });
    assert.deepEqual(await mayGoOut(x, ctxOf(), "push"), { blocked: "stopped", text: "Stopped before the push: nothing went out." }); // prettier-ignore
  });

  test("a pause, an issue no longer at Publish, a head that moved → nothing goes out", async () => {
    const r = repos();
    const paused = await publish(r, new AbortController(), {}, { out: outOf({ paused: () => "PAUSED" }) }); // prettier-ignore
    assert.deepEqual([paused.failed?.code, paused.failed?.text], ["paused", "PAUSED"]);
    const moved = await publish(r, new AbortController(), {}, { out: outOf({ atPublish: () => false }) }); // prettier-ignore
    assert.equal(moved.failed?.code, "not-at-publish");
    const c3 = { sha: "" };
    const ahead = await publish(r, new AbortController(), { during: () => (c3.sha = commit(r.w, "d")) }); // prettier-ignore
    assert.equal(ahead.failed?.code, "head-moved");
    assert.match(String(ahead.failed?.text), new RegExp(`is at ${c3.sha.slice(0, 12)}, not at the reviewed commit ${r.c2.slice(0, 12)}`)); // prettier-ignore
    assert.equal(r.atOrigin(), r.c1);
  });

  test("a stop or a pause that comes while the head is read before the push → nothing goes out (C1)", async () => {
    const r = repos();
    const ac = new AbortController();
    const stop = await publish(r, ac, {
      headRead: (n) => {
        if (n === 2) ac.abort();
      },
    });
    assert.equal(stop.failed?.kind, "halted");
    assert.equal(r.atOrigin(), r.c1);
    const late = { on: false };
    const out = outOf({ paused: () => (late.on ? "PAUSED" : null) });
    const pause = await publish(r, new AbortController(), { headRead: (n) => n === 2 && (late.on = true) }, { out }); // prettier-ignore
    assert.equal(pause.failed?.code, "paused");
    assert.equal(r.atOrigin(), r.c1);
  });

  test("outward never starts its command once stopped (C1)", async () => {
    const ac = new AbortController();
    ac.abort();
    const ran = /** @type {string[]} */ ([]);
    const x = io(async (c) => (ran.push(c), ok()), { signal: ac.signal });
    assert.equal((await outward(x, "git", ["push"], { cwd: "/p" })).code, 1);
    assert.deepEqual(ran, []);
  });

  test("all four hold → the push goes out", async () => {
    const r = repos();
    const res = await publish(r, new AbortController(), {});
    assert.equal(res.ok, true, String(res.failed?.text));
    assert.equal(r.atOrigin(), r.c2);
  });
});

describe("#345 a stop during the push: waited for, then origin read", () => {
  test("landed: the push ends by itself after the stop, origin holds the commit", async () => {
    const r = repos();
    const ac = new AbortController();
    const res = await publish(r, ac, { push: (c, a, o) => (ac.abort(), defaultRun(c, a, o)) });
    assert.equal(r.atOrigin(), r.c2);
    assert.equal(res.failed?.kind, "halted");
    assert.match(String(res.steps[0]?.note), new RegExp(`the push of ${r.c2.slice(0, 12)} ended by itself and succeeded, so it landed`)); // prettier-ignore
  });

  test("landed although origin moved on to a descendant: the push's own exit 0 counts (C4)", async () => {
    const r = repos();
    const ac = new AbortController();
    /** @type {Run} */
    const pushThenMore = async (c, a, o) => {
      ac.abort();
      const got = await defaultRun(c, a, o);
      commit(r.w, "e");
      git(r.w, "push", "-q", "origin", BRANCH); // another client moves origin on
      return got;
    };
    const ok0 = await publish(r, ac, { push: pushThenMore });
    assert.match(String(ok0.steps[0]?.note), /ended by itself and succeeded, so it landed/);
  });

  test("landed: a push ended late, origin's tip a descendant that contains the commit (C4)", async () => {
    const r2 = repos();
    const ac2 = new AbortController();
    /** @type {Run} */
    const endedLate = async (c, a, o) => {
      ac2.abort();
      await defaultRun(c, a, o);
      commit(r2.w, "e");
      git(r2.w, "push", "-q", "origin", BRANCH);
      return { code: 1, stdout: "", stderr: "ended", stopped: true };
    };
    const late = await publish(r2, ac2, { push: endedLate });
    assert.match(String(late.steps[0]?.note), new RegExp(`contains ${r2.c2.slice(0, 12)}, so it landed`)); // prettier-ignore
  });

  test("not landed: the push is refused by itself after the stop, origin at another commit", async () => {
    const r = repos();
    const other = git(r.w, "commit-tree", "-p", r.c1, "-m", "side", `${r.c1}^{tree}`); // a sibling of c2
    git(r.w, "push", "-q", "-f", "origin", `${other}:refs/heads/${BRANCH}`); // origin moved: the push is not a fast-forward
    const ac = new AbortController();
    const res = await publish(r, ac, { push: (c, a, o) => (ac.abort(), defaultRun(c, a, o)) });
    assert.equal(res.failed?.kind, "halted");
    assert.match(String(res.failed?.text), new RegExp(`origin's branch is at ${other.slice(0, 12)}, not ${r.c2.slice(0, 12)}, so it did not land`)); // prettier-ignore
    assert.equal(r.atOrigin(), other);
  });

  test("not known: origin's tip is a commit this checkout does not have (R3)", async () => {
    const r = repos();
    const w2 = join(r.root, "w2");
    git(r.root, "clone", "-q", "-b", BRANCH, r.origin, w2);
    commit(w2, "x");
    git(w2, "push", "-q", "origin", BRANCH); // origin moves to a commit w never fetched
    const ac = new AbortController();
    /** @type {Run} */
    const refused = async (c, a, o) => {
      ac.abort();
      return defaultRun(c, a, o); // not a fast-forward: refused by itself
    };
    const res = await publish(r, ac, { push: refused });
    assert.match(String(res.failed?.text), /a commit this checkout cannot compare, so whether it landed is not known/); // prettier-ignore
  });

  test("the server closes while a push waits its 60 s: it is ended within the close's 1 s, nothing read (R1)", async () => {
    const r = repos();
    const ac = new AbortController();
    const t = { hurry: 0 };
    /** @type {Run} */
    const hang = async (_c, _a, o) => {
      ac.abort(); // the owner's stop: the push gets 60 s
      setTimeout(() => {
        t.hurry = Date.now();
        hurryStops(); // then the server closes
      }, 100);
      return defaultRun(process.execPath, ["-e", "process.on('SIGTERM',()=>{});setTimeout(()=>{},20000) // xm-out-marker"], o); // prettier-ignore
    };
    try {
      const res = await publish(r, ac, { push: hang });
      assert.ok(Date.now() - t.hurry < 1400, `ended ${Date.now() - t.hurry} ms after the close`);
      assert.match(String(res.failed?.text), /the server closed and it was ended, so whether it landed is not known/); // prettier-ignore
    } finally {
      hurryStops(false);
    }
  });

  test("not known: a push still running past the wait is ended; and an origin that cannot be read", async () => {
    const r = repos();
    const ac = new AbortController();
    const hang = /** @type {Run} */ ((_c, _a, o) => (ac.abort(), defaultRun(process.execPath, ["-e", "setTimeout(() => {}, 20000) // xm-out-marker"], o))); // prettier-ignore
    const t0 = Date.now();
    const late = await publish(r, ac, { push: hang }, { lateMs: 150 });
    assert.ok(Date.now() - t0 < 5000);
    assert.match(String(late.failed?.text), /the push was ended after 0.15 s and origin's branch is at .*, so whether it landed is not known/); // prettier-ignore
    const ac2 = new AbortController();
    const unread = await publish(r, ac2, { push: async () => (ac2.abort(), fail("refused")), lsRemote: async () => fail("no origin") }); // prettier-ignore
    assert.match(String(unread.failed?.text), /origin could not be read, so whether it landed is not known/); // prettier-ignore
  });
});

const VIEW = "gh pr view 7 --json state,headRefOid,headRefName,baseRefName,isCrossRepository";
/** @param {string} state */
const view = (state) => ok(JSON.stringify({ state, headRefOid: HEAD }));
const REVIEWED = ctxOf({ pr: 7, head: HEAD, reviewed: { head: HEAD, verdict: "pass" } });
const AT_HEAD = /** @type {[string, ReturnType<typeof ok>]} */ (["git rev-parse --verify HEAD^{commit}", ok(HEAD)]); // prettier-ignore

describe("#345 the merges", () => {
  test("the check runs before the merge of an open pull request: not at Publish → nothing merged", async () => {
    const { p, f } = parts([[VIEW, view("OPEN")], AT_HEAD, ["issuekit pr merge 7", ok("merged")]], { out: outOf({ atPublish: () => false }) }); // prettier-ignore
    assert.equal((await p.merge.run(REVIEWED)).blocked, "not-at-publish");
    assert.equal(f.calls.some((c) => c.startsWith("issuekit pr merge")), false); // prettier-ignore
  });

  test("the check does not run on a pull request merged at the reviewed commit (in the turn)", async () => {
    const { p } = parts([[VIEW, [view("OPEN"), view("MERGED")]]], { out: outOf({ paused: () => "PAUSED", atPublish: () => false }) }); // prettier-ignore
    assert.equal(await p.merge.done(REVIEWED), false);
    assert.deepEqual(await p.merge.run(REVIEWED), { ok: true });
  });

  test("a stop wins over 'already merged': the CI wait the stop ended is not turned into done", async () => {
    const ac = new AbortController();
    ac.abort();
    const RED = /** @type {[string, ReturnType<typeof ok>][]} */ ([["gh pr checks 7 --watch", fail("", "X pages")], ["gh pr checks 7 --json name,bucket,link", ok(JSON.stringify([{ name: "pages", bucket: "fail" }]))]]); // prettier-ignore
    const { p } = parts([[VIEW, [view("OPEN"), view("MERGED")]], ...RED], { signal: ac.signal });
    const r = await p["ci-wait"].run(ctxOf({ pr: 7, head: HEAD }));
    assert.notEqual(r.ok, true);
  });

  test("a stop wins over 'already merged': a merged pull request found after the stop halts the chain", async () => {
    const ac = new AbortController();
    const { p } = parts([[VIEW, view("MERGED")]], { signal: ac.signal });
    const merge = /** @type {any} */ ({ name: "merge", run: p.merge.run, done: async (/** @type {import("./publish-parts.io.js").PublishCtx} */ c) => (ac.abort(), p.merge.done(c)) }); // prettier-ignore
    const res = await runChain([merge], /** @type {any} */ (REVIEWED), ac.signal);
    assert.equal(res.failed?.kind, "halted");
  });

  test("the develop → main merge: paused → nothing merged", async () => {
    const ctx = ctxOf({ mainPr: 9, mainHead: HEAD, mainReviewed: { head: HEAD, verdict: "pass" } });
    const { p, f } = parts([["gh pr checks 9 --watch", ok()], ["issuekit pr merge 9", ok("merged")]], { out: outOf({ paused: () => "PAUSED" }) }); // prettier-ignore
    assert.deepEqual(await p["merge-main"].run(ctx), { blocked: "paused", text: "PAUSED" });
    assert.equal(f.calls.some((c) => c.startsWith("issuekit pr merge")), false); // prettier-ignore
  });

  test("a stop during a merge: merged → landed; open after it ended by itself → not landed; unread or ended late → not known", async () => {
    /** @param {ReturnType<typeof ok>} a @returns {import("./publish-parts.out.js").Io} */
    const x = (a) => /** @type {any} */ ({ lateMs: 60_000, calm: async () => a });
    const o = { pr: 7, cwd: "/p", what: "merge" };
    const done = { code: 0, stdout: "", stderr: "" };
    /** @param {ReturnType<typeof ok>} a @param {import("./publish-parts.io.js").RunOut} r */
    const after = async (a, r) => JSON.stringify(await mergeAfterStop(x(a), r, o));
    assert.match(await after(view("MERGED"), done), /"ok":true,"note":".*it is merged, so it landed/); // prettier-ignore
    assert.match(await after(view("OPEN"), done), /it is not merged, so it did not land/);
    assert.match(await after(fail("gh down"), done), /it could not be read, so whether it landed is not known/); // prettier-ignore
    assert.match(await after(view("OPEN"), { ...done, stopped: true }), /ended after 60 s and it is not merged, so whether it landed is not known/); // prettier-ignore
  });
});
