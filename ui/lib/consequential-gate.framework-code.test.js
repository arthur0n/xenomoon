// #299: the real consequential-gate hook refuses a change to framework code from a project session
// (its start folder in XENOMOON_PROJECT_DIR), and the framework project's change to its own copy
// passes. Isolated: the hook runs from a temporary framework fixture (its `ui` is a link to this
// checkout's code, its own `.xenomoon.json` registers the framework project), with HOME in a temp
// folder, so no test reads the real install config or the real home. A copy of the hook with a
// missing or broken check refuses (fail closed). One child process per call, run together.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { copyFileSync, mkdirSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { FRAMEWORK_CODE_DENY, FRAMEWORK_MARKERS } from "./framework-code.js";
import { parseJSON } from "./json.js";
import { testTempDir } from "./test-temp-dir.js";

const SOURCE = realpathSync(fileURLToPath(new URL("../..", import.meta.url)));
const tmp = realpathSync(testTempDir("xm-fwcode-gate-"));
const home = path.join(tmp, "home");
mkdirSync(home);
const xdg = path.join(tmp, "xdg");
mkdirSync(xdg);

// The framework fixture: the running install of these tests. Its hooks are copies of this
// checkout's (no framework-root.generated, so the hook's root is the fixture), its `ui` a link.
const FRAMEWORK = path.join(tmp, "fw");
mkdirSync(path.join(FRAMEWORK, "plugin", "hooks"), { recursive: true });
symlinkSync(path.join(SOURCE, "ui"), path.join(FRAMEWORK, "ui"));
for (const f of ["consequential-gate.mjs", "project-policy.mjs"])
  copyFileSync(path.join(SOURCE, "plugin", "hooks", f), path.join(FRAMEWORK, "plugin", "hooks", f)); // prettier-ignore
const GATE = path.join(FRAMEWORK, "plugin", "hooks", "consequential-gate.mjs");
const installFile = path.join(FRAMEWORK, "notes.md");
writeFileSync(installFile, "x\n");
const spine = path.join(FRAMEWORK, "ui", "orchestrator-spine.md");

const project = path.join(tmp, "alpha-app");
mkdirSync(path.join(project, ".xenomoon"), { recursive: true });
// The framework project: a copy of the framework that the fixture's config registers.
const fwProject = path.join(tmp, "fw-project");
for (const m of [...FRAMEWORK_MARKERS, ".xenomoon/settings.json"]) {
  mkdirSync(path.dirname(path.join(fwProject, m)), { recursive: true });
  writeFileSync(path.join(fwProject, m), "{}\n");
}
const projects = { fw: { dir: fwProject, domain: "framework" } };
writeFileSync(path.join(FRAMEWORK, ".xenomoon.json"), JSON.stringify({ projects }));

/** The hook's decision and reason for one call ("" when silent). `start` is the server's start
 * folder, `claude` a terminal session's. HOME is the temp home; git reads no global or system config.
 * @param {{ gate?: string, start?: string, claude?: string, tool: string, input: Record<string, unknown>, cwd?: string }} c
 * @returns {Promise<{ decision: string, reason: string }>} */
function gate({ gate: script = GATE, start, claude, tool, input, cwd = project }) {
  /** @type {NodeJS.ProcessEnv} */
  const env = { ...process.env, HOME: home, XDG_CONFIG_HOME: xdg, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" }; // prettier-ignore
  for (const k of ["CLAUDE_PROJECT_DIR", "XENOMOON_PROJECT_DIR", "XENOMOON_PROJECT_SESSION"]) delete env[k]; // prettier-ignore
  if (start) env.XENOMOON_PROJECT_DIR = start;
  if (claude) env.CLAUDE_PROJECT_DIR = claude;
  return new Promise((resolve, reject) => {
    const child = spawn("node", [script], { env, stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    child.stdout.on("data", (d) => (out += String(d)));
    child.on("error", reject);
    child.on("close", () => {
      const parsed = /** @type {{ hookSpecificOutput?: { permissionDecision?: string, permissionDecisionReason?: string } }} */ (parseJSON(out || "{}")); // prettier-ignore
      const o = parsed.hookSpecificOutput ?? {};
      resolve({ decision: o.permissionDecision ?? "", reason: o.permissionDecisionReason ?? "" });
    });
    child.stdin.end(JSON.stringify({ tool_name: tool, tool_input: input, cwd }));
  });
}
const DENIED = { decision: "deny", reason: FRAMEWORK_CODE_DENY };
const SILENT = { decision: "", reason: "" };
const MERGE_FW = "gh pr merge 5 -R acme/xenomoon";

test("a project session's edit, push and merge on the framework are refused: file an issue", async () => {
  const got = await Promise.all([
    gate({ start: project, tool: "Edit", input: { file_path: installFile } }),
    gate({ start: project, tool: "Edit", input: { file_path: spine } }),
    gate({ start: project, tool: "Bash", input: { command: `git -C ${FRAMEWORK} push origin fix` } }), // prettier-ignore
    gate({ start: project, tool: "Bash", input: { command: `cd ${FRAMEWORK} && gh pr merge 5` } }),
    gate({ start: project, tool: "Bash", input: { command: "issuekit framework-fix start 5" } }),
    gate({ start: project, tool: "Bash", input: { command: MERGE_FW } }),
    gate({ start: project, tool: "Bash", input: { command: "gh release create v9 -R github.com/acme/xenomoon" } }), // prettier-ignore
    gate({ start: project, tool: "Bash", input: { command: `cd ${FRAMEWORK} || exit 1; git commit -am x` } }), // prettier-ignore
  ]);
  for (const g of got) assert.deepEqual(g, DENIED);
  assert.match(FRAMEWORK_CODE_DENY, /file an issue/);
});

test("a project session still reads the framework; no project session is not judged", async () => {
  const got = await Promise.all([
    gate({ start: project, tool: "Read", input: { file_path: spine } }),
    gate({ start: project, tool: "Bash", input: { command: `cat ${spine}` } }),
    gate({ tool: "Edit", input: { file_path: installFile } }),
  ]);
  for (const g of got) assert.deepEqual(g, SILENT);
});

test("the registered framework project changes its own copy and repo, never the running install", async () => {
  const own = path.join(fwProject, "ui", "orchestrator-spine.md");
  const at = { start: fwProject, cwd: fwProject };
  const [edit, write, merge, install] = await Promise.all([
    gate({ ...at, tool: "Write", input: { file_path: own } }),
    gate({ ...at, tool: "Bash", input: { command: "echo x > ui/a.md" } }),
    gate({ ...at, tool: "Bash", input: { command: MERGE_FW } }),
    gate({ ...at, tool: "Edit", input: { file_path: installFile } }),
  ]);
  assert.deepEqual([edit, write], [SILENT, SILENT]);
  assert.notEqual(merge.reason, FRAMEWORK_CODE_DENY, "its registration gives it the repo");
  assert.deepEqual(install, DENIED);
});

/** A copy of the hook whose framework root holds `check` as ui/lib/framework-code.js (none: absent).
 * @param {string} name @param {string} [check] */
function hookCopy(name, check) {
  const root = path.join(tmp, name);
  mkdirSync(path.join(root, "plugin", "hooks"), { recursive: true });
  copyFileSync(GATE, path.join(root, "plugin", "hooks", "consequential-gate.mjs"));
  if (check) {
    mkdirSync(path.join(root, "ui", "lib"), { recursive: true });
    writeFileSync(path.join(root, "ui", "lib", "framework-code.js"), check);
  }
  return path.join(root, "plugin", "hooks", "consequential-gate.mjs");
}

test("a check that is missing, answers nonsense or throws refuses a project session (fail closed)", async () => {
  const copies = [
    hookCopy("missing"),
    hookCopy("nonsense", "export const hookRefusal = () => 42;\n"),
    hookCopy("throws", "export const hookRefusal = () => { throw new Error('x'); };\n"),
  ];
  const calls = copies.flatMap((g) => [
    gate({ gate: g, start: project, tool: "Edit", input: { file_path: path.join(project, "a.js") } }), // prettier-ignore
    gate({ gate: g, start: project, tool: "Bash", input: { command: "echo hi" } }),
  ]);
  const [readCall, noProject] = await Promise.all([
    gate({ gate: copies[0], start: project, tool: "Read", input: { file_path: spine } }),
    gate({ gate: copies[0], tool: "Edit", input: { file_path: spine } }),
  ]);
  for (const g of await Promise.all(calls)) {
    assert.equal(g.decision, "deny");
    assert.match(g.reason, /could not be loaded or could not decide[\s\S]*file an issue/);
  }
  assert.deepEqual([readCall, noProject], [SILENT, SILENT]);
});

test("with a broken check, a terminal session below a project or a linked worktree is refused", async () => {
  const nested = path.join(project, "src", "deep");
  mkdirSync(nested, { recursive: true });
  const worktree = path.join(tmp, "alpha-app-12");
  mkdirSync(worktree);
  writeFileSync(path.join(worktree, ".git"), "gitdir: /elsewhere/.git/worktrees/alpha-app-12\n");
  const belowWorktree = path.join(worktree, "src", "deep");
  mkdirSync(belowWorktree, { recursive: true });
  const plain = path.join(tmp, "plain");
  mkdirSync(plain);
  const broken = hookCopy("missing-4");
  const edit = { tool: "Edit", input: { file_path: path.join(plain, "a.js") } };
  const got = await Promise.all([
    gate({ gate: broken, claude: nested, ...edit }),
    gate({ gate: broken, claude: worktree, ...edit }),
    gate({ gate: broken, claude: belowWorktree, ...edit }),
    gate({ gate: broken, claude: plain, ...edit }),
  ]);
  for (const g of got.slice(0, 3)) {
    assert.equal(g.decision, "deny");
    assert.match(g.reason, /could not be loaded or could not decide/);
  }
  assert.deepEqual(got[3], SILENT, "no project above, no worktree: silent");
});
