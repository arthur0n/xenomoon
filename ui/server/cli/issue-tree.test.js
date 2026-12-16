// #159, #180: where an issue's tree is found, over fake reads (no git): the sibling worktree when
// there is one; the main checkout for a way with no built-in worktrees, also when the way is the
// workspace parent's; and the module loads with no bound domain and no core/config.js.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { locateIssueTree } from "./issue-tree.js";

const MODULE = fileURLToPath(new URL("./issue-tree.js", import.meta.url));
const CONFIG = fileURLToPath(new URL("../core/config.js", import.meta.url));
const MAIN = "/code/app";
const SIBLING = "/code/app-159";
const HEAD = "A".repeat(40);

/** @typedef {{ model: string, prod: string, dev: string, worktrees: boolean }} FakeWays */

/**
 * The reads of one project: its way of working (as `branchDoctrine` gives it), which folders
 * exist, and the branch checked out in each folder.
 * @param {FakeWays | null} ways @param {Record<string, string>} branches
 */
function io(ways, branches) {
  /** @type {string[]} */ const asked = [];
  return {
    asked,
    doctrine: () => /** @type {ReturnType<typeof import("./issuekit-push.js").branchDoctrine>} */ (ways), // prettier-ignore
    mainOf: () => MAIN,
    exists: (/** @type {string} */ p) => p in branches,
    git: (/** @type {string[]} */ args, /** @type {string} */ cwd) => {
      asked.push(cwd);
      return args.includes("--abbrev-ref") ? (branches[cwd] ?? "") : HEAD;
    },
  };
}

const PR = { model: "pr-into-main", prod: "main", dev: "main", worktrees: true };

test("built in worktrees: the sibling worktree, its branch and head", () => {
  const r = io(PR, { [MAIN]: "main", [SIBLING]: "fix/159" });
  assert.deepEqual(locateIssueTree("159", "/p", r), { worktree: SIBLING, branch: "fix/159", head: HEAD.toLowerCase(), main: MAIN }); // prettier-ignore
  assert.deepEqual([...new Set(r.asked)], [SIBLING]);
});

test("built in worktrees, no sibling: refused, the main checkout is not used", () => {
  const r = io(PR, { [MAIN]: "fix/159" });
  assert.deepEqual(locateIssueTree("159", "/p", r), { error: `there is no worktree at ${SIBLING} (\`issuekit worktree 159\` makes it)`, main: MAIN }); // prettier-ignore
  assert.deepEqual(r.asked, []);
});

test("worktree: false: the main checkout and the branch checked out there", () => {
  const r = io({ ...PR, worktrees: false }, { [MAIN]: "fix/159" });
  assert.deepEqual(locateIssueTree("159", "/p", r), { worktree: MAIN, branch: "fix/159", head: HEAD.toLowerCase(), main: MAIN }); // prettier-ignore
});

test("push-to-main: the main checkout on main", () => {
  const r = io({ model: "push-to-main", prod: "main", dev: "main", worktrees: false }, { [MAIN]: "main" }); // prettier-ignore
  assert.deepEqual(locateIssueTree("159", "/p", r), { worktree: MAIN, branch: "main", head: HEAD.toLowerCase(), main: MAIN }); // prettier-ignore
});

test("worktree: false, the main checkout still on main or develop: refused", () => {
  const ways = { model: "pr-into-develop", prod: "main", dev: "develop", worktrees: false };
  for (const on of ["main", "develop"]) {
    const r = io(ways, { [MAIN]: on });
    assert.deepEqual(locateIssueTree("159", "/p", r), { error: `the main checkout ${MAIN} is on ${on}, not on the branch of #159`, main: MAIN }); // prettier-ignore
  }
});

test("a child repo without settings, its workspace parent says worktree: false: the main checkout", () => {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "issue-tree-")));
  try {
    const child = path.join(root, "acme-api");
    mkdirSync(path.join(root, ".xenomoon"));
    mkdirSync(child);
    const repos = [{ name: "acme-api", path: "acme-api", remote: "git@github.com:acme-co/acme-api.git" }]; // prettier-ignore
    writeFileSync(path.join(root, ".xenomoon", "workspace.json"), JSON.stringify({ version: 1, repos })); // prettier-ignore
    const waysOfWorking = { way: "pr-into-main", main: "main", goLive: "none", worktree: false };
    writeFileSync(path.join(root, ".xenomoon", "settings.json"), JSON.stringify({ waysOfWorking })); // prettier-ignore
    const { exists, git } = io(null, { [child]: "fix/159" }); // the way is read for real
    assert.deepEqual(locateIssueTree("159", child, { mainOf: () => child, exists, git }), { worktree: child, branch: "fix/159", head: HEAD.toLowerCase(), main: child }); // prettier-ignore
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

/** The relative imports of `file`, resolved, and theirs, to the end. @param {string} file
 * @param {Set<string>} [seen] @returns {Set<string>} */
function importsOf(file, seen = new Set()) {
  if (seen.has(file)) return seen;
  seen.add(file);
  const src = readFileSync(file, "utf8");
  for (const m of src.matchAll(/(?:\bfrom|\bimport)\s*\(?\s*["'](\.{1,2}\/[^"']+)["']/g))
    importsOf(path.resolve(path.dirname(file), m[1] ?? ""), seen);
  return seen;
}

test("loads with no bound domain and imports no core/config.js", () => {
  assert.ok(!importsOf(MODULE).has(CONFIG), "issue-tree.js reaches core/config.js");
  const cwd = realpathSync(mkdtempSync(path.join(tmpdir(), "issue-tree-load-")));
  try {
    const env = { ...process.env };
    delete env.XENOMOON_DOMAIN;
    const code = `await import(${JSON.stringify(pathToFileURL(MODULE).href)});`;
    const r = spawnSync(process.execPath, ["--input-type=module", "-e", code], { cwd, env, encoding: "utf8" }); // prettier-ignore
    assert.equal(r.status, 0, r.stderr);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
