// plugin/hooks/allow-project-edits.sh (#125): a sub-agent's edit inside a LINKED worktree of the
// project's repo draws the same grant as an edit in the project folder, with the same carve-outs
// relative to that worktree's root. The hook is spawned with a payload on stdin and the project as cwd.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { testTempDir } from "./test-temp-dir.js";
import { TEXT_EXTENSIONS } from "./own-folder-changes.js";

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

const parent = realpathSync(testTempDir("xm-allow-edits-"));
const proj = path.join(parent, "proj");
const wt = path.join(parent, "proj-12");
const wtSpace = path.join(parent, "proj 13");
const stranger = path.join(parent, "proj-14"); // a sibling folder that is NOT a worktree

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

/** @param {string} filePath @param {boolean} [sub] @param {string} [library] @param {string} [cwd] @returns {string} the hook's stdout */
const run = (filePath, sub = true, library = "", cwd = proj) => {
  const payload = { tool_name: "Edit", tool_input: { file_path: filePath }, ...(sub ? { agent_id: "a1" } : {}) }; // prettier-ignore
  const env = { ...gitEnv, PWD: cwd, XENOMOON_LIBRARY: library, XENOMOON_ASSET_LIBRARY: "" };
  const r = spawnSync("bash", [HOOK], { cwd, env, input: JSON.stringify(payload), encoding: "utf8" }); // prettier-ignore
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
};
const ALLOW = /"permissionDecision":"allow"/;

test(
  "#334: below a folder the owner's order opened, only a text file is granted, never code",
  { skip },
  () => {
    const dir = path.join(proj, "design");
    mkdirSync(path.join(proj, ".xenomoon"), { recursive: true });
    const state = path.join(proj, ".xenomoon", "own-folder-changes.json");
    writeFileSync(state, JSON.stringify({ changes: [], open: [{ session: "s9", files: [dir], message: "t", at: "t" }], spent: {}, setup: null })); // prettier-ignore
    /** @param {string} file */
    const as = (file) => {
      const payload = { tool_name: "Edit", tool_input: { file_path: file }, agent_id: "a1", session_id: "s9" }; // prettier-ignore
      const env = { ...gitEnv, PWD: proj, XENOMOON_LIBRARY: "", XENOMOON_ASSET_LIBRARY: "" };
      return spawnSync("bash", [HOOK], { cwd: proj, env, input: JSON.stringify(payload), encoding: "utf8" }).stdout; // prettier-ignore
    };
    assert.match(as(path.join(dir, "notes.md")), ALLOW);
    assert.equal(as(path.join(dir, "tool.js")), "", "code below an opened folder");
    writeFileSync(state, "{}");
  },
);

test("#334: the hook's text extensions are the list of ui/lib/own-folder-changes.js", () => {
  const m = /^OWN_TEXT_EXT="([^"]*)"$/m.exec(readFileSync(HOOK, "utf8"));
  assert.deepEqual(m?.[1]?.split(" "), TEXT_EXTENSIONS);
});

test("a sub-agent's edit in a linked worktree is granted, also a new nested file", { skip }, () => {
  assert.match(run(path.join(wt, "src", "a.js")), ALLOW);
  assert.match(run(path.join(wt, "new", "dir", "b.js")), ALLOW);
});

test(
  "#334: .claude/CLAUDE.md the owner's order opened for THIS chat is granted; another chat's is not",
  { skip },
  () => {
    const file = path.join(proj, ".claude", "CLAUDE.md");
    mkdirSync(path.join(proj, ".xenomoon"), { recursive: true });
    writeFileSync(path.join(proj, ".xenomoon", "own-folder-changes.json"), JSON.stringify({ changes: [], open: [{ session: "s1", files: [file], message: "t", at: "t" }], spent: {}, setup: null })); // prettier-ignore
    /** @param {string} session */
    const as = (session) => {
      const payload = { tool_name: "Edit", tool_input: { file_path: file }, agent_id: "a1", session_id: session }; // prettier-ignore
      const env = { ...gitEnv, PWD: proj, XENOMOON_LIBRARY: "", XENOMOON_ASSET_LIBRARY: "" };
      return spawnSync("bash", [HOOK], { cwd: proj, env, input: JSON.stringify(payload), encoding: "utf8" }).stdout; // prettier-ignore
    };
    assert.match(as("s1"), ALLOW);
    assert.equal(as("s2"), "");
    assert.equal(
      run(path.join(proj, ".claude", "settings.json")),
      "",
      "the rest of .claude/ stays closed",
    );
  },
);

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

// #266: every grant is judged on the real path. A plain project (no git) with a write-grants
// file, reached also through a symlinked root; `out` is a folder link from inside it to outside.
const app = path.join(parent, "alpha-app");
const appLink = path.join(parent, "alpha-app-link");
if (hasJq) {
  mkdirSync(path.join(app, "src"), { recursive: true });
  mkdirSync(path.join(app, ".xenomoon"), { recursive: true });
  writeFileSync(path.join(app, "src", "a.js"), "");
  writeFileSync(path.join(app, ".xenomoon", "write-grants"), ".xenomoon\n.claude/skills\n");
  symlinkSync(app, appLink);
  symlinkSync(stranger, path.join(app, "out"));
}
/** @param {string} filePath @param {string} [cwd] */
const inApp = (filePath, cwd = app) => run(filePath, true, "", cwd);

test(
  "another spelling of an outside path, or a go-up step anywhere, gets no allow",
  { skip },
  () => {
    assert.equal(inApp(`${app}/src/../../proj-14/a.js`), "");
    assert.equal(inApp("../proj-14/a.js"), "");
    assert.equal(inApp(`${app}/src/../src/a.js`), "");
    assert.equal(inApp(path.join(app, "out", "a.js")), "");
  },
);

test(
  "a closed folder in another letter case gets no allow; the library deny ignores case",
  { skip },
  () => {
    assert.equal(inApp(path.join(app, ".CLAUDE", "x.md")), "");
    assert.equal(inApp(path.join(app, "Design", "prd.md")), "");
    mkdirSync(path.join(parent, "fwlib2"), { recursive: true });
    assert.match(
      run(path.join(parent, "FWLIB2", "x.md"), true, path.join(parent, "fwlib2"), app),
      DENY,
    );
  },
);

test(
  "the write-grants file stays closed, also when a grants line names its folder",
  { skip },
  () => {
    assert.equal(inApp(path.join(app, ".xenomoon", "write-grants")), "");
    assert.equal(inApp(path.join(app, ".xenomoon", "WRITE-GRANTS")), "");
  },
);

test(
  "a write-grants file that is a link to a project file closes the link and its target",
  { skip },
  () => {
    const beta = path.join(parent, "beta-app");
    mkdirSync(path.join(beta, "src"), { recursive: true });
    mkdirSync(path.join(beta, ".xenomoon"), { recursive: true });
    writeFileSync(path.join(beta, "src", "a.js"), "");
    writeFileSync(path.join(beta, "src", "grants.txt"), "src\n");
    symlinkSync(path.join("..", "src", "grants.txt"), path.join(beta, ".xenomoon", "write-grants"));
    assert.equal(run(path.join(beta, ".xenomoon", "write-grants"), true, "", beta), "");
    assert.equal(run(path.join(beta, "src", "grants.txt"), true, "", beta), "");
    assert.equal(run(path.join(beta, "src", "GRANTS.txt"), true, "", beta), "");
    assert.match(run(path.join(beta, "src", "a.js"), true, "", beta), ALLOW);
  },
);

test("a grants line works when the project is reached through a symlinked root", { skip }, () => {
  assert.match(inApp(path.join(app, ".claude", "skills", "x.md"), appLink), ALLOW);
  assert.match(inApp(path.join(appLink, ".claude", "skills", "y.md"), appLink), ALLOW);
});

test("normal project writes stay allowed, typed in any plain form", { skip }, () => {
  assert.match(inApp(path.join(app, "src", "a.js")), ALLOW);
  assert.match(inApp("src/new.js"), ALLOW);
  assert.match(inApp("./src/a.js"), ALLOW);
  assert.match(inApp(path.join(appLink, "src", "a.js"), appLink), ALLOW);
});
