// #198: "Merge as it is" on a review of alpha-site reads and posts in alpha-site's tree, not
// alpha-app's; a repo with no tree is refused, naming it, and nothing is posted.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { formatReviewReceipt } from "../../lib/merge-decision.js";

process.env.XENOMOON_DOMAIN ??= "webapp";
process.env.GAME_DIR = mkdtempSync(path.join(tmpdir(), "xeno-accept-repo-"));
const { acceptReview } = await import("./publish-accept.js");

const HEAD = "c".repeat(40);
const COUNTS = { p0: 1, p1: 0, p2: 0, p3: 0 };
const TREES = [
  { repo: "alpha-app", worktree: "/ws/alpha-app-164", branch: "fix/164-a", head: "a".repeat(40), main: "/ws/alpha-app" }, // prettier-ignore
  { repo: "alpha-site", worktree: "/ws/alpha-site-164", branch: "fix/164-a", head: HEAD, main: "/ws/alpha-site" }, // prettier-ignore
];

/** @param {string} repo */
function run(repo) {
  /** @type {string[]} */ const cwds = [];
  const deps = {
    locate: () => TREES,
    gh: (/** @type {string[]} */ args, /** @type {{ cwd: string }} */ opts) => {
      cwds.push(`${args[1]} @${opts.cwd}`);
      const comments = [{ body: formatReviewReceipt({ sha: HEAD, verdict: "fix", counts: COUNTS }) }]; // prettier-ignore
      return { code: 0, stdout: JSON.stringify({ number: 7, headRefOid: HEAD, comments }), stderr: "" }; // prettier-ignore
    },
    write: () => ({ list: [] }),
    refusal: () => undefined,
  };
  const io = { send: () => {}, push: () => {} };
  const pick = { issue: "164", card: "t9", head: HEAD, counts: COUNTS, repo };
  return { out: acceptReview(pick, io, /** @type {any} */ (deps)), cwds };
}

test("a pick of alpha-site reads and posts in alpha-site's tree", () => {
  const r = run("alpha-site");
  assert.equal(r.out.accepted, true);
  assert.deepEqual(r.cwds, ["view @/ws/alpha-site-164", "comment @/ws/alpha-site-164"]);
});

test("a pick of a repo with no tree: refused, naming the repo, nothing read or posted", () => {
  const r = run("alpha-docs");
  assert.equal(r.out.accepted, false);
  assert.match(r.out.text, /the work of #164 cannot be found: alpha-docs has no tree of #164/);
  assert.deepEqual(r.cwds, []);
});
