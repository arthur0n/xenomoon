// One run of the vendored Codex companion (moved out of codex-tool.js, #165): the spawn, the feed
// relay and heartbeat, the wall-clock cap, and an optional AbortSignal that kills the run. Shared
// by the codex tool and the review-comments verdicts (pr-comments.verdicts.js).
import { spawn as nodeSpawn } from "node:child_process";
import { CODEX_COMPANION } from "../core/config.js";

/** @typedef {(obj: import("../../lib/types.js").OutMsg) => void} Send */

// Silver steel — the same pill color the roster used for Codex, kept so the feed reads the same.
const CODEX_COLOR = "#b9c2cc";
const HEARTBEAT_MS = 20_000;

/** Push a reviewer's activity line to the feed. `extAgent` is the generic external-worker row, so
 * this needs no client-side registry. `who` "claude" (#272, reviewerFor): the row is the Claude
 * reviewer's ("Claude: Reviewer"), not Codex's. @param {Send} send
 * @param {"start" | "progress" | "done"} phase @param {string} text @param {string} [runId]
 * @param {"codex" | "claude"} [who] */
export function relay(send, phase, text, runId, who = "codex") {
  send({
    type: "extAgent",
    agentId: who === "claude" ? "claude-reviewer" : "codex",
    // The activity row prints the agent's display name ("Codex: Reviewer", client DISPLAY map)
    // and then THIS as the verb pill — the role, mirroring Hermes' persona pills ("Researcher"),
    // not the vendor name again ("Codex CODEX" was the live rendering of that mistake).
    label: "Reviewer",
    color: CODEX_COLOR,
    phase,
    runId,
    text,
  });
}

/** The companion's templateless `task` verb argv: read-only (never `--write`), blocking (never
 * `--background`), `--cwd` always, the prompt as the trailing positional.
 * @param {string} tree @param {string} effort @param {string} prompt @returns {string[]} */
export function taskArgs(tree, effort, prompt) {
  return ["task", "--cwd", tree, "--effort", effort, "--json", prompt];
}

/** Run the companion to completion, capturing stdout/stderr. Rejects only on spawn failure or the
 * wall-clock cap — a non-zero exit is a RESULT (the review ran and disliked something, or the CLI
 * reported an auth problem), so it comes back as data. `signal` aborted: the companion is killed
 * and the run comes back as a failed run (non-zero code), like any other non-zero exit.
 * `spawn` is injected by tests only.
 * @param {string[]} args @param {Send} send @param {string} runId
 * @param {{ cwd: string, capMs: number, verb: string, signal?: AbortSignal, spawn?: typeof nodeSpawn }} opts
 * @returns {Promise<{ code: number, stdout: string, stderr: string }>} */
export function runCompanion(args, send, runId, opts) {
  return new Promise((resolve, reject) => {
    const child = (opts.spawn ?? nodeSpawn)(process.execPath, [CODEX_COMPANION, ...args], {
      cwd: opts.cwd,
      env: process.env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout?.on("data", (b) => {
      stdout += b;
    });
    child.stderr?.on("data", (b) => {
      stderr += b;
    });
    // `--json` silences the companion's own progress stream, so the feed gets a heartbeat instead
    // of parsed phases. Coarse on purpose: the alternative is reading the companion's job files,
    // which couples us to a vendored layout we do not control.
    const started = Date.now();
    const beat = setInterval(() => {
      relay(send, "progress", `${opts.verb}… ${Math.round((Date.now() - started) / 1000)}s`, runId);
    }, HEARTBEAT_MS);
    const cap = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`Codex run exceeded ${opts.capMs / 60_000} minutes and was killed.`));
    }, opts.capMs);
    const abort = () => {
      stderr += "\nthe run was aborted.";
      child.kill("SIGKILL");
    };
    const stop = () => {
      clearInterval(beat);
      clearTimeout(cap);
      opts.signal?.removeEventListener("abort", abort);
    };
    if (opts.signal?.aborted) abort();
    else opts.signal?.addEventListener("abort", abort, { once: true });
    child.on("error", (err) => {
      stop();
      reject(err);
    });
    child.on("close", (code) => {
      stop();
      resolve({ code: code ?? 1, stdout, stderr });
    });
  });
}
