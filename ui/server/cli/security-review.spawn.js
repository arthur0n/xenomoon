// A separate copy of the Claude starter for the security review (#276): weekly-health.js keeps its
// own, because that script is copied alone into projects and must import only node built-ins.
// stdin is closed; its output and its error output are kept. At the time limit Claude is killed,
// and the answer comes at the latest GRACE_MS later even when a child of Claude still holds its
// output pipes (they are then closed).
import { Buffer } from "node:buffer";
import { spawn } from "node:child_process";

/** @typedef {import("./weekly-health.js").ClaudeCall} ClaudeCall */
/** What a run gave: its exit, output, error output, and why it was stopped.
 * @typedef {{ code: number | null, stdout: string, stderr?: string, error?: string }} ClaudeOut */
/** @typedef {(call: ClaudeCall) => Promise<ClaudeOut>} ClaudeRunner */

/** Milliseconds one Claude run may take by default. */
export const CLAUDE_MS = 40 * 60 * 1000;
/** The most characters of Claude's error output a run keeps (its last ones). */
export const STDERR_CAP = 64 * 1024;
/** Milliseconds the answer waits, after the kill at the time limit, for Claude's pipes to close. */
export const GRACE_MS = 5_000;

/** Start `claude` with stdin closed; killed after `ms` (default 40 minutes), answered at most
 * `graceMs` after that kill.
 * @param {ClaudeCall} call @param {number} [graceMs] @returns {Promise<ClaudeOut>} */
export function spawnClaude({ args, env, cwd, ms = CLAUDE_MS }, graceMs = GRACE_MS) {
  return new Promise((resolve) => {
    const child = spawn("claude", args, { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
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
      resolve(out);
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
      child.kill("SIGKILL");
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
