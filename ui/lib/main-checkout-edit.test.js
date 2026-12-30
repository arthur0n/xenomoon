// main-checkout-edit.js (#125): a sub-agent's edit of a file in the main checkout of a project built
// in worktrees is denied; the main loop, sibling worktrees, `.xenomoon/**`, and projects not built
// in worktrees (or with no recorded way) pass. Symlinks are judged by their real target.
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import { mkdirSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { projectSettingsFile } from "./project-paths.js";
import { MAIN_CHECKOUT_EDIT_DENY, mainCheckoutEditDeny } from "./main-checkout-edit.js";
import { testTempDir } from "./test-temp-dir.js";
import { closeTurn, endSetup, openForOrder, placeInOwnFolder, startSetupChat } from "./own-folder-changes.js"; // prettier-ignore

const parent = realpathSync(testTempDir("xm-mcedit-"));
const proj = path.join(parent, "proj");
const sibling = path.join(parent, "proj-12"); // a worktree issuekit makes: `<main>-<N>`
mkdirSync(path.join(proj, ".xenomoon"), { recursive: true });
mkdirSync(path.join(proj, "src"), { recursive: true });
mkdirSync(sibling, { recursive: true });

/** @param {Record<string, unknown> | null} block the waysOfWorking block, null: none recorded */
const way = (block) => {
  writeFileSync(projectSettingsFile(proj), JSON.stringify(block ? { waysOfWorking: block } : {}));
};
const PR = { way: "pr-into-main", main: "main", goLive: "none" };
/** @param {string} filePath @param {Partial<{ toolName: string, isSubagent: boolean, session: string }>} [o] */
const judge = (filePath, o = {}) =>
  mainCheckoutEditDeny({ toolName: "Edit", filePath, projectDir: proj, isSubagent: true, ...o });

test("#334: a file the owner's order opened for this chat, or the setup chat's edit, is not denied", () => {
  way(PR);
  const claude = path.join(proj, "CLAUDE.md");
  const at = placeInOwnFolder(proj, claude);
  assert.ok(at);
  openForOrder(proj, {
    session: "s1",
    message: "t-order",
    files: [{ real: at.real, rel: at.rel }],
  });
  assert.equal(judge(claude, { session: "s1" }), null);
  assert.equal(judge(claude, { session: "s2" }), MAIN_CHECKOUT_EDIT_DENY, "another chat");
  assert.equal(judge(path.join(proj, "src", "a.js"), { session: "s1" }), MAIN_CHECKOUT_EDIT_DENY, "code"); // prettier-ignore
  closeTurn(proj, "s1");
  assert.equal(judge(claude, { session: "s1" }), MAIN_CHECKOUT_EDIT_DENY, "the turn ended");
  startSetupChat(proj, "s9");
  assert.equal(judge(claude, { session: "s9" }), null, "the setup chat: its card asks");
  endSetup(proj);
  assert.equal(judge(claude, { session: "s9" }), MAIN_CHECKOUT_EDIT_DENY);
});

test("a sub-agent's edit of a project file under pr-into-main is denied, naming issuekit worktree", () => {
  way(PR);
  assert.equal(judge(path.join(proj, "src", "a.js")), MAIN_CHECKOUT_EDIT_DENY);
  assert.equal(judge(path.join(proj, "new", "dir", "b.js"), { toolName: "Write" }), MAIN_CHECKOUT_EDIT_DENY); // prettier-ignore
  assert.match(MAIN_CHECKOUT_EDIT_DENY, /issuekit worktree <N>/);
});

test(".xenomoon/**, a sibling worktree and the main loop pass", () => {
  way(PR);
  assert.equal(judge(path.join(proj, ".xenomoon", "handoffs", "x.md")), null);
  assert.equal(judge("../proj-12/a.js"), null); // relative: resolves against the project
  assert.equal(judge(path.join(sibling, "a.js")), null);
  assert.equal(judge(path.join(proj, "src", "a.js"), { isSubagent: false }), null);
  assert.equal(judge(path.join(proj, "src", "a.js"), { toolName: "Read" }), null);
});

test("push-to-main, pr-into-main with worktree false, and no recorded way all pass", () => {
  const file = path.join(proj, "src", "a.js");
  way({ way: "push-to-main", main: "main", goLive: "none" });
  assert.equal(judge(file), null);
  way({ ...PR, worktree: false });
  assert.equal(judge(file), null);
  way(null);
  assert.equal(judge(file), null);
});

test("a ../ path that resolves back inside the project is denied", () => {
  way(PR);
  assert.equal(judge("../proj/src/a.js"), MAIN_CHECKOUT_EDIT_DENY);
  assert.equal(judge(path.join(sibling, "..", "proj", "src", "a.js")), MAIN_CHECKOUT_EDIT_DENY);
});

// Judged by the REAL target: the write lands where the link points, so a link in the project
// pointing at a sibling worktree writes the worktree (allowed), and a link outside pointing into
// the main checkout writes the main checkout (denied). Judging the link's own path would get both wrong.
test("symlinks are judged by their real target, both ways", () => {
  way(PR);
  symlinkSync(sibling, path.join(proj, "to-wt"));
  symlinkSync(path.join(proj, "src"), path.join(parent, "to-main"));
  assert.equal(judge(path.join(proj, "to-wt", "a.js")), null);
  assert.equal(judge(path.join(parent, "to-main", "a.js")), MAIN_CHECKOUT_EDIT_DENY);
});

// A registered linked worktree NESTED under the main checkout is that worktree, not the main
// checkout; a plain folder at the same depth stays the main checkout. Runs last: it makes proj a repo.
test("a file in a nested registered worktree passes; a nested plain folder is still denied", () => {
  way(PR);
  // Strip inherited GIT_* so a hook-run git (e.g. under lint-staged) cannot redirect the calls.
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")),
  );
  /** @param {string[]} args */
  const git = (args) => {
    const r = spawnSync("git", ["-C", proj, ...args], { encoding: "utf8", env });
    assert.equal(r.status, 0, r.stderr);
  };
  writeFileSync(path.join(proj, "src", "a.js"), "");
  git(["init", "-q", "-b", "main"]);
  git(["add", "src"]);
  git(["-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-q", "-m", "init"]);
  git(["worktree", "add", "-q", "-b", "change/7", path.join(proj, "wt", "proj-7")]);
  mkdirSync(path.join(proj, "wt", "plain"), { recursive: true });
  assert.equal(judge(path.join(proj, "wt", "proj-7", "src", "a.js")), null);
  assert.equal(judge(path.join(proj, "wt", "proj-7", "new", "b.js")), null);
  assert.equal(judge(path.join(proj, "wt", "plain", "a.js")), MAIN_CHECKOUT_EDIT_DENY);
  assert.equal(judge(path.join(proj, "src", "a.js")), MAIN_CHECKOUT_EDIT_DENY);
});

test("a workspace parent: the child repo's main checkout is denied, its sibling worktree and the parent's own files pass (#140)", () => {
  const ws = path.join(parent, "ws");
  const child = path.join(ws, "app");
  mkdirSync(path.join(ws, ".xenomoon"), { recursive: true });
  mkdirSync(path.join(child, "src"), { recursive: true });
  mkdirSync(path.join(ws, "app-12"), { recursive: true });
  spawnSync("git", ["init", "-q", child]);
  writeFileSync(path.join(ws, ".xenomoon", "workspace.json"), JSON.stringify({ version: 1, repos: [{ name: "app", path: "app", remote: "https://github.com/o/app.git" }] })); // prettier-ignore
  writeFileSync(projectSettingsFile(ws), JSON.stringify({ waysOfWorking: PR }));
  /** @param {string} f */
  const j = (f) => mainCheckoutEditDeny({ toolName: "Edit", filePath: f, projectDir: ws, isSubagent: true }); // prettier-ignore
  assert.equal(j(path.join(child, "src", "a.js")), MAIN_CHECKOUT_EDIT_DENY);
  assert.equal(j(path.join(ws, "app-12", "a.js")), null);
  assert.equal(j(path.join(ws, "notes.md")), null);
});
