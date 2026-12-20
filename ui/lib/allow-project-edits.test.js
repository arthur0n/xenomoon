// plugin/hooks/allow-project-edits.sh (#125): a sub-agent's edit inside a LINKED worktree of the
// project's repo draws the same grant as an edit in the project folder, with the same carve-outs
// relative to that worktree's root. The hook is spawned with a payload on stdin and the project as cwd.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const HOOK = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "plugin",
  "hooks",
  "allow-project-edits.sh",
);
const hasJq = spawnSync("jq", ["--version"]).status === 0;
const skip = hasJq ? false : "jq is not installed; the hook needs it";

const parent = realpathSync(mkdtempSync(path.join(os.tmpdir(), "xm-allow-edits-")));
const proj = path.join(parent, "proj");
const wt = path.join(parent, "proj-12");
const wtSpace = path.join(parent, "proj 13");
const stranger = path.join(parent, "proj-14"); // a sibling folder that is NOT a worktree
after(() => {
  rmSync(parent, { recursive: true, force: true });
});

// Strip inherited GIT_* so a hook-run git (e.g. under lint-staged) cannot redirect these calls.
const gitEnv = Object.fromEntries(
  Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")),
);
/** @param {string[]} args */
const git = (args) => {
  const r = spawnSync("git", ["-C", proj, ...args], { encoding: "utf8", env: gitEnv });
  assert.equal(r.status, 0, r.stderr);
};
if (hasJq) {
  mkdirSync(path.join(proj, "src"), { recursive: true });
  mkdirSync(stranger, { recursive: true });
  writeFileSync(path.join(proj, "src", "a.js"), "");
  git(["init", "-q", "-b", "main"]);
  git(["add", "."]);
  git(["-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-q", "-m", "init"]);
  git(["worktree", "add", "-q", "-b", "change/12", wt]);
  git(["worktree", "add", "-q", "-b", "change/13", wtSpace]);
}

/** @param {string} filePath @param {boolean} [sub] @param {string} [library] @returns {string} the hook's stdout */
const run = (filePath, sub = true, library = "") => {
  const payload = { tool_name: "Edit", tool_input: { file_path: filePath }, ...(sub ? { agent_id: "a1" } : {}) }; // prettier-ignore
  const env = { ...gitEnv, PWD: proj, XENOMOON_LIBRARY: library, XENOMOON_ASSET_LIBRARY: "" };
  const r = spawnSync("bash", [HOOK], { cwd: proj, env, input: JSON.stringify(payload), encoding: "utf8" }); // prettier-ignore
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
};
const ALLOW = /"permissionDecision":"allow"/;

test("a sub-agent's edit in a linked worktree is granted, also a new nested file", { skip }, () => {
  assert.match(run(path.join(wt, "src", "a.js")), ALLOW);
  assert.match(run(path.join(wt, "new", "dir", "b.js")), ALLOW);
});

test("the worktree's .claude/ and root design/ stay ungranted", { skip }, () => {
  assert.equal(run(path.join(wt, ".claude", "x")), "");
  assert.equal(run(path.join(wt, "design", "prd.md")), "");
});

test("a sibling folder that is not a worktree, and a ../ escape, get no decision", { skip }, () => {
  assert.equal(run(path.join(stranger, "a.js")), "");
  assert.equal(run(`${wt}/nope/../../proj-14/a.js`), "");
});

test("the main thread gets no decision in a worktree", { skip }, () => {
  assert.equal(run(path.join(wt, "src", "a.js"), false), "");
});

test("a project path is still granted", { skip }, () => {
  assert.match(run(path.join(proj, "src", "a.js")), ALLOW);
});

test("a worktree path with a space is granted", { skip }, () => {
  assert.match(run(path.join(wtSpace, "src", "a.js")), ALLOW);
});

// A LEAF symlink is judged by where the write lands: out of the worktree, into the main checkout,
// into a .claude/ dir, or dangling outside → no decision; to a file in the same worktree → allow.
test("a leaf symlink in a worktree is judged by its destination", { skip }, () => {
  writeFileSync(path.join(stranger, "out.js"), "");
  mkdirSync(path.join(wt, ".claude"), { recursive: true });
  symlinkSync(path.join(stranger, "out.js"), path.join(wt, "src", "to-out.js"));
  symlinkSync(path.join(proj, "src", "a.js"), path.join(wt, "src", "to-main.js"));
  symlinkSync(path.join(wt, ".claude", "x.md"), path.join(wt, "src", "to-claude.md"));
  symlinkSync(path.join(stranger, "gone.js"), path.join(wt, "src", "dangling.js"));
  symlinkSync("a.js", path.join(wt, "src", "to-in.js"));
  symlinkSync("to-out.js", path.join(wt, "src", "hop.js"));
  assert.equal(run(path.join(wt, "src", "to-out.js")), "");
  assert.equal(run(path.join(wt, "src", "to-main.js")), "");
  assert.equal(run(path.join(wt, "src", "to-claude.md")), "");
  assert.equal(run(path.join(wt, "src", "dangling.js")), "");
  assert.equal(run(path.join(wt, "src", "hop.js")), "");
  assert.match(run(path.join(wt, "src", "to-in.js")), ALLOW);
});

// #87: only a promotion writes the framework library. The library sits beside the project, so a
// `..` from the project folder reaches it; it is named through a symlink so both sides must be
// resolved the same way for the deny to land.
const DENY = /"permissionDecision":"deny","permissionDecisionReason":"only a promotion writes the framework library"/; // prettier-ignore
test(
  "a sub-agent's write in the framework library is denied, also via .. and a write-grants line",
  { skip },
  () => {
    const lib = path.join(parent, "fwlib");
    const libLink = path.join(parent, "fwlib-link");
    mkdirSync(path.join(lib, "skills"), { recursive: true });
    symlinkSync(lib, libLink);
    assert.match(run(path.join(lib, "skills", "x.md"), true, libLink), DENY);
    assert.match(run(`${proj}/nope/../../fwlib/new/x.md`, true, lib), DENY);
    assert.match(run("../fwlib/x.md", true, lib), DENY);
    mkdirSync(path.join(proj, ".xenomoon"), { recursive: true });
    writeFileSync(path.join(proj, ".xenomoon", "write-grants"), `${lib}\n`);
    assert.match(run(path.join(lib, "skills", "x.md"), true, lib), DENY);
    assert.match(run(path.join(proj, "src", "a.js"), true, lib), ALLOW);
  },
);
