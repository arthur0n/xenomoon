// Stop the Codex brokers a project folder left behind.
//
// The vendored Codex plugin (vendor/codex-plugin-cc, third-party, never edited) spawns a
// DETACHED broker per session: `node …/scripts/app-server-broker.mjs serve --endpoint E --cwd C
// --pid-file P`, with the spawn's own `cwd` set to C as well (scripts/lib/broker-lifecycle.mjs
// spawnBrokerProcess). Only the plugin's SessionEnd hook tears it down, so a server that is killed
// leaves the broker and its children (`codex app-server`, `codex-code-mode-host`, `node_repl`)
// running under pid 1. This module finds them by their `--cwd`, confirms it against the broker's
// real working folder (lsof), and stops them, but ONLY when no live Claude process (hub session or
// terminal) has its working folder in that project: a live session may still be using its broker.
// The caller decides WHEN (server stop and start, never one session's close); this decides WHAT
// and does it.
//
// Identity: a pid alone is not a process. Every signal goes only to a pid whose start time and
// command line, read from a process table taken right before the signal, still match.
//
// Every side effect is injected: listing processes, looking up working folders, signalling,
// the clock and sleeping. The defaults shell `ps` and `lsof` through execFile (no shell).
import { execFile } from "node:child_process";
import { realpathSync } from "node:fs";
import path from "node:path";
import { parseCwdLines } from "../../cli/orphan-servers.js";
import { realAsFarAsExists } from "../../../lib/project-paths.js";

/** @typedef {{ pid: number, ppid: number, args: string, start?: string }} Proc */
/** @typedef {{ pid: number, cwd: string }} ProcCwd */
/**
 * @typedef {object} SweepDeps
 * @property {(timeoutMs: number) => Promise<Proc[]>} [listProcesses]
 * @property {(pids: number[], timeoutMs: number) => Promise<ProcCwd[]>} [cwdsOf]
 * @property {(pid: number, signal: NodeJS.Signals) => void} [kill]
 * @property {(ms: number) => Promise<void>} [sleep]
 * @property {() => number} [now]
 * @property {(p: string) => string} [realpath]
 * @property {number} [graceMs] how long SIGTERM gets before SIGKILL (default 5000)
 * @property {number} [pollMs] how often the table is re-read while waiting (default 250)
 * @property {number} [deadlineMs] the whole sweep's budget from the call: discovery command
 *   timeouts, the wait and SIGKILL all fit inside it (default: none)
 * @property {number} [killReserveMs] time kept before the deadline for the re-read that verifies
 *   the SIGKILL targets (default 200)
 * @property {boolean} [alsoGone] also consider the brokers whose `--cwd` no longer exists, wherever
 *   it was; each is kept while a live Claude process works in ITS folder (default false)
 */
/**
 * @typedef {object} SweepResult
 * @property {"none" | "kept" | "stopped"} outcome
 * @property {string} reason
 * @property {number[]} brokers broker pids whose `--cwd` and working folder are one folder, in it
 * @property {number[]} unconfirmed broker pids kept because the two folders differ or one is unknown
 * @property {ProcCwd[]} live live Claude processes working in the folder
 * @property {number[]} terminated pids sent SIGTERM
 * @property {number[]} killed pids sent SIGKILL after the grace period
 */

const BROKER_RE = /\/app-server-broker\.mjs serve(?:\s|$)/;
const COMMAND_TIMEOUT_MS = 5000;
// `ps -o lstart=` with LC_TIME=C, measured on macOS: "Sat Nov 14 19:29:29 2026" ("Dec  9" pads).
const PS_ROW_RE =
  /^\s*(\d+)\s+(\d+)\s+(?:([A-Z][a-z]{2}\s+[A-Z][a-z]{2}\s+\d{1,2}\s+\d{2}:\d{2}:\d{2}\s+\d{4})\s+)?(.*\S)\s*$/;

/** Parse `ps -axww -o pid=,ppid=,lstart=,command=` output (a row without a start time is
 * accepted with an empty one). @param {string} out @returns {Proc[]} */
export function parseProcessTable(out) {
  /** @type {Proc[]} */
  const rows = [];
  for (const line of out.split("\n")) {
    const m = PS_ROW_RE.exec(line);
    if (m?.[1] && m[2] && m[4])
      rows.push({ pid: Number(m[1]), ppid: Number(m[2]), start: m[3] ?? "", args: m[4] });
  }
  return rows;
}

/** The `--cwd` of a broker command line, or null when it is not a broker.
 * The value runs to the next ` --` flag, so a folder with spaces survives; a folder holding
 * " --x" is cut short, which is why the sweep confirms it with the working folder.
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

/** @param {string} dir @param {string} candidate */
function inside(dir, candidate) {
  return candidate === dir || candidate.startsWith(dir.endsWith(path.sep) ? dir : dir + path.sep);
}

/** What makes a pid the same process across two reads: pid (the map key) + `lstart` + the full
 * command line. `lstart` has 1 s resolution, so a pid recycled in the same second shares it; the
 * command line still differs, because every vendored broker carries `--endpoint` with a path made
 * from its own fresh `fs.mkdtempSync` folder (vendor/codex-plugin-cc/plugins/codex/scripts/lib/
 * broker-lifecycle.mjs:15-16 createBrokerSessionDir, :131-133 endpoint from that folder;
 * broker-endpoint.mjs:10-16 `unix:<dir>/broker.sock`, or a pipe named after the folder on win32).
 * @param {Proc} p */
function identity(p) {
  return `${p.start ?? ""}\u0000${p.args}`;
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

/** Targets still present as the SAME process: a reused pid is a different process.
 * @param {Proc[]} table @param {Map<number, string>} targets @returns {number[]} */
function stillAlive(table, targets) {
  return table.filter((p) => targets.get(p.pid) === identity(p)).map((p) => p.pid);
}

/** A command timeout that never runs past the deadline; 0 or less means the budget is spent
 * and no command may start (an expired budget never becomes a 1 ms command).
 * @param {Required<SweepDeps>} d @param {number} end */
function timeLeft(d, end) {
  return Math.min(COMMAND_TIMEOUT_MS, end - d.now());
}

const EXPIRED = "stop deadline reached";

/** @param {Required<SweepDeps>} d @param {number} end */
function expired(d, end) {
  return d.now() >= end;
}

/** Re-read the table and return the targets that are still the same processes, or why that
 * cannot be told (then nothing may be signalled). No read starts once the deadline is reached.
 * @param {Required<SweepDeps>} d @param {Map<number, string>} targets @param {number} end
 * @returns {Promise<number[] | { error: string }>} */
async function aliveTargets(d, targets, end) {
  const ms = timeLeft(d, end);
  if (ms <= 0) return { error: EXPIRED };
  try {
    return stillAlive(await d.listProcesses(ms), targets);
  } catch {
    return { error: "process list unavailable" };
  }
}

/** Re-read the table right before SIGTERM; signal only the brokers that are still the same
 * processes, and their descendants in that fresh table. Wait up to graceMs (cut to the
 * deadline), re-read, SIGKILL what is still the same process.
 * Accepted limits (owner, 2026-12-09, #146): a pid can still be reused in the instant between the
 * fresh read and kill(), since macOS has no pidfd; a SIGKILL whose check read ends just past the
 * deadline can land after it, still inside the shutdown step (shutdown.js:24 DEFAULT_STEP_TIMEOUT_MS 1500).
 * @param {Required<SweepDeps>} d @param {Proc[]} brokers @param {number} end */
async function stopAll(d, brokers, end) {
  const out = { terminated: /** @type {number[]} */ ([]), killed: /** @type {number[]} */ ([]) };
  if (d.now() >= end - d.killReserveMs) return { ...out, skipped: `${EXPIRED} before signalling` };
  /** @type {Proc[]} */
  let fresh;
  try {
    fresh = await d.listProcesses(timeLeft(d, end));
  } catch (err) {
    return { ...out, skipped: `process list unavailable before signalling: ${String(err)}` };
  }
  if (expired(d, end)) return { ...out, skipped: `${EXPIRED} before signalling` };
  const byPid = new Map(fresh.map((p) => [p.pid, p]));
  const roots = brokers.filter((b) => {
    const now = byPid.get(b.pid);
    return now !== undefined && identity(now) === identity(b);
  });
  if (roots.length === 0)
    return { ...out, skipped: "brokers exited or their pids were reused before signalling" };
  const order = stopOrder(
    fresh,
    roots.map((b) => b.pid),
  );
  const targets = new Map(
    order.map((pid) => [pid, identity(byPid.get(pid) ?? { pid, ppid: 0, args: "" })]),
  );
  out.terminated = signalAll(d.kill, order, "SIGTERM");
  const killAt = Math.min(d.now() + d.graceMs, end - d.killReserveMs);
  // The SIGKILL follows only a read that STARTED before the deadline (its timeout ends at the
  // deadline); a sleep that runs past it ends the sweep with no further read or signal.
  let alive = await aliveTargets(d, targets, end);
  while (Array.isArray(alive) && alive.length > 0 && d.now() < killAt) {
    await d.sleep(Math.min(d.pollMs, Math.max(0, killAt - d.now())));
    if (expired(d, end)) return { ...out, skipped: `${EXPIRED} before SIGKILL` };
    alive = await aliveTargets(d, targets, end);
  }
  if (!Array.isArray(alive)) return { ...out, skipped: `${alive.error} before SIGKILL` };
  const left = new Set(alive);
  out.killed = signalAll(
    d.kill,
    order.filter((pid) => left.has(pid)),
    "SIGKILL",
  );
  return { ...out, skipped: "" };
}

/** Run a command with execFile, no shell; resolve stdout even on a non-zero exit (lsof exits 1
 * when one of several pids is gone but still prints the others).
 * @param {string} file @param {string[]} args @param {number} timeout
 * @param {NodeJS.ProcessEnv} [env] @returns {Promise<string>} */
function run(file, args, timeout, env) {
  return new Promise((resolve, reject) => {
    execFile(
      file,
      args,
      { encoding: "utf8", timeout, maxBuffer: 16 << 20, ...(env ? { env } : {}) },
      (err, stdout) => {
        if (err && !stdout) reject(err);
        else resolve(stdout);
      },
    );
  });
}

/** The environment for `ps`: dates in the C locale (the format PS_ROW_RE reads), everything
 * else, command-line characters included, as the server has it. */
function psEnv() {
  /** @type {NodeJS.ProcessEnv} */
  const env = { ...process.env, LC_TIME: "C" };
  if (env.LC_ALL) {
    env.LC_CTYPE ??= env.LC_ALL;
    delete env.LC_ALL;
  }
  return env;
}

/** @type {Required<SweepDeps>} */
const DEFAULTS = {
  listProcesses: async (timeoutMs) =>
    parseProcessTable(
      await run("ps", ["-axww", "-o", "pid=,ppid=,lstart=,command="], timeoutMs, psEnv()),
    ),
  cwdsOf: async (pids, timeoutMs) =>
    pids.length === 0
      ? []
      : parseCwdLines(
          await run("lsof", ["-a", "-p", pids.join(","), "-d", "cwd", "-Fpn"], timeoutMs),
        ),
  kill: (pid, signal) => {
    process.kill(pid, signal);
  },
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now: () => Date.now(),
  realpath: (p) => realpathSync(p),
  graceMs: 5000,
  pollMs: 250,
  deadlineMs: Infinity,
  killReserveMs: 200,
  alsoGone: false,
};

/** The live Claude processes and their working folders, or why that cannot be told. A Claude process
 * whose working folder lsof did not return counts as unknown unless a re-read of the table
 * shows it gone: a live session must never lose its broker, so unknown keeps.
 * @param {Required<SweepDeps>} d @param {Proc[]} claudes
 * @param {ProcCwd[]} cwds @param {number} end
 * @returns {Promise<{ live: ProcCwd[], unknown?: string }>} */
async function claudeSessions(d, claudes, cwds, end) {
  const known = new Set(cwds.map((c) => c.pid));
  const missing = new Map(
    claudes.filter((p) => !known.has(p.pid)).map((p) => [p.pid, identity(p)]),
  );
  if (missing.size > 0) {
    const still = await aliveTargets(d, missing, end);
    if (!Array.isArray(still))
      return { live: [], unknown: `working folders unknown: ${still.error}` };
    if (expired(d, end)) return { live: [], unknown: EXPIRED };
    if (still.length > 0)
      return { live: [], unknown: `working folder unknown for Claude pid ${still.join(", ")}` };
  }
  const pids = new Set(claudes.map((p) => p.pid));
  return { live: cwds.filter((c) => pids.has(c.pid)) };
}

/** A folder as compared: its real path as far as it exists (a removed folder through its nearest
 * existing parent's real path, as lsof reports it), no trailing slash.
 * @param {(p: string) => string} realpath @param {string} p */
function canon(realpath, p) {
  const r = realAsFarAsExists(path.resolve(p), realpath);
  const trimmed = r.replace(/[\\/]+$/, "");
  return trimmed === "" ? r.slice(0, 1) : trimmed;
}

/** Whether realpath fails on `p` with the given codes; any other failure is "cannot be read".
 * @param {(p: string) => string} realpath @param {string} p @param {string[]} codes */
function failsWith(realpath, p, codes) {
  try {
    realpath(p);
    return false;
  } catch (e) {
    return codes.includes(/** @type {NodeJS.ErrnoException} */ (e).code ?? "");
  }
}

const GONE = ["ENOENT", "ENOTDIR"];

/** A folder that no longer exists (never one that only cannot be read).
 * @param {(p: string) => string} realpath @param {string} p */
function isGone(realpath, p) {
  return failsWith(realpath, path.resolve(p), GONE);
}

/** A folder realpath reads, or one that is gone: anything else cannot be compared.
 * @param {(p: string) => string} realpath @param {string} p */
function readable(realpath, p) {
  try {
    realpath(path.resolve(p));
    return true;
  } catch {
    return isGone(realpath, p);
  }
}

/** The live Claude processes working in `folder`.
 * @param {Required<SweepDeps>} d @param {string} folder @param {ProcCwd[]} claudes */
function liveIn(d, folder, claudes) {
  return claudes.filter((c) => inside(folder, canon(d.realpath, c.cwd)));
}

/** Split the `--cwd` candidates into brokers whose `--cwd` and own working folder are the SAME
 * folder, in `dir`, and the rest (the two differ, or one is unknown), which are never stopped.
 * A broker whose `--cwd` is gone (alsoGone) needs no `dir`; a path that cannot be read keeps it.
 * @param {Required<SweepDeps>} d @param {string} dir @param {Proc[]} candidates
 * @param {Set<Proc>} gone @param {ProcCwd[]} cwds */
function confirmBrokers(d, dir, candidates, gone, cwds) {
  const cwdOf = new Map(cwds.map((c) => [c.pid, c.cwd]));
  /** @type {Proc[]} */
  const confirmed = [];
  /** @type {number[]} */
  const unconfirmed = [];
  for (const p of candidates) {
    const cwd = cwdOf.get(p.pid);
    const flag = brokerCwd(p.args);
    const same =
      cwd !== undefined &&
      flag !== null &&
      readable(d.realpath, cwd) &&
      readable(d.realpath, flag) &&
      canon(d.realpath, cwd) === canon(d.realpath, flag);
    if (same && (gone.has(p) || inside(dir, canon(d.realpath, cwd)))) confirmed.push(p);
    else unconfirmed.push(p.pid);
  }
  return { confirmed, unconfirmed };
}

/** @param {Partial<SweepResult> & Pick<SweepResult, "outcome" | "reason">} r @returns {SweepResult} */
function result(r) {
  return { brokers: [], unconfirmed: [], live: [], terminated: [], killed: [], ...r };
}

/** The brokers of `dir`, and (alsoGone) those whose `--cwd` is gone, outside `dir`.
 * @param {Required<SweepDeps>} d @param {string} dir @param {Proc[]} table */
function brokersOf(d, dir, table) {
  /** @type {Proc[]} */
  const own = [];
  /** @type {Proc[]} */
  const gone = [];
  for (const p of table) {
    const flag = brokerCwd(p.args);
    if (flag === null) continue;
    if (inside(dir, canon(d.realpath, flag))) own.push(p);
    else if (d.alsoGone && isGone(d.realpath, flag)) gone.push(p);
  }
  return { own, gone };
}

/** Which candidates may be stopped: none of `dir`'s while a live Claude works in `dir`, and a
 * gone-folder broker only while none works in its own folder (checked per folder).
 * @param {Required<SweepDeps>} d @param {string} dir @param {Proc[]} own @param {Proc[]} gone
 * @param {ProcCwd[]} claudes */
function splitLive(d, dir, own, gone, claudes) {
  const ownLive = liveIn(d, dir, claudes);
  /** @type {ProcCwd[]} */
  const live = [...ownLive];
  /** @type {Proc[]} */
  const stoppable = ownLive.length > 0 ? [] : [...own];
  for (const p of gone) {
    const here = liveIn(d, canon(d.realpath, brokerCwd(p.args) ?? ""), claudes);
    if (here.length === 0) stoppable.push(p);
    for (const c of here) if (!live.includes(c)) live.push(c);
  }
  return { stoppable, live };
}

/** Stop the Codex brokers of a project folder unless a live Claude process works in it; with
 * `alsoGone`, also those whose `--cwd` no longer exists, each unless a live Claude works there.
 * @param {string} projectDir @param {SweepDeps} [deps] @returns {Promise<SweepResult>} */
export async function sweepProjectBrokers(projectDir, deps = {}) {
  const d = { ...DEFAULTS, ...deps };
  const end = d.now() + d.deadlineMs;
  const dir = canon(d.realpath, projectDir);
  /** @type {Proc[]} */
  let table;
  if (timeLeft(d, end) <= 0) return result({ outcome: "none", reason: EXPIRED });
  try {
    table = await d.listProcesses(timeLeft(d, end));
  } catch (err) {
    return result({ outcome: "none", reason: `process list unavailable: ${String(err)}` });
  }
  const { own, gone } = brokersOf(d, dir, table);
  const candidates = [...own, ...gone];
  if (candidates.length === 0)
    return result({ outcome: "none", reason: "no Codex broker for this folder" });
  const all = candidates.map((p) => p.pid);
  if (expired(d, end)) return result({ outcome: "kept", reason: EXPIRED, brokers: all });
  const claudes = table.filter((p) => isClaudeProcess(p.args));
  /** @type {ProcCwd[]} */
  let cwds;
  try {
    cwds = await d.cwdsOf([...claudes.map((p) => p.pid), ...all], timeLeft(d, end));
  } catch (err) {
    return result({
      outcome: "kept",
      reason: `working folders unknown: ${String(err)}`,
      brokers: all,
    });
  }
  if (expired(d, end)) return result({ outcome: "kept", reason: EXPIRED, brokers: all });
  const sessions = await claudeSessions(d, claudes, cwds, end);
  if (sessions.unknown) return result({ outcome: "kept", reason: sessions.unknown, brokers: all });
  const { stoppable, live } = splitLive(d, dir, own, gone, sessions.live);
  if (stoppable.length === 0) {
    const pids = live.map((c) => c.pid).join(", ");
    return result({
      outcome: "kept",
      reason: `live Claude process works in this folder (pid ${pids})`,
      brokers: all,
      live,
    });
  }
  return stopConfirmed(d, dir, stoppable, new Set(gone), cwds, end);
}

/** Stop the confirmed brokers; report the unconfirmed ones as kept.
 * @param {Required<SweepDeps>} d @param {string} dir @param {Proc[]} candidates
 * @param {Set<Proc>} gone @param {ProcCwd[]} cwds @param {number} end
 * @returns {Promise<SweepResult>} */
async function stopConfirmed(d, dir, candidates, gone, cwds, end) {
  const { confirmed, unconfirmed } = confirmBrokers(d, dir, candidates, gone, cwds);
  const note =
    unconfirmed.length > 0
      ? `; kept broker pid ${unconfirmed.join(", ")}: working folder outside the folder or unknown`
      : "";
  const brokers = confirmed.map((p) => p.pid);
  if (confirmed.length === 0)
    return result({ outcome: "kept", reason: note.slice(2), unconfirmed });
  const { terminated, killed, skipped } = await stopAll(d, confirmed, end);
  if (skipped && terminated.length === 0)
    return result({ outcome: "kept", reason: `${skipped}${note}`, brokers, unconfirmed });
  return result({
    outcome: "stopped",
    reason: `stopped ${brokers.length} broker(s)${skipped ? ` (${skipped})` : ""}${note}`,
    brokers,
    unconfirmed,
    terminated,
    killed,
  });
}
