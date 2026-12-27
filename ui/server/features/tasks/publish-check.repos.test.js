// #198: the board's Publish check at a workspace of two repos (alpha-app, alpha-site). Each child is
// read in its own folder with the parent's way; ready only when a child takes part and every child
// that takes part is merged (the PR's state, never ancestry). gh, git and the workspace are injected.
import { test } from "node:test";
import assert from "node:assert/strict";
import { gatherPublishFacts, publishVerdict } from "./publish-check.js";
import { cites } from "./publish-check.repos.js";

/** @typedef {import("./publish-check.js").PublishDeps} PublishDeps */
const ROOT = "/ws";
const APP = "/ws/alpha-app";
const SITE = "/ws/alpha-site";
/** @type {import("../../../lib/ways-of-working.js").WaysOfWorking} */
const WAYS = { way: "pr-into-main", main: "main", goLive: "none" };

/** A gh pull request row citing #159. @param {number} number @param {"MERGED" | "OPEN"} state
 * @param {string} head */
const pr = (number, state, head) => ({ number, title: `fix (#159)`, body: "", state, baseRefName: "main", headRefName: head, headRefOid: "h".repeat(40), mergeCommit: state === "MERGED" ? { oid: `${number}`.repeat(40).slice(0, 40) } : null }); // prettier-ignore

/** A child's local git: `checked` the branches checked out (main checkout first), `all` every local
 * branch, `log` the subjects of `<base>..<branch>` by branch.
 * @typedef {{ checked?: string[], all?: string[], log?: Record<string, string> }} Local */

/** A git that lists one commit of subject `s` (none when ""), and no base repo update merge.
 * @param {string} s @returns {(args: string[]) => string} */
const logOf = (s) => (args) => (args[1] === "--merges" || !s ? "" : `${"c".repeat(40)}\t${s}`);

/** The deps of one check. `prs`: the rows per code repo (a string: gh fails with it);
 * `local`: the git of each child. @param {Record<string, unknown[] | string>} prs
 * @param {Record<string, Local>} [local] @returns {PublishDeps} */
function deps(prs, local = {}) {
  return {
    workspace: () => ({ repos: [{ name: "alpha-app", dir: APP }, { name: "alpha-site", dir: SITE }] }), // prettier-ignore
    // #283: the children share one issue list (alpha-app's), so a bare 159 is read there and every
    // child is read; with their own lists a bare number is refused (publish-check.two-repos.test.js).
    repo: (dir) => {
      if (dir === APP) return { code: "o/alpha-app", issues: "o/alpha-app", form: "hash" };
      if (dir === SITE) return { code: "o/alpha-site", issues: "o/alpha-app", form: "hash" };
      throw new Error(`no code repo at ${dir}`);
    },
    ways: (dir) => (dir === ROOT ? WAYS : null),
    config: () => null,
    gh: (args) => {
      // #265: the issue lives in alpha-app's list.
      if (args[0] === "issue" && args[4] !== "o/alpha-app")
        throw new Error("GraphQL: Could not resolve to an issue or pull request with the number of 159."); // prettier-ignore
      if (args[0] === "issue") return JSON.stringify({ body: "How far: merged", state: "OPEN", url: "u/issues/159" }); // prettier-ignore
      const rows = prs[String(args[3])] ?? [];
      if (typeof rows === "string") throw new Error(rows);
      return JSON.stringify(rows);
    },
    git: (args, _slice, dir) => {
      const l = local[dir === APP ? "alpha-app" : "alpha-site"] ?? {};
      const a = args.join(" ");
      if (a === "worktree list --porcelain")
        return (l.checked ?? ["main"]).map((b, i) => `worktree ${dir}${i ? `-${i}` : ""}\nHEAD x\nbranch refs/heads/${b}\n`).join("\n"); // prettier-ignore
      if (a === "branch --list --format=%(refname:short)") return (l.all ?? l.checked ?? ["main"]).join("\n"); // prettier-ignore
      if (args[0] === "log") return logOf(l.log?.[String(args[2]).split("..")[1] ?? ""] ?? "")(args); // prettier-ignore
      return ""; // `git branch --list <head>`: the merged PR's branch is gone
    },
  };
}

const check = (/** @type {PublishDeps} */ d) => {
  const f = gatherPublishFacts(159, ROOT, d);
  return { f, v: publishVerdict(f) };
};

test("alpha-app merged, alpha-site open with its worktree: not ready, the line names alpha-site", () => {
  const { v } = check(deps({ "o/alpha-app": [pr(7, "MERGED", "fix/159-a")], "o/alpha-site": [pr(8, "OPEN", "fix/159-b")] }, { "alpha-site": { checked: ["main", "fix/159-b"] } })); // prettier-ignore
  assert.deepEqual(v, { ready: false, missing: "alpha-site · the pull request #8 is not merged" });
});

test("both merged by squash (their branch commits are not on main): ready, landed, each repo's commit listed", () => {
  const { f, v } = check(deps({ "o/alpha-app": [pr(7, "MERGED", "fix/159-a")], "o/alpha-site": [pr(8, "MERGED", "fix/159-b")] })); // prettier-ignore
  assert.deepEqual(v, { ready: true, landing: "merged" });
  assert.deepEqual(
    f.repos?.map((r) => [r.child, r.pr?.number, r.merged, r.landing]),
    [
      ["alpha-app", 7, true, "7".repeat(40)],
      ["alpha-site", 8, true, "8".repeat(40)],
    ],
  );
});

test("alpha-site has only an open PR made elsewhere (no branch, no worktree): it takes part, not ready", () => {
  const { f, v } = check(deps({ "o/alpha-app": [pr(7, "MERGED", "fix/159-a")], "o/alpha-site": [pr(8, "OPEN", "fix/159-b")] })); // prettier-ignore
  assert.equal(f.repos?.[1]?.takesPart, true);
  assert.deepEqual(v, { ready: false, missing: "alpha-site · the pull request #8 is not merged" });
});

test("alpha-site's gh read fails while alpha-app is merged: not ready with alpha-site's line", () => {
  const { v } = check(deps({ "o/alpha-app": [pr(7, "MERGED", "fix/159-a")], "o/alpha-site": "gh: HTTP 502" })); // prettier-ignore
  assert.deepEqual(v, { ready: false, missing: "alpha-site · cannot read the pull requests citing #159: gh: HTTP 502" }); // prettier-ignore
});

test("a branch named for the issue checked out nowhere and no PR: not ready, naming the repo and the branch", () => {
  const { v } = check(deps({ "o/alpha-app": [pr(7, "MERGED", "fix/159-a")] }, { "alpha-site": { checked: ["main"], all: ["main", "fix/159-x"] } })); // prettier-ignore
  assert.deepEqual(v, { ready: false, missing: "alpha-site · branch fix/159-x of #159 is checked out nowhere — make its worktree or delete it" }); // prettier-ignore
});

test("a checked-out branch holding a commit citing the issue takes part: no PR there, not ready", () => {
  const local = {
    "alpha-site": { checked: ["main", "wip"], log: { wip: "Tweak the page (#159)" } },
  };
  const { f, v } = check(deps({ "o/alpha-app": [pr(7, "MERGED", "fix/159-a")] }, local));
  assert.equal(f.repos?.[1]?.takesPart, true);
  assert.deepEqual(v, { ready: false, missing: "alpha-site · no pull request cites #159" });
});

test("the Publish check (#234): pull requests titled (#N, slice K) and (#A, #N) cite N; a branch commit in either form takes part", () => {
  const titled = (/** @type {number} */ n, /** @type {string} */ title) => ({ ...pr(n, "MERGED", `fix/159-${n}`), title }); // prettier-ignore
  const { v } = check(deps({ "o/alpha-app": [titled(7, "fix (#159, slice 1)")], "o/alpha-site": [titled(8, "fix (#160, #159)")] })); // prettier-ignore
  assert.deepEqual(v, { ready: true, landing: "merged" });
  const f = /** @type {import("./publish-check.js").PublishFacts} */ ({ issue: "159", form: "words" }); // prettier-ignore
  const git = logOf;
  assert.equal(cites(git("Tweak (issue 159, slice 1)"), "main", "wip", f), true);
  assert.equal(cites(git("Tweak (issue 160, issue 159)"), "main", "wip", f), true);
  assert.equal(cites(git("Tweak (issue 1590)"), "main", "wip", f), false);
  assert.equal(cites(git("Tweak (#160, #159)"), "main", "wip", { ...f, form: "hash" }), true);
});

test("no child takes part: not ready, the repos looked at named", () => {
  const { v } = check(deps({}));
  assert.deepEqual(v, { ready: false, missing: "no repo has a pull request or a checked-out branch of #159 (looked at alpha-app, alpha-site)" }); // prettier-ignore
});
