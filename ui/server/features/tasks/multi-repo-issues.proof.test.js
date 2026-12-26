// #265 the Design's proof, end to end with the switch on: a project of three repos x, y, z (owner
// acme), each with its own issue list. The workspace is a real temp folder (its manifest names the
// repos, read by ownListRepos / homeOfKey); gh and git are faked, no network. The board is driven
// by the same units the tasks tool runs: resolvedFlowOp (with projectIssueCtx) then setFlow.
// The Design notes of x#1 are written through the design publisher (publishDesign), gh faked.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { MULTI_REPO_KEYS, issueLabel } from "../../../lib/issue-ref.js";
import { projectIssueCtx, resolvedFlowOp } from "./tasks-store.issue.js";
import { setFlow } from "./flow-task.js";
import { gatherPublishFacts, publishReady } from "./publish-check.js";
import { publishDesign } from "./design-publish.js";

/** @typedef {import("../../../lib/types.js").Task} Task */

const WS = realpathSync(mkdtempSync(path.join(tmpdir(), "xm-multi-repo-proof-")));
const ONE = realpathSync(mkdtempSync(path.join(tmpdir(), "xm-one-repo-proof-")));
after(() => {
  rmSync(WS, { recursive: true, force: true });
  rmSync(ONE, { recursive: true, force: true });
});
const NAMES = ["x", "y", "z"];
mkdirSync(path.join(WS, ".xenomoon"));
const manifest = { version: 1, repos: NAMES.map((n) => ({ name: n, path: n, remote: `git@github.com:acme/${n}.git` })) }; // prettier-ignore
writeFileSync(path.join(WS, ".xenomoon", "workspace.json"), JSON.stringify(manifest));
for (const n of NAMES) mkdirSync(path.join(WS, n));
const NOW = "2026-12-26T10:00:00.000Z";

/** Each repo's own issue list: issue number → state. */
const LISTS = /** @type {Record<string, Record<string, string>>} */ ({
  "acme/x": { 1: "OPEN" },
  "acme/y": { 1: "OPEN", 7: "OPEN" },
  "acme/z": {},
});

/** A gh runner over LISTS (`gh issue view N -R <slug> --json state,url`), logging each read.
 * @param {string[]} reads */
const fakeRun = (reads) =>
  /** @type {typeof import("../../cli/issuekit-lib.js").run} */ (
    (_cmd, args) => {
      const [n = "", slug = ""] = [String(args[2]), String(args[4])];
      reads.push(`${slug}#${n}`);
      const state = LISTS[slug]?.[n];
      if (!state) return { status: 1, out: "", err: `GraphQL: Could not resolve to an issue or pull request with the number of ${n}.` }; // prettier-ignore
      return { status: 0, out: JSON.stringify({ state, url: `https://github.com/${slug}/issues/${n}` }), err: "" }; // prettier-ignore
    }
  );

/** The tasks tool's op "flow" on `list` in the project at `dir`: its issue read (resolvedFlowOp,
 * the project's real repo reader, the lists over fakeRun), then the flow machine (setFlow).
 * @param {Task[]} list @param {{ issue: string | number, to?: string }} op @param {string} dir @param {string[]} reads
 * @returns {{ list: Task[], error?: string }} */
function flowOp(list, op, dir, reads) {
  const found = resolvedFlowOp(list, { op: "flow", ...op }, projectIssueCtx(dir, { run: fakeRun(reads) })); // prettier-ignore
  if ("error" in found) return { list, error: found.error };
  return setFlow(list, found.op, NOW);
}

/** The keys of the open flows on `list`. @param {Task[]} list */
const openKeys = (list) =>
  list.filter((t) => t.kind === "flow" && t.status !== "done").map((t) => t.flow?.issue);

/** @type {Task[]} */
let board = [];

test("(a) x#1 and y#1 are open on the board at the same time, each shown with its repo", () => {
  assert.equal(MULTI_REPO_KEYS, true);
  /** @type {string[]} */ const reads = [];
  for (const issue of ["x#1", "y#1"]) {
    const r = flowOp(board, { issue }, WS, reads);
    assert.equal(r.error, undefined, issue);
    board = r.list;
  }
  assert.deepEqual(openKeys(board), ["x#1", "y#1"]);
  assert.deepEqual(
    board.map((t) => t.title.split(" · ")[0]),
    ["x#1", "y#1"],
  );
  assert.deepEqual(reads, [], "a typed key reads no list");
});

test("(b) a bare 1 is then refused, naming both; nothing is written", () => {
  /** @type {string[]} */ const reads = [];
  for (const to of [undefined, "triage"]) {
    const r = flowOp(board, { issue: 1, to }, WS, reads);
    assert.equal(r.error, 'op "flow" refused: issue #1 names 2 open flows (x#1, y#1). Send the one meant, e.g. x#1.'); // prettier-ignore
    assert.equal(r.list, board);
  }
  assert.deepEqual(reads, []);
});

test("(c) x#1 at Publish: commits citing (x#1) in x and y are both sent, z is skipped with its line, nothing refused", () => {
  /** @type {string[][]} */ const calls = [];
  const subjects = /** @type {Record<string, string>} */ ({ x: "feat: a thing (x#1)", y: "feat: its other half (x#1)" }); // prettier-ignore
  /** @type {import("./publish-check.js").PublishDeps} */
  const deps = {
    workspace: () => ({ repos: NAMES.map((name) => ({ name, dir: path.join(WS, name) })) }),
    repo: (dir) => `acme/${path.basename(dir)}`,
    ways: () => ({ way: "pr-into-main", main: "main", goLive: "none" }),
    config: () => null,
    gh: (args) => {
      calls.push(args);
      if (args[0] === "issue") return JSON.stringify({ body: "How far: commit", state: "OPEN" });
      return "[]";
    },
    git: (args, _slice, dir) => {
      const subject = subjects[path.basename(dir)];
      const a = args.join(" ");
      const branches = subject ? ["main", "feat/thing"] : ["main"];
      if (a === "worktree list --porcelain")
        return branches.map((b) => `worktree ${dir}-${b}\nHEAD x\nbranch refs/heads/${b}\n`).join("\n"); // prettier-ignore
      if (a.startsWith("branch --list --format")) return branches.join("\n");
      if (args[0] === "log" && args[1] !== "--merges" && subject) return `${"c".repeat(40)}\t${subject}`; // prettier-ignore
      return "";
    },
  };
  const f = gatherPublishFacts("x#1", WS, deps);
  assert.deepEqual(publishReady(f), { ready: true, note: "z · skipped: no pull request, commit on main or branch of x#1" }); // prettier-ignore
  assert.deepEqual(f.repos?.map((r) => [r.child, r.takesPart]), [["x", true], ["y", true], ["z", false]]); // prettier-ignore
  const issueReads = calls.filter((c) => c[0] === "issue").map((c) => `${c[2]} ${c[4]}`);
  assert.deepEqual(
    issueReads,
    ["1 acme/x"],
    "the issue and its How far are read once, in x's own list",
  );
});

test("(c) x#1 at Design: its Design and Plan notes land on issue 1 of x's own list", () => {
  /** @type {string[]} */ const reads = [];
  /** @type {{ list: Task[], error?: string }} */
  let moved = { list: board };
  for (const to of ["triage", "direction", "contract", "design"]) {
    moved = flowOp(moved.list, { issue: "x#1", to }, WS, reads);
    assert.equal(moved.error, undefined, to);
  }
  const state = moved.list.find((t) => t.flow?.issue === "x#1")?.flow;
  assert.equal(state?.at, "design");
  const lines = { ui: "no change", api: "no change", server: "one function", db: "no change", external: "no change", deploy: "no change", test: "unit tests", notDelivered: "none" }; // prettier-ignore
  const flow = { ...state, issue: "x#1", at: "design", triage: 0, fix: 0, design: { lines, slices: [{ n: 1, title: "First", text: "do one", done: false }], approvedAt: NOW } }; // prettier-ignore
  /** @type {string[]} */ const gh = [];
  /** @type {import("./design-publish.js").RunFn} */
  const run = (cmd, args) => {
    const line = [cmd, ...args].join(" ");
    if (cmd === "gh") gh.push(line);
    if (cmd === "git") return { status: 1, out: "", err: "fatal: not a git repository" };
    return { status: 0, out: line.includes("-X POST") ? '{"id": 7}' : "[]", err: "" };
  };
  const r = publishDesign({ issue: "x#1", flow, projectDir: WS }, { run });
  assert.deepEqual(r, { ids: { design: "7", plan: "7" }, failed: [] });
  assert.deepEqual(
    gh.filter((l) => l.includes("-X POST")),
    ["gh api -X POST repos/acme/x/issues/1/comments --input -", "gh api -X POST repos/acme/x/issues/1/comments --input -"], // prettier-ignore
  );
  assert.deepEqual(reads, []);
});

test("(d) a new bare number that only y's list has becomes y#N, each list read once", () => {
  /** @type {string[]} */ const reads = [];
  const r = flowOp(board, { issue: 7 }, WS, reads);
  assert.equal(r.error, undefined);
  assert.deepEqual(openKeys(r.list), ["x#1", "y#1", "y#7"]);
  assert.equal(issueLabel("y#7"), "y#7");
  assert.deepEqual(reads, ["acme/x#7", "acme/y#7", "acme/z#7"]);
});

test("a normal one-repo project shows no change: a bare 1 is #1, no list read, a repo key refused", () => {
  /** @type {string[]} */ const reads = [];
  const r = flowOp([], { issue: 1 }, ONE, reads);
  assert.deepEqual(openKeys(r.list), ["1"]);
  assert.equal(r.list[0]?.title.split(" · ")[0], "#1");
  const keyed = flowOp(r.list, { issue: "x#1" }, ONE, reads);
  assert.match(String(keyed.error), /^op "flow" refused: issue "x#1" names a repo, and this project is not a multi-repo project/); // prettier-ignore
  assert.deepEqual(reads, []);
});
