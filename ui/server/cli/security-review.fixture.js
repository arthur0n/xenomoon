// What the security review's tests share (#255, #276): throwaway git repos from mkdtemp, a fake
// Claude runner (no test starts `claude` or reaches the network), made-up run records.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { testTempDir } from "../../lib/test-temp-dir.js";
import { gitIn, reviewStop } from "./security-review.js";
import { repoFreeEnv } from "./security-review.parts.js";

// No user or system git config reaches the throwaway repos (signing, hooks, templates).
process.env.GIT_CONFIG_GLOBAL = os.devNull;
process.env.GIT_CONFIG_NOSYSTEM = "1";

export const BRANCH = "fix/1-alpha";

/** @param {string} dir @param {string[]} args */
export const sh = (dir, ...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8", env: repoFreeEnv(process.env) }).trim(); // prettier-ignore

/** A work repo with a local bare `origin` holding main (one code file), and the branch BRANCH
 * checked out. @returns {{ dir: string, root: string }} */
export function repo() {
  const root = testTempDir("secrev-test-");
  const dir = path.join(root, "work");
  const bare = path.join(root, "origin.git");
  sh(root, "init", "--quiet", "--bare", "-b", "main", bare);
  sh(root, "init", "--quiet", "-b", "main", dir);
  sh(dir, "config", "user.name", "alpha");
  sh(dir, "config", "user.email", "alpha@example.invalid");
  write(dir, "app.js", "export const a = 1;\n");
  commit(dir, "base");
  sh(dir, "remote", "add", "origin", bare);
  sh(bare, "fetch", "--quiet", dir, "main:main");
  sh(dir, "fetch", "--quiet", "origin");
  sh(dir, "checkout", "--quiet", "-b", BRANCH);
  return { dir, root };
}
/** @param {string} dir @param {string} name @param {string} text */
export function write(dir, name, text) {
  mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
  writeFileSync(path.join(dir, name), text);
}
/** @param {string} dir @param {string} msg */
export function commit(dir, msg) {
  sh(dir, "add", "-A");
  sh(dir, "commit", "--quiet", "-m", msg);
  return sh(dir, "rev-parse", "HEAD");
}

/** A run record: an init line and the last result line. @param {unknown[]} findings
 * @param {Record<string, unknown>} [over] the result line's fields */
export const stream = (findings, over = {}) =>
  [
    { type: "system", subtype: "init", claude_code_version: "9.9.9" },
    { type: "result", is_error: false, structured_output: { findings }, usage: { output_tokens: 5 }, total_cost_usd: 0.1, duration_ms: 1000, ...over }, // prettier-ignore
  ].map((l) => JSON.stringify(l)).join("\n"); // prettier-ignore

/** A made-up finding. @param {"high" | "medium" | "low"} severity */
export const made = (severity) => ({ severity, confidence: 9, file: "app.js", line: 1, title: "made-up", why: "made-up", fix: "made-up" }); // prettier-ignore

/** @typedef {import("./security-review.spawn.js").ClaudeOut} ClaudeOut */
/** @typedef {import("./weekly-health.js").ClaudeCall} ClaudeCall */
/** The command's deps with a fake Claude answering `out` (or what `out(call)` gives).
 * @param {string} dir @param {ClaudeOut | ((c: ClaudeCall) => ClaudeOut)} out */
export function deps(dir, out) {
  /** @type {ClaudeCall[]} */ const calls = [];
  return {
    calls,
    d: {
      git: gitIn(dir),
      runClaude: async (/** @type {ClaudeCall} */ c) => (calls.push(c), typeof out === "function" ? out(c) : out), // prettier-ignore
      // The real PATH (git), an empty made-up HOME: never the owner's home or global git config.
      env: { PATH: process.env.PATH, HOME: testTempDir("secrev-home-"), USER: "u", ANTHROPIC_API_KEY: "x", OTHER: "y" }, // prettier-ignore
      now: () => new Date("2026-12-25T00:00:00Z"),
      target: () => "main",
    },
  };
}
export const RANGE = { old: `refs/remotes/origin/${BRANCH}`, remote: "origin", branch: BRANCH };
/** @param {string} dir */
export const stopOf = (dir) => reviewStop(gitIn(dir), RANGE, `refs/heads/${BRANCH}`);

/** The part a call reviews: the text between the marks of its prompt. @param {ClaudeCall} c */
export const partIn = (c) => /----- BEGIN part \d+ of \d+ -----\n([^]*)----- END part/.exec(c.args[c.args.indexOf("--append-system-prompt") + 1] ?? "")?.[1] ?? ""; // prettier-ignore

/** A run record that read the part of `c` from a saved file, lines 1..`to` (all when absent).
 * @param {ClaudeCall} c @param {number} [to] */
export function readSaved(c, to) {
  const lines = partIn(c).split("\n").slice(0, -1);
  const shown = lines.slice(0, to ?? lines.length).map((l, i) => `${String(i + 1).padStart(6)}\t${l}`).join("\n"); // prettier-ignore
  const saved = path.join(os.tmpdir(), "made-up-saved", "part.txt");
  const read = [
    { type: "assistant", message: { content: [{ type: "tool_use", id: "r1", name: "Read", input: { file_path: saved } }] } }, // prettier-ignore
    { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "r1", content: shown }] } }, // prettier-ignore
  ];
  return { code: 0, stdout: [...read.map((l) => JSON.stringify(l)), stream([])].join("\n") };
}

/** A big change on BRANCH: `n` padding lines in app.js (900 lines is about two parts).
 * @param {string} dir @param {number} [n] */
export const bigChange = (dir, n = 900) => {
  write(dir, "app.js", `${"export const big = 'made-up padding line';\n".repeat(n)}`);
  return commit(dir, "big change");
};
