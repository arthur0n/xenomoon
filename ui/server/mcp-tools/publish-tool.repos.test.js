// #198: the publish tool at a workspace of two repos (alpha-app, alpha-site) over fake parts and the
// real tasks store on a temp board: one chain per repo with its own ctx and way, ONE board move
// after both; a refusal of alpha-site keeps its repo and its tries, which alpha-app's push does not
// reset; a review of alpha-site that says fix goes back to Fix with its repo kept. One case runs
// the tool's own locator over two real git children.
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { commitFile, git } from "../cli/issuekit-worktree-test-support.js";

const scratch = mkdtempSync(path.join(tmpdir(), "xeno-publish-repos-"));
after(() => {
  rmSync(scratch, { recursive: true, force: true });
});
process.env.GAME_DIR = scratch;
const store = await import("../features/tasks/tasks-store.js");
const { writeReview } = await import("../features/tasks/tasks-store.review.js");
const { PART_ORDER } = await import("../features/tasks/publish-chain.js");
const { makePublishTool } = await import("./publish-tool.js");

/** @typedef {import("../features/tasks/publish-chain.js").PartResult} PartResult */
const NOW = "2026-12-17T10:00:00.000Z";
const HEAD_APP = "a".repeat(40);
const HEAD_SITE = "b".repeat(40);
const dir = path.join(scratch, ".xenomoon");
const PARENT = /** @type {const} */ ({ way: "pr-into-main", main: "main", goLive: "none" });
const SITE_WAYS = { ...PARENT, worktree: false };
const TREES = [
  { repo: "alpha-app", worktree: "/ws/alpha-app-159", branch: "fix/159-a", head: HEAD_APP, main: "/ws/alpha-app" }, // prettier-ignore
  { repo: "alpha-site", worktree: "/ws/alpha-site", branch: "fix/159-a", head: HEAD_SITE, main: "/ws/alpha-site" }, // prettier-ignore
];

beforeEach(() => {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const flow = { issue: "159", at: "publish", triage: 0, fix: 0 };
  const task = { id: "t1", title: "#159 · Publish", owner: "agent", status: "in_progress", kind: "flow", created: NOW, flow }; // prettier-ignore
  writeFileSync(path.join(dir, "tasks.json"), JSON.stringify([task]));
});

const fileFlow = () => /** @type {import("../../lib/types.js").FlowState} */ (store.readTasks()[0]?.flow); // prettier-ignore

/** Publish check readers: How far merged, both pull requests merged. */
const readers = {
  /** @param {string[]} args */
  gh: (args) =>
    args[0] === "issue"
      ? JSON.stringify({ body: "How far: merged" })
      : JSON.stringify([{ number: 7, title: "fix (#159)", body: "", state: "MERGED", baseRefName: "main", headRefName: "fix/159-a", headRefOid: HEAD_APP, mergeCommit: { oid: "m".repeat(40) } }]), // prettier-ignore
  git: () => "",
  ways: () => PARENT,
  repo: () => "o/r",
  config: () => null,
};

/** A tool over fake parts; `fail` names a part that fails in one repo; `realLocate` leaves the
 * tool's own locator (no injected `locate`). `events` logs "<repo>:<part>" and "move:<to>" in order.
 * @param {{ fail?: { repo: string, part: string, result: PartResult }, realLocate?: boolean }} [o] */
function rig(o = {}) {
  /** @type {{ name: string, child: unknown, ways: unknown, worktree: unknown }[]} */ const ran =
    [];
  /** @type {unknown[]} */ const moves = [];
  /** @type {unknown[]} */ const kept = [];
  /** @type {string[]} */ const events = [];
  const parts = Object.fromEntries(
    PART_ORDER.map((name) => [
      name,
      {
        name,
        run: (/** @type {Record<string, unknown>} */ ctx) => {
          ran.push({ name, child: ctx.child, ways: ctx.ways, worktree: ctx.worktree });
          events.push(`${String(ctx.child)}:${name}`);
          const f = o.fail;
          return f && f.repo === ctx.child && f.part === name ? f.result : { ok: true };
        },
      },
    ]),
  );
  const deps = {
    projectDir: scratch,
    ...(o.realLocate ? {} : { locate: () => TREES }),
    readWays: (/** @type {string} */ d) => (d === scratch ? PARENT : d === "/ws/alpha-site" ? SITE_WAYS : null), // prettier-ignore
    readHowFar: () => /** @type {import("../cli/how-far.js").HowFar} */ ("merged"),
    parts,
    flow: (/** @type {{ op: "flow", issue: string, to: string }} */ op) => {
      moves.push(op.to);
      events.push(`move:${op.to}`);
      return store.applyTaskOp({ ...op, _by: "publish" }, NOW, {}, readers);
    },
    writeReview: (
      /** @type {string} */ issue,
      /** @type {import("../../lib/types.js").ReviewRecord | null} */ review,
    ) => {
      kept.push(review);
      return writeReview(issue, review);
    },
    publishDeps: readers,
    now: () => NOW,
  };
  const t = makePublishTool(() => {}, /** @type {any} */ (deps));
  const call = async () => {
    const r = await t.handler({ issue: 159, retry: undefined }, {});
    return /** @type {{ content: { text: string }[] }} */ (r).content[0]?.text ?? "";
  };
  return { ran, moves, kept, events, call };
}

/** The whole chain of each repo under these ways and How far "merged", in order. */
const CHAIN = ["push", "pull-request", "review", "ci-wait", "merge", "cleanup"];
/** Both repos' full chains, alpha-app's first, then the ONE board move. @param {string} to */
const bothThenMove = (to) => [...CHAIN.map((p) => `alpha-app:${p}`), ...CHAIN.map((p) => `alpha-site:${p}`), `move:${to}`]; // prettier-ignore

test("both repos pass: each chain with its own child and way, ONE board move, the answer names both", async () => {
  const r = rig();
  const out = await r.call();
  assert.deepEqual(r.events, bothThenMove(String(r.moves[0])));
  assert.deepEqual(
    r.ran.map((s) => s.ways),
    [...CHAIN.map(() => PARENT), ...CHAIN.map(() => SITE_WAYS)],
  );
  assert.equal(r.moves.length, 1);
  assert.notEqual(fileFlow().at, "publish");
  assert.match(out, /^PUBLISHED: #159 is now at .*Repos: alpha-app, alpha-site\./);
  assert.match(out, /- alpha-app · push: done/);
  assert.match(out, /- alpha-site · push: done/);
});

test("the tool's own locator: two real child repos, each with the issue's registered worktree, both chains run", async () => {
  const root = realpathSync(scratch);
  for (const name of ["alpha-app", "alpha-site"]) {
    const child = path.join(root, name);
    mkdirSync(child);
    git(child, ["init", "-q", "-b", "main"]);
    commitFile(child, "a.txt", "one");
    git(child, ["worktree", "add", "-q", "-b", `fix/159-${name}`, `${child}-159`]);
  }
  const repos = ["alpha-app", "alpha-site"].map((n) => ({ name: n, path: n, remote: `git@example.invalid:o/${n}.git` })); // prettier-ignore
  writeFileSync(path.join(dir, "workspace.json"), JSON.stringify({ version: 1, repos }));
  const r = rig({ realLocate: true });
  const out = await r.call();
  assert.deepEqual(r.events, bothThenMove(String(r.moves[0])), out);
  assert.deepEqual(
    [...new Set(r.ran.map((s) => s.worktree))],
    [path.join(root, "alpha-app-159"), path.join(root, "alpha-site-159")],
  );
});

test("alpha-site's push fails: blocked with its repo, no move; next call alpha-app's push keeps its tries", async () => {
  const fail = { repo: "alpha-site", part: "push", result: { blocked: "push-refused", text: "rejected: non-fast-forward" } }; // prettier-ignore
  const first = await rig({ fail }).call();
  assert.match(first, /^alpha-site · BLOCKED at push \(try 1 of 2\)/);
  assert.equal(fileFlow().blocked?.repo, "alpha-site");
  assert.equal(fileFlow().blocked?.tries, 1);
  assert.equal(fileFlow().at, "publish");
  const again = rig({ fail });
  const second = await again.call();
  assert.equal(again.moves.length, 0);
  assert.deepEqual(again.ran.filter((s) => s.name === "push").map((s) => s.child), ["alpha-app", "alpha-site"]); // prettier-ignore
  assert.match(second, /^alpha-site · STOPPED at push after 2 failed tries/);
  assert.equal(fileFlow().blocked?.tries, 2);
});

test("alpha-site's review says fix: back to Fix, the kept review and sentToFix carry alpha-site", async () => {
  const review = { head: HEAD_SITE, counts: { p0: 0, p1: 1, p2: 0, p3: 0 }, text: "one finding" };
  const fail = { repo: "alpha-site", part: "review", result: { repair: true, text: "the review found P1 1", facts: { review } } }; // prettier-ignore
  const r = rig({ fail: /** @type {any} */ (fail) });
  const out = await r.call();
  assert.match(out, /^alpha-site · BACK TO FIX: review/);
  assert.deepEqual(r.kept, [{ ...review, repo: "alpha-site" }]);
  assert.deepEqual(r.moves, ["fix"]);
  assert.equal(fileFlow().at, "fix");
  assert.equal(fileFlow().sentToFix?.repo, "alpha-site");
});
