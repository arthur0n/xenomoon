// #198: the publish tool at a workspace of two repos (alpha-app, alpha-site) when a repo's tree is
// gone: a repo that takes part with a merged pull request and no tree runs its no-tree parts in its
// main checkout, a repo with a tree its chain, then ONE board move; an open pull request with no
// tree stops the call naming the repo. Fake parts, board, locator and Publish check facts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { PART_ORDER, chainFor } from "../features/tasks/publish-chain.js";
import { emptyFacts } from "../features/tasks/publish-check.repos.js";
import { makePublishTool } from "./publish-tool.js";

/** @typedef {import("../features/tasks/publish-check.js").PublishFacts} PublishFacts */
/** @typedef {import("../features/tasks/publish-check.repos.js").RepoFacts} RepoFacts */
/** @type {import("../../lib/ways-of-working.js").WaysOfWorking} */
const WAYS = { way: "pr-into-main", main: "main", goLive: "none" };
const HOW_FAR = /** @type {import("../cli/how-far.js").HowFar} */ ("merged");
const APP_TREE = { repo: "alpha-app", worktree: "/ws/alpha-app-159", branch: "fix/159-a", head: "a".repeat(40), main: "/ws/alpha-app" }; // prettier-ignore
const NO_TREE = { error: "no repo of the workspace has the work of #159 (looked at alpha-app, alpha-site)" }; // prettier-ignore

/** One child of the check: its PR, merged or open. @param {string} child @param {boolean} merged
 * @returns {RepoFacts} */
function child(child, merged) {
  const pr = { number: child === "alpha-app" ? 7 : 8, merged, mergeCommit: merged ? "m".repeat(40) : "", headRefName: `fix/159-${child}`, headRefOid: "h".repeat(40) }; // prettier-ignore
  const facts = { ...emptyFacts("159"), ways: WAYS, pr };
  return { child, dir: `/ws/${child}`, pr, merged, landing: pr.mergeCommit || null, takesPart: true, facts }; // prettier-ignore
}

/** A tool over fake parts and a fake board. @param {unknown} located @param {RepoFacts[]} repos
 * @param {string[]} [errors] the check's failed reads */
function rig(located, repos, errors = []) {
  /** @type {string[]} */ const events = [];
  /** @type {Record<string, unknown>[]} */ const ctxs = [];
  const parts = Object.fromEntries(
    PART_ORDER.map((name) => [
      name,
      {
        name,
        run: (/** @type {Record<string, unknown>} */ ctx) => {
          events.push(`${String(ctx.child)}:${name}`);
          ctxs.push(ctx);
          return { ok: true };
        },
      },
    ]),
  );
  const task = { id: "t1", title: "#159 · Publish", owner: "agent", status: "in_progress", kind: "flow", created: "x", flow: { issue: "159", at: "publish", triage: 0, fix: 0 } }; // prettier-ignore
  const deps = {
    projectDir: "/ws",
    readPause: () => null,
    readHold: () => null,
    readBoard: () => [task],
    locate: () => located,
    workspace: () => ({ repos: [{}, {}] }),
    readWays: (/** @type {string} */ d) => (d === "/ws" ? WAYS : null),
    readHowFar: () => HOW_FAR,
    readFacts: () => ({ ...emptyFacts("159"), ways: WAYS, repos, errors }),
    parts,
    flow: (/** @type {{ to: string }} */ op) => {
      events.push(`move:${op.to}`);
      return { list: [] };
    },
    writeBlocked: () => ({ list: [] }),
    writeReview: () => ({ list: [] }),
    now: () => "now",
  };
  const t = makePublishTool(() => {}, /** @type {any} */ (deps));
  const call = async () => {
    const r = await t.handler({ issue: 159, retry: undefined }, {});
    return /** @type {{ content: { text: string }[] }} */ (r).content[0]?.text ?? "";
  };
  return { events, ctxs, call };
}

const BARE = chainFor(WAYS, HOW_FAR).filter((n) => n === "deploy-check" || n === "cleanup");

test("both merged, no tree left: the no-tree parts run per repo in its main checkout, then ONE move", async () => {
  const r = rig(NO_TREE, [child("alpha-app", true), child("alpha-site", true)]);
  const out = await r.call();
  assert.ok(BARE.length > 0);
  const moves = r.events.filter((e) => e.startsWith("move:"));
  assert.deepEqual(r.events, [...BARE.map((p) => `alpha-app:${p}`), ...BARE.map((p) => `alpha-site:${p}`), ...moves], out); // prettier-ignore
  assert.equal(moves.length, 1);
  assert.deepEqual([...new Set(r.ctxs.map((c) => `${String(c.worktree)} ${String(c.branch)} ${String(c.head)}`))], [`/ws/alpha-app fix/159-alpha-app ${"h".repeat(40)}`, `/ws/alpha-site fix/159-alpha-site ${"h".repeat(40)}`]); // prettier-ignore
  assert.match(out, /^PUBLISHED: #159 .*Repos: alpha-app, alpha-site\./);
});

test("alpha-app has its tree, alpha-site only a merged PR: alpha-app's chain, alpha-site's no-tree parts, ONE move", async () => {
  const r = rig([APP_TREE], [child("alpha-app", true), child("alpha-site", true)]);
  const out = await r.call();
  const chain = chainFor(WAYS, HOW_FAR);
  const moves = r.events.filter((e) => e.startsWith("move:"));
  assert.deepEqual(r.events, [...chain.map((p) => `alpha-app:${p}`), ...BARE.map((p) => `alpha-site:${p}`), ...moves], out); // prettier-ignore
  assert.equal(moves.length, 1);
});

test("#265: alpha-app's tree, alpha-site with no work and no tree: skipped with its line, not refused; ONE move", async () => {
  const none = { ...child("alpha-site", false), pr: null, merged: false, takesPart: false };
  const r = rig([APP_TREE], [child("alpha-app", true), none]);
  const out = await r.call();
  assert.deepEqual(
    r.events.filter((e) => e.startsWith("alpha-site")),
    [],
    out,
  );
  assert.equal(r.events.filter((e) => e.startsWith("move:")).length, 1);
  assert.match(out, /^PUBLISHED: #159 .*Repos: alpha-app\. Skipped \(no work of #159\): alpha-site\./); // prettier-ignore
});

test("alpha-site's PR is open and it has no tree: stopped naming alpha-site, nothing run, no move", async () => {
  const r = rig([APP_TREE], [child("alpha-app", true), child("alpha-site", false)]);
  const out = await r.call();
  assert.deepEqual(r.events, []);
  assert.match(out, /^alpha-site · publish refused: its pull request #8 is open and alpha-site has no tree of #159/); // prettier-ignore
});

test("alpha-app has its tree, alpha-site's read failed: refused naming alpha-site, nothing run, no move", async () => {
  const site = { ...child("alpha-site", false), pr: null, merged: false, takesPart: false };
  const r = rig([APP_TREE], [child("alpha-app", true), site], ["alpha-site · gh pr list failed: boom"]); // prettier-ignore
  const out = await r.call();
  assert.deepEqual(r.events, [], out);
  assert.match(out, /publish refused: .*alpha-site · gh pr list failed: boom.*Nothing was run\./);
});
