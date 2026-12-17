// #198: the rejection of a finding of alpha-site's kept review checks the evidence and posts in
// alpha-site's tree, not alpha-app's; a review of a repo with no tree is refused, naming it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

process.env.XENOMOON_DOMAIN ??= "webapp";
process.env.GAME_DIR = mkdtempSync(path.join(tmpdir(), "xeno-reject-repo-"));
const { rejectFinding } = await import("./reject-finding-tool.js");
const { makeCallerQueue } = await import("../core/session-permissions.js");

const HEAD = "a".repeat(40);
const TREES = [
  { repo: "alpha-app", worktree: "/ws/alpha-app-162", branch: "fix/162-app", head: "b".repeat(40), main: "/ws/alpha-app" }, // prettier-ignore
  { repo: "alpha-site", worktree: "/ws/alpha-site-162", branch: "fix/162-site", head: HEAD, main: "/ws/alpha-site" }, // prettier-ignore
];
const input = { issue: 162, head: HEAD, id: "F2", kind: "not-caused", reason: "Older code.", evidence: "ui/x.js:1" }; // prettier-ignore

/** @param {string} repo */
function run(repo) {
  /** @type {string[]} */ const at = [];
  const review = {
    head: HEAD,
    counts: { p0: 0, p1: 1, p2: 0, p3: 0 },
    text: "",
    findings: [{ id: "F2", severity: "P1", title: "A hole", text: "## [P1] A hole" }],
    repo,
  };
  const deps = {
    callers: makeCallerQueue(),
    send: () => {},
    projectDir: "/ws",
    readReview: () => review,
    locate: () => TREES,
    git: (/** @type {string[]} */ _args, /** @type {string} */ cwd) => (at.push(`git @${cwd}`), { code: 0, stdout: "x\n" }), // prettier-ignore
    gh: (/** @type {string[]} */ args, /** @type {{ cwd: string }} */ opts) => (at.push(`gh ${args[2]} @${opts.cwd}`), { code: 0, stdout: "", stderr: "" }), // prettier-ignore
    write: () => ({ state: /** @type {any} */ ({}), list: [] }),
    now: () => "2026-12-17T00:00:00.000Z",
  };
  return { text: rejectFinding(input, "xenomoon:senior-analyst", /** @type {any} */ (deps)), at };
}

test("a finding of alpha-site's review: evidence read and the comment posted in alpha-site's tree", () => {
  const r = run("alpha-site");
  assert.match(r.text, /^RECORDED: F2/);
  assert.deepEqual(r.at, ["git @/ws/alpha-site-162", "gh fix/162-site @/ws/alpha-site-162"]);
});

test("a review of a repo with no tree: refused, naming the repo, nothing read or posted", () => {
  const r = run("alpha-docs");
  assert.match(
    r.text,
    /^REFUSED: the work of #162 cannot be found: alpha-docs has no tree of #162/,
  );
  assert.deepEqual(r.at, []);
});
