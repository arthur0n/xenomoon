// Stop the Codex brokers a project folder left behind.
//
// The vendored Codex plugin (vendor/codex-plugin-cc, third-party, never edited) spawns a
// DETACHED broker per session: `node …/scripts/app-server-broker.mjs serve --endpoint E --cwd C
// --pid-file P`. Only the plugin's SessionEnd hook tears it down, so a server that is killed
// leaves the broker and its children (`codex app-server`, `codex-code-mode-host`, `node_repl`)
// running under pid 1. This module finds them by their `--cwd` and stops them, but ONLY when no
// live Claude process (hub session or terminal) has its working folder in that project: a live
// session may still be using its broker. The caller decides WHEN (server stop and start, never
// one session's close); this decides WHAT and does it.
//
// Every side effect is injected: listing processes, looking up working folders, signalling,
// the clock and sleeping. The defaults shell `ps` and `lsof` through execFile (no shell).
import { execFile } from "node:child_process";
import { realpathSync } from "node:fs";
import path from "node:path";
import { parseCwdLines } from "../../cli/orphan-servers.js";

/** @typedef {{ pid: number, ppid: number, args: string }} Proc */
/** @typedef {{ pid: number, cwd: string }} ProcCwd */
/**
 * @typedef {object} SweepDeps
 * @property {() => Promise<Proc[]>} [listProcesses]
 * @property {(pids: number[]) => Promise<ProcCwd[]>} [cwdsOf]
 * @property {(pid: number, signal: NodeJS.Signals) => void} [kill]
 * @property {(ms: number) => Promise<void>} [sleep]
 * @property {() => number} [now]
 * @property {(p: string) => string} [realpath]
 * @property {number} [graceMs] how long SIGTERM gets before SIGKILL (default 5000)
 * @property {number} [pollMs] how often the table is re-read while waiting (default 250)
 */
/**
 * @typedef {object} SweepResult
 * @property {"none" | "kept" | "stopped"} outcome
 * @property {string} reason
 * @property {number[]} brokers broker pids found for the folder
 * @property {ProcCwd[]} live live Claude processes working in the folder
 * @property {number[]} terminated pids sent SIGTERM
 * @property {number[]} killed pids sent SIGKILL after the grace period
 */

const BROKER_RE = /\/app-server-broker\.mjs serve(?:\s|$)/;

/** Parse `ps -axww -o pid=,ppid=,command=` output. @param {string} out @returns {Proc[]} */
export function parseProcessTable(out) {
  /** @type {Proc[]} */
  const rows = [];
  for (const line of out.split("\n")) {
    const m = /^\s*(\d+)\s+(\d+)\s+(.*\S)\s*$/.exec(line);
    if (m?.[1] && m[2] && m[3]) rows.push({ pid: Number(m[1]), ppid: Number(m[2]), args: m[3] });
  }
  return rows;
}

/** The `--cwd` of a broker command line, or null when it is not a broker.
 * The value runs to the next ` --` flag, so a folder with spaces survives.
 * @param {string} args @returns {string | null} */
export function brokerCwd(args) {
  if (!BROKER_RE.test(args)) return null;
  const m = /\s--cwd\s+(.+?)(?=\s--\S|$)/.exec(args);
  return m?.[1] ?? null;
}

/** Whether a command line runs a `claude` executable. `ps` joins argv with spaces, so a path
 * with a space is read as the prefix up to the first " --" (or the whole line); the first token
 * is accepted too, for `claude -p …` style lines.
 * @param {string} args */
export function isClaudeProcess(args) {
  const flag = args.indexOf(" --");
  const exe = flag === -1 ? args : args.slice(0, flag);
  const argv0 = args.split(/\s+/)[0] ?? "";
  return path.basename(exe) === "claude" || path.basename(argv0) === "claude";
}

/** @param {(p: string) => string} realpath @param {string} p */
function real(realpath, p) {
  try {
    return realpath(p);
  } catch {
    return path.resolve(p);
  }
}

/** @param {string} dir @param {string} candidate */
function inside(dir, candidate) {
  return candidate === dir || candidate.startsWith(dir.endsWith(path.sep) ? dir : dir + path.sep);
}

/** The broker pids and every descendant, children before parents.
 * @param {Proc[]} table @param {number[]} brokers @returns {number[]} */
export function stopOrder(table, brokers) {
  /** @type {Map<number, number[]>} */
  const children = new Map();
  for (const p of table) children.set(p.ppid, [...(children.get(p.ppid) ?? []), p.pid]);
  /** @type {number[]} */
  const order = [];
  const seen = new Set();
  /** @param {number} pid */
  const visit = (pid) => {
    if (seen.has(pid)) return;
    seen.add(pid);
    for (const child of children.get(pid) ?? []) visit(child);
    order.push(pid);
  };
  for (const b of brokers) visit(b);
  return order;
}

/** @param {(pid: number, signal: NodeJS.Signals) => void} kill @param {number[]} pids
 * @param {NodeJS.Signals} signal @returns {number[]} the pids the signal reached */
function signalAll(kill, pids, signal) {
  return pids.filter((pid) => {
    try {
      kill(pid, signal);
      return true;
    } catch {
      return false; // already gone (ESRCH) or not ours to signal
    }
  });
}

/** Targets still present with the SAME command line: a reused pid is a different process.
 * @param {Proc[]} table @param {Map<number, string>} targets @returns {number[]} */
function stillAlive(table, targets) {
  return table.filter((p) => targets.get(p.pid) === p.args).map((p) => p.pid);
}

/** SIGTERM the targets, wait up to graceMs, SIGKILL what is left after re-reading the table.
 * @param {Required<SweepDeps>} d @param {Proc[]} table @param {number[]} order */
async function stopAll(d, table, order) {
  const targets = new Map(order.map((pid) => [pid, table.find((p) => p.pid === pid)?.args ?? ""]));
  const terminated = signalAll(d.kill, order, "SIGTERM");
  const deadline = d.now() + d.graceMs;
  let alive = stillAlive(await d.listProcesses(), targets);
  while (alive.length > 0 && d.now() < deadline) {
    await d.sleep(Math.min(d.pollMs, Math.max(0, deadline - d.now())));
    alive = stillAlive(await d.listProcesses(), targets);
  }
  const left = new Set(alive);
  const killed =
    left.size > 0
      ? signalAll(
          d.kill,
          order.filter((pid) => left.has(pid)),
          "SIGKILL",
        )
      : [];
  return { terminated, killed };
}

/** Run a command with execFile, no shell; resolve stdout even on a non-zero exit (lsof exits 1
 * when one of several pids is gone but still prints the others).
 * @param {string} file @param {string[]} args @returns {Promise<string>} */
function run(file, args) {
  return new Promise((resolve, reject) => {
    execFile(
      file,
      args,
      { encoding: "utf8", timeout: 5000, maxBuffer: 16 << 20 },
      (err, stdout) => {
        if (err && !stdout) reject(err);
        else resolve(stdout);
      },
    );
  });
}

/** @type {Required<SweepDeps>} */
const DEFAULTS = {
  listProcesses: async () =>
    parseProcessTable(await run("ps", ["-axww", "-o", "pid=,ppid=,command="])),
  cwdsOf: async (pids) =>
    pids.length === 0
      ? []
      : parseCwdLines(await run("lsof", ["-a", "-p", pids.join(","), "-d", "cwd", "-Fpn"])),
  kill: (pid, signal) => {
    process.kill(pid, signal);
  },
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now: () => Date.now(),
  realpath: (p) => realpathSync(p),
  graceMs: 5000,
  pollMs: 250,
};

/** The live Claude processes working in `dir`, or why that cannot be told. A Claude process
 * whose working folder lsof does not return counts as unknown unless a re-read of the table
 * shows it gone: a live session must never lose its broker, so unknown keeps.
 * @param {Required<SweepDeps>} d @param {string} dir @param {Proc[]} table
 * @returns {Promise<{ live: ProcCwd[], unknown?: string }>} */
async function claudeSessions(d, dir, table) {
  const claudes = table.filter((p) => isClaudeProcess(p.args));
  /** @type {ProcCwd[]} */
  let cwds;
  try {
    cwds = await d.cwdsOf(claudes.map((p) => p.pid));
  } catch (err) {
    return { live: [], unknown: `working folders unknown: ${String(err)}` };
  }
  const known = new Set(cwds.map((c) => c.pid));
  const missing = new Map(claudes.filter((p) => !known.has(p.pid)).map((p) => [p.pid, p.args]));
  if (missing.size > 0) {
    let still;
    try {
      still = stillAlive(await d.listProcesses(), missing);
    } catch (err) {
      return { live: [], unknown: `working folders unknown: ${String(err)}` };
    }
    if (still.length > 0)
      return { live: [], unknown: `working folder unknown for Claude pid ${still.join(", ")}` };
  }
  const pids = new Set(claudes.map((p) => p.pid));
  return { live: cwds.filter((c) => pids.has(c.pid) && inside(dir, real(d.realpath, c.cwd))) };
}

/** @param {Partial<SweepResult> & Pick<SweepResult, "outcome" | "reason">} r @returns {SweepResult} */
function result(r) {
  return { brokers: [], live: [], terminated: [], killed: [], ...r };
}

/** Stop the Codex brokers of a project folder unless a live Claude process works in it.
 * @param {string} projectDir @param {SweepDeps} [deps] @returns {Promise<SweepResult>} */
export async function sweepProjectBrokers(projectDir, deps = {}) {
  const d = { ...DEFAULTS, ...deps };
  const dir = real(d.realpath, projectDir);
  /** @type {Proc[]} */
  let table;
  try {
    table = await d.listProcesses();
  } catch (err) {
    return result({ outcome: "none", reason: `process list unavailable: ${String(err)}` });
  }
  const brokers = table
    .filter((p) => {
      const cwd = brokerCwd(p.args);
      return cwd !== null && inside(dir, real(d.realpath, cwd));
    })
    .map((p) => p.pid);
  if (brokers.length === 0)
    return result({ outcome: "none", reason: "no Codex broker for this folder" });
  const sessions = await claudeSessions(d, dir, table);
  if (sessions.unknown) return result({ outcome: "kept", reason: sessions.unknown, brokers });
  const { live } = sessions;
  if (live.length > 0) {
    const pids = live.map((c) => c.pid).join(", ");
    return result({
      outcome: "kept",
      reason: `live Claude process works in this folder (pid ${pids})`,
      brokers,
      live,
    });
  }
  const { terminated, killed } = await stopAll(d, table, stopOrder(table, brokers));
  return result({
    outcome: "stopped",
    reason: `stopped ${brokers.length} broker(s)`,
    brokers,
    terminated,
    killed,
  });
}
