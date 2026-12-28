// temp-leftovers — list, and with --delete delete, the temp folders old runs left behind (#289).
// 1. The system temp folder (os.tmpdir()): a folder is a test's when its name is a prefix a test
//    passes to testTempDir (or to a direct mkdtemp) plus mkdtemp's 6 letters or digits.
// 2. /private/tmp: a folder is deleted only when a Xenomoon session log shows a simple Bash call
//    that made it (`mkdir` without -p, or `mktemp -d` whose result names it; see
//    temp-leftovers.trace.js), the call succeeded, the folder was made within 2 min of that log
//    line, and no .git is inside. Everything else there is listed as untraced.
// Right before each delete the folder is checked again: same dev, inode, birth, mtime and ctime.
// Never deleted: in use (lsof), changed in the last 48 h, a symlink, not yours, hidden, claude-*,
// or held by --keep (a trailing * is a prefix match). The report shows folder paths and sizes,
// never a file's contents or a log's text.
//   node ui/server/cli/temp-leftovers.js [--delete] [--keep NAME]...
import { spawnSync } from "node:child_process";
import { lstatSync, readdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { projectLogDir } from "../../lib/project-paths.js";
import { gitFiles } from "./check-temp-cleanup.js";
import { installProjectDirs, readInstallsMap } from "./known-projects.js";
import {
  decide,
  matchesPrefix,
  parseOpenPaths,
  size,
  testPrefixes,
} from "./temp-leftovers.rules.js";
import { tracesFromLog } from "./temp-leftovers.trace.js";

/** @typedef {import("./temp-leftovers.rules.js").Facts} Facts */
/** @typedef {import("./temp-leftovers.rules.js").Context} Context */
/** @typedef {import("./temp-leftovers.trace.js").Trace} Trace */
/** @typedef {{ readdir: (dir: string) => string[], lstat: (p: string) => import("node:fs").Stats }} FsApi */
/** @typedef {import("./temp-leftovers.rules.js").Identity} Identity */
/** @typedef {{ path: string, bytes: number, verdict: string, why: string, id: Identity }} Row */

export const PRIVATE_TMP = "/private/tmp";

/** @type {FsApi} */
const realFs = { readdir: (d) => readdirSync(d), lstat: (p) => lstatSync(p) };

/** The newest of mtime, ctime and birth time: an overwrite that keeps mtime still moves ctime.
 * @param {import("node:fs").Stats} st */
const changedAt = (st) => Math.max(st.mtimeMs, st.ctimeMs, st.birthtimeMs);

/** Size, newest change and .git of a folder tree; symlinks are not followed.
 * @param {string} dir @param {FsApi} fs */
export function scanTree(dir, fs) {
  let bytes = 0;
  let newestChangeMs = 0;
  let hasGit = false;
  let complete = true;
  const stack = [dir];
  while (stack.length) {
    const d = /** @type {string} */ (stack.pop());
    try {
      for (const name of fs.readdir(d)) {
        if (name === ".git") hasGit = true;
        const p = path.join(d, name);
        const st = fs.lstat(p);
        bytes += st.size;
        newestChangeMs = Math.max(newestChangeMs, changedAt(st));
        if (st.isDirectory()) stack.push(p);
      }
    } catch {
      complete = false;
    }
  }
  return { bytes, newestChangeMs, hasGit, complete };
}

/** The identity of a folder, checked again right before its delete.
 * @param {import("node:fs").Stats} st @returns {Identity} */
const identityOf = (st) => ({ dev: st.dev, ino: st.ino, birthtimeMs: st.birthtimeMs, mtimeMs: st.mtimeMs, ctimeMs: st.ctimeMs }); // prettier-ignore

/** The facts of one entry of `base`. @param {string} base @param {string} name @param {FsApi} fs
 * @returns {Facts} */
export function factsOf(base, name, fs) {
  const p = path.join(base, name);
  const st = fs.lstat(p);
  const isSymlink = st.isSymbolicLink();
  const isDir = !isSymlink && st.isDirectory();
  const tree = isDir
    ? scanTree(p, fs)
    : { bytes: st.size, newestChangeMs: 0, hasGit: false, complete: true };
  const newestChangeMs = Math.max(tree.newestChangeMs, changedAt(st));
  return { path: p, name, isSymlink, isDir, uid: st.uid, birthtimeMs: st.birthtimeMs, ...tree, newestChangeMs, id: identityOf(st) }; // prettier-ignore
}

/** The bases a delete may happen in: the system temp folder (real path) and /private/tmp. */
export function allowedBases() {
  return [realpathSync(tmpdir()), PRIVATE_TMP];
}

/** The refusal when the folder is no longer the one the plan listed. */
export const CHANGED = "changed since listed";

/** Delete one folder. Refuses a base that is not an allowed base, a target that is not a direct
 * child of it (by real path too), a symlink and a non-folder; gives CHANGED when the folder is not
 * the one listed (dev, inode, birth, mtime, ctime). @param {string} base @param {string} target
 * @param {Identity} listed @returns {string | null} the refusal, or null when deleted */
export function removeLeftover(base, target, listed) {
  if (!allowedBases().includes(base)) return `refused: ${base} is not a temp base`;
  const name = path.basename(target);
  if (path.dirname(target) !== base || !name || name === "." || name === "..")
    return `refused: ${target} is not directly in ${base}`;
  const st = lstatSync(target);
  if (st.isSymbolicLink()) return `refused: ${target} is a symlink`;
  if (!st.isDirectory()) return `refused: ${target} is not a folder`;
  if (realpathSync(target) !== target) return `refused: ${target} is not directly in ${base}`;
  const now = identityOf(st);
  if (Object.entries(listed).some(([k, v]) => now[/** @type {keyof Identity} */ (k)] !== v))
    return CHANGED;
  rmSync(target, { recursive: true });
  return null;
}

/** @param {string[]} args */
export function parseArgs(args) {
  /** @type {string[]} */
  const keep = [];
  args.forEach((a, i) => {
    if (a === "--keep" && args[i + 1]) keep.push(args[i + 1] ?? "");
  });
  return { del: args.includes("--delete"), keep };
}

/** Progress of one base: entries read so far, of all, and how many were checked on disk.
 * @typedef {(p: { base: string, scanned: number, total: number, matched: number }) => void} Tick */

/** How many entries pass between two progress calls. */
export const TICK_EVERY = 5000;

/** The rows of one base, sorted by path. `test` lists only entries with a test prefix, and decides
 * that by the name alone: an entry with another name is never stat-ed or opened.
 * @param {string} base @param {Context} ctx @param {FsApi} fs @param {Tick} [tick] @returns {Row[]} */
export function planBase(base, ctx, fs, tick = () => {}) {
  /** @type {Row[]} */
  const rows = [];
  const names = fs.readdir(base);
  let matched = 0;
  names.forEach((name, i) => {
    if (i % TICK_EVERY === 0) tick({ base, scanned: i, total: names.length, matched });
    if (ctx.kind === "test" && !matchesPrefix(name, ctx.prefixes)) return;
    matched++;
    /** @type {Facts} */
    let f;
    try {
      f = factsOf(base, name, fs);
    } catch {
      return; // gone since the listing
    }
    rows.push({ path: f.path, bytes: f.bytes, ...decide(f, ctx), id: f.id });
  });
  tick({ base, scanned: names.length, total: names.length, matched });
  return rows.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

/** The printed report: deleted (or would delete), kept and untraced, each with size.
 * @param {Row[]} rows @param {boolean} dry @param {string[]} [failed] */
export function formatReport(rows, dry, failed = []) {
  const head = dry ? "would delete" : "deleted";
  /** @param {string} title @param {Row[]} list */
  const block = (title, list) => {
    const total = list.reduce((s, r) => s + r.bytes, 0);
    return [`${title} (${list.length}, ${size(total)}):`, ...list.map((r) => `  ${r.path}  ${size(r.bytes)}  ${r.why}`)]; // prettier-ignore
  };
  return [
    dry ? "temp-leftovers: dry run, nothing deleted (--delete deletes)" : "temp-leftovers:",
    ...block(
      head,
      rows.filter((r) => r.verdict === "delete"),
    ),
    ...block(
      "kept",
      rows.filter((r) => r.verdict === "kept"),
    ),
    ...block(
      "untraced",
      rows.filter((r) => r.verdict === "untraced"),
    ),
    ...(failed.length ? ["not deleted:", ...failed.map((f) => `  ${f}`)] : []),
  ].join("\n");
}

/** Every trace in the session logs of every install's projects. @returns {Trace[]} */
function realTraces() {
  /** @type {Set<string>} */
  const dirs = new Set();
  for (const [install, value] of Object.entries(readInstallsMap())) {
    for (const d of installProjectDirs(install)) dirs.add(d);
    if (typeof value === "string" && value) dirs.add(value);
  }
  return [...dirs].flatMap((d) => {
    const logs = projectLogDir(d);
    try {
      const files = readdirSync(logs).filter((f) => /^session-.*\.ndjson$/.test(f));
      return files.flatMap((f) => tracesFromLog(readFileSync(path.join(logs, f), "utf8").split("\n"))); // prettier-ignore
    } catch {
      return [];
    }
  });
}

/** The repo's test prefixes. @returns {Set<string>} */
function realPrefixes() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
  /** @param {string} rel */
  const read = (rel) => {
    try {
      return readFileSync(path.join(root, rel), "utf8");
    } catch {
      return null;
    }
  };
  return testPrefixes(gitFiles(root), read);
}

/** A command runner: spawnSync's shape, reduced to what is read.
 * @typedef {(cmd: string, args: string[]) => { error?: Error, status: number | null,
 *   signal?: NodeJS.Signals | null, stdout?: string | null }} Runner */

/** @type {Runner} */
const runText = (cmd, args) =>
  spawnSync(cmd, args, { encoding: "utf8", maxBuffer: 512 * 1024 * 1024 });

/** Paths open on this machine, or null when they are unknown. Only a run that ended with status 0
 * and printed a list counts: a non-zero exit can come with a partial list, so it is unknown and
 * nothing is deleted. @param {Runner} run */
export function openPaths(run = runText) {
  const r = run("lsof", ["-n", "-P", "-Fn"]);
  const done = !r.error && !r.signal && r.status === 0 && typeof r.stdout === "string";
  return done && r.stdout ? parseOpenPaths(r.stdout) : null;
}

/** Plan both bases, delete on --delete, give the report. All facts come through `deps`.
 * @param {string[]} args @param {{ bases: { dir: string, kind: "test" | "private" }[],
 *   fs: FsApi, open: () => string[] | null, traces: () => Trace[], prefixes: () => Set<string>,
 *   now: number, uid: number, progress?: Tick,
 *   remove: (base: string, target: string, listed: Identity) => string | null }} deps */
export function runLeftovers(args, deps) {
  const { del, keep } = parseArgs(args);
  const shared = { now: deps.now, uid: deps.uid, keep, open: deps.open() };
  /** @type {Row[]} */
  const rows = [];
  /** @type {string[]} */
  const failed = [];
  for (const { dir, kind } of deps.bases) {
    const ctx = { ...shared, kind, prefixes: kind === "test" ? deps.prefixes() : new Set(), traces: kind === "private" ? deps.traces() : [] }; // prettier-ignore
    for (const row of planBase(dir, ctx, deps.fs, deps.progress)) {
      rows.push(row);
      if (!del || row.verdict !== "delete") continue;
      try {
        const refused = deps.remove(dir, row.path, row.id);
        if (refused === CHANGED) Object.assign(row, { verdict: "kept", why: CHANGED });
        else if (refused) failed.push(refused);
      } catch (e) {
        failed.push(`${row.path}: ${/** @type {Error} */ (e).message}`);
      }
    }
  }
  return { rows, failed, text: formatReport(rows, !del, failed) };
}

/** A progress line on stderr at most every 2 s and at the end of each base; stdout keeps the
 * report alone. @param {(line: string) => void} write @param {() => number} clock @returns {Tick} */
export function progressPrinter(write, clock) {
  let last = -Infinity;
  return ({ base, scanned, total, matched }) => {
    const done = scanned === total;
    if (!done && clock() - last < 2000) return;
    last = clock();
    write(`temp-leftovers: ${base}: ${scanned} of ${total} entries read, ${matched} checked on disk${done ? ", done" : ""}\n`); // prettier-ignore
  };
}

function main() {
  const test = realpathSync(tmpdir());
  /** @type {{ dir: string, kind: "test" | "private" }[]} */
  const bases = [{ dir: PRIVATE_TMP, kind: "private" }];
  if (test !== PRIVATE_TMP) bases.unshift({ dir: test, kind: "test" });
  const r = runLeftovers(process.argv.slice(2), {
    bases,
    fs: realFs,
    open: () => openPaths(),
    traces: realTraces,
    prefixes: realPrefixes,
    now: Date.now(),
    uid: process.getuid?.() ?? -1,
    progress: progressPrinter((l) => process.stderr.write(l), Date.now),
    remove: removeLeftover,
  });
  console.log(r.text);
  if (r.failed.length) process.exit(1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
