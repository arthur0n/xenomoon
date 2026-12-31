// A separate copy of the Claude starter for the security review (#276): weekly-health.js keeps its
// own, because that script is copied alone into projects and must import only node built-ins.
// stdin is closed; its output and its error output are kept. At the time limit Claude is killed,
// and the answer comes at the latest GRACE_MS later even when a child of Claude still holds its
// output pipes (they are then closed).
import { Buffer } from "node:buffer";
import { spawn } from "node:child_process";
import { killOnStop, killTree } from "../core/kill-tree.js";

/** One run's call; `signal`: the review's stop (#345). @typedef {import("./weekly-health.js").ClaudeCall & { signal?: AbortSignal }} ClaudeCall */
/** What a run gave: its exit, output, error output, and why it was stopped; `stopped`: the stop
 * signal ended it (never run again).
 * @typedef {{ code: number | null, stdout: string, stderr?: string, error?: string, stopped?: boolean }} ClaudeOut */
/** @typedef {(call: ClaudeCall) => Promise<ClaudeOut>} ClaudeRunner */

/** Milliseconds one Claude run may take by default. */
export const CLAUDE_MS = 40 * 60 * 1000;
/** The most characters of Claude's error output a run keeps (its last ones). */
export const STDERR_CAP = 64 * 1024;
/** Milliseconds the answer waits, after the kill at the time limit, for Claude's pipes to close. */
export const GRACE_MS = 5_000;

/** Start `claude` with stdin closed; its whole process tree is ended (kill-tree.js, #345) after
 * `ms` (default 40 minutes) and on a stop (`signal`); answered at most `graceMs` after the time
 * limit's kill, and on a stop once the tree is gone. `bin`: the program (tests only).
 * @param {ClaudeCall} call @param {number} [graceMs] @param {string} [bin] @returns {Promise<ClaudeOut>} */
export function spawnClaude(
  { args, env, cwd, ms = CLAUDE_MS, signal },
  graceMs = GRACE_MS,
  bin = "claude",
) {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve({ code: null, stdout: "", stderr: "", error: "stopped", stopped: true });
      return;
    }
    const child = spawn(bin, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
    const hook = killOnStop(child, signal);
    /** @type {Buffer[]} */
    const chunks = [];
    /** @type {Buffer[]} */
    const errs = [];
    let killed = false;
    let settled = false;
    /** @type {NodeJS.Timeout | undefined} */
    let grace;
    /** @param {ClaudeOut} out */
    const settle = (out) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(grace);
      hook.off();
      if (!hook.stopped()) {
        resolve(out);
        return;
      }
      void hook.gone().then(() => {
        resolve({ ...out, error: "stopped", stopped: true });
      });
    };
    /** @param {number | null} code */
    const answer = (code) => {
      const stdout = Buffer.concat(chunks).toString("utf8");
      const stderr = Buffer.concat(errs).toString("utf8").slice(-STDERR_CAP);
      const error = `stopped after ${ms / 60_000} minutes`;
      settle(killed ? { code, stdout, stderr, error } : { code, stdout, stderr });
    };
    const timer = setTimeout(() => {
      killed = true;
      if (child.pid) void killTree(child.pid, { graceMs: 0 });
      grace = setTimeout(() => {
        child.stdout.destroy();
        child.stderr.destroy();
        answer(child.exitCode);
      }, graceMs);
    }, ms);
    child.stdout.on("data", (/** @type {Buffer} */ c) => chunks.push(c));
    child.stderr.on("data", (/** @type {Buffer} */ c) => errs.push(c));
    child.on("error", (e) => {
      settle({ code: null, stdout: "", stderr: "", error: `claude could not start: ${e.message}` });
    });
    child.on("close", (code) => {
      answer(code);
    });
  });
}
