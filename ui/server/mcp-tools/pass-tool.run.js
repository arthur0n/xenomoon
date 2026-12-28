// The owner pass's checks on the command and its folder, and its one run (#173). Split out of
// pass-tool.js (line cap). The destructive check runs the SAME guard hooks a Bash call meets
// (plugin/hooks/block-destructive-*.sh), fed the PreToolUse payload they read on stdin: there is
// no second classifier. The folder check reuses the project's checkout test (`checkoutOf`).
import { spawn, spawnSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import path from "node:path";
import { checkoutOf } from "../../lib/framework-remote.js";
import { codeContext, commandRefusal } from "../../lib/framework-code.js";
import { realPathOr } from "../../lib/project-paths.js";
import { loadWorkspace } from "../../lib/workspace.js";
import { FRAMEWORK_DIR, FRAMEWORK_PLUGIN_DIR, PROJECT_DIR } from "../core/config.js";
import { buildSessionEnv } from "../core/session-env.js";

/** The guard hooks whose deny a pass never overrides, each with a command it certainly denies (its
 * probe: a hook that does not deny it cannot judge on this machine, e.g. without jq).
 * @typedef {{ path: string, probe: string }} Guard */
/** @type {readonly Guard[]} */
export const DESTRUCTIVE_HOOKS = [
  { file: "block-destructive-git.sh", probe: "git reset --hard HEAD" },
  { file: "block-destructive-shell.sh", probe: "rm -rf /" },
].map(({ file, probe }) => ({ path: path.join(FRAMEWORK_PLUGIN_DIR, "hooks", file), probe }));

/** The run's time limit and the characters kept from each end of its output. */
export const PASS_LIMIT_MS = 5 * 60_000;
export const PASS_KEEP = 4000;

/** What guard hook `hook` says of `command` run as a Bash call: "deny" with its reason, "error"
 * with a refusal when it cannot run or answers what is not JSON (the guard is not skipped), or
 * "allow". @param {string} hook @param {string} command
 * @returns {{ kind: "deny" | "error", text: string } | { kind: "allow" }} */
function hookAnswer(hook, command) {
  const payload = JSON.stringify({ tool_name: "Bash", tool_input: { command } });
  const r = spawnSync("bash", [hook], { input: payload, encoding: "utf8", timeout: 10_000 });
  if (r.status !== 0) return { kind: "error", text: `the guard ${path.basename(hook)} could not run` }; // prettier-ignore
  const out = (r.stdout ?? "").trim();
  if (!out) return { kind: "allow" };
  /** @type {{ permissionDecision?: string, permissionDecisionReason?: string } | undefined} */
  let decision;
  try {
    const parsed = /** @type {unknown} */ (JSON.parse(out));
    decision = /** @type {{ hookSpecificOutput?: typeof decision }} */ (parsed).hookSpecificOutput;
  } catch {
    return { kind: "error", text: `the guard ${path.basename(hook)} answered what is not JSON` };
  }
  return decision?.permissionDecision === "deny"
    ? { kind: "deny", text: decision.permissionDecisionReason ?? path.basename(hook) }
    : { kind: "allow" };
}

/** The deny reason of the first guard hook that refuses `command` run as a Bash call, else null.
 * @param {string} command @param {readonly Guard[]} [hooks] @returns {string | null} */
export function destructiveDeny(command, hooks = DESTRUCTIVE_HOOKS) {
  for (const hook of hooks) {
    const answer = hookAnswer(hook.path, command);
    if (answer.kind !== "allow") return answer.text;
  }
  return null;
}

/** The hooks that denied their probe, once per server process. Only an explicit deny is kept: a
 * probe that errored or was let by is asked again on the next pass. @type {Set<string>} */
const judges = new Set();

/** The refusal when a guard hook cannot judge on this machine (it lets its own probe by, e.g. a
 * missing jq makes it answer nothing), else null. @param {readonly Guard[]} [hooks]
 * @returns {string | null} */
export function guardsBroken(hooks = DESTRUCTIVE_HOOKS) {
  for (const hook of hooks) {
    const key = `${hook.path}\0${hook.probe}`;
    if (!judges.has(key) && hookAnswer(hook.path, hook.probe).kind === "deny") judges.add(key);
    if (!judges.has(key))
      return `the destructive-command check cannot run on this machine: ${path.basename(hook.path)}. Nothing was run.`; // prettier-ignore
  }
  return null;
}

/** @param {string} p */
const real = (p) => realPathOr(p, (x) => path.resolve(x));

/** Is `dir` (an existing folder) inside the bound project: the project folder or below it (its code
 * folders), or a checkout of the project or of one of its workspace repos (an issue worktree)?
 * @param {string} dir @param {string} projectDir @returns {boolean} */
export function isProjectFolder(dir, projectDir) {
  const target = real(dir);
  const root = real(projectDir);
  if (target === root || target.startsWith(root + path.sep)) return true;
  let repos = [projectDir];
  try {
    const ws = loadWorkspace(projectDir);
    if (ws) repos = [projectDir, ...ws.repos.map((r) => r.dir)];
  } catch {
    /* an unreadable workspace manifest adds no repos */
  }
  return repos.some((r) => checkoutOf(r)(target));
}

/** The refusal for `cwd`, or null when it is an existing folder of the project.
 * @param {string} cwd @param {string} projectDir @returns {string | null} */
export function cwdRefusal(cwd, projectDir) {
  if (!path.isAbsolute(cwd)) return `The folder "${cwd}" is not an absolute path. Nothing was run.`;
  if (!existsSync(cwd) || !statSync(cwd).isDirectory())
    return `The folder ${cwd} does not exist. Nothing was run.`;
  if (!isProjectFolder(cwd, projectDir))
    return `The folder ${cwd} is not a folder of this project (${projectDir}, its code folders, its issue worktrees). Nothing was run.`; // prettier-ignore
  return null;
}

/** The refusal when `command`, run in `cwd`, changes framework code (#299): the same check and
 * text as the consequential-gate hook (ui/lib/framework-code.js), asked before any card, so no
 * yes overrides it. Else null. @param {string} command @param {string} cwd
 * @param {string} projectDir @param {string} [frameworkDir] the running install
 * @param {{ readRepo?: (dir: string) => string | null }} [deps] @returns {string | null} */
export function frameworkCodeRefusal(
  command,
  cwd,
  projectDir,
  frameworkDir = FRAMEWORK_DIR,
  deps = {},
) {
  const deny = commandRefusal(codeContext(projectDir, frameworkDir), command, cwd, deps);
  return deny ? `A pass never runs a change to framework code. Nothing was run.\n\n${deny}` : null;
}

/** The real path of folder `cwd` now, or "" when it cannot be resolved. @param {string} cwd */
export const realFolder = (cwd) => realPathOr(cwd, () => "");

/** A streamed output kept bounded: the first `keep` characters, the last `keep`, and a count of
 * what fell between. @param {number} [keep] */
export function boundedOutput(keep = PASS_KEEP) {
  let head = "";
  let tail = "";
  let cut = 0;
  return {
    add: (/** @type {string} */ text) => {
      const room = keep - head.length;
      head += text.slice(0, Math.max(room, 0));
      tail += room > 0 ? text.slice(room) : text;
      if (tail.length > keep) {
        cut += tail.length - keep;
        tail = tail.slice(-keep);
      }
    },
    text: () => (cut ? `${head}\n[… ${cut} characters cut …]\n${tail}` : head + tail),
  };
}

/** The environment of the run: the env a Bash call of the session gets (its GitHub identity and
 * project folder included), with every prompt and pager off.
 * @param {Record<string, string | undefined>} [base] @param {string} [projectDir]
 * @returns {Record<string, string | undefined>} */
export function passEnv(base = process.env, projectDir = PROJECT_DIR) {
  return {
    ...buildSessionEnv(base, projectDir),
    GIT_TERMINAL_PROMPT: "0",
    GH_PROMPT_DISABLED: "1",
    PAGER: "cat",
  };
}

/** @typedef {{ code: number | null, output: string, ms: number, timedOut: boolean }} RunResult */

/** Kill what is left of process group `pid`; a group already gone is not an error.
 * @param {number | undefined} pid */
function killGroup(pid) {
  try {
    if (pid) process.kill(-pid, "SIGKILL");
  } catch {
    /* already gone */
  }
}

/** Run `command` once with `/bin/sh -c`, in `cwd`, stdin closed, stdout and stderr together (kept
 * bounded, `boundedOutput`). At `limitMs`, and when the shell exits, the whole process group is
 * killed: no background child of the command lives on. @param {string} command @param {string} cwd
 * @param {{ limitMs?: number, env?: Record<string, string | undefined>, now?: () => number }} [opts]
 * @returns {Promise<RunResult>} */
export function runOnce(
  command,
  cwd,
  { limitMs = PASS_LIMIT_MS, env = passEnv(), now = Date.now } = {},
) {
  const start = now();
  return new Promise((resolve) => {
    const child = spawn("/bin/sh", ["-c", command], {
      cwd,
      env,
      stdio: ["ignore", "pipe", "pipe"],
      detached: true,
    });
    const output = boundedOutput();
    let timedOut = false;
    for (const stream of [child.stdout, child.stderr]) {
      stream.setEncoding("utf8");
      stream.on("data", output.add);
    }
    const timer = setTimeout(() => {
      timedOut = true;
      killGroup(child.pid);
    }, limitMs);
    // The shell's exit kills its group at once, and once only: a background child holding the
    // output open would otherwise keep "close" from coming until the time limit. After the exit
    // the group id is never signalled again (the timer is cleared): the system may reuse it.
    child.on("exit", () => {
      clearTimeout(timer);
      killGroup(child.pid);
    });
    const done = (/** @type {number | null} */ code) => {
      clearTimeout(timer);
      resolve({ code: timedOut ? null : code, output: output.text(), ms: now() - start, timedOut });
    };
    child.on("error", (e) => {
      output.add(String(e.message));
      done(null);
    });
    child.on("close", done);
  });
}
