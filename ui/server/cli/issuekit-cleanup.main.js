// issuekit cleanup, the MAIN checkout (#126): up to date, behind (clean), dirty, or kept with a
// reason. --apply fast-forwards a clean, behind checkout to the pinned origin sha; dirty paths go
// first only when each equals that sha in the working tree, or its exact blob and mode are that
// path's entry in some commit reachable from that sha, and its index entry equals that sha's,
// HEAD's, or such a history entry (blob id, mode, file type; absent ⇔ absent in the sha).
// Content found only outside that history (a deleted branch's commit) is kept, nothing touched.
// Before the restore every dirty path is copied to <git-common-dir>/xenomoon-cleanup/<UTC stamp>/
// (never deleted) and the COPIES are proven again. The fast-forward never overwrites an ignored
// file. A passed path is restored to HEAD, then fast-forwarded to P: its content is in history.
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, lstatSync, mkdirSync, readFileSync, readlinkSync, realpathSync, symlinkSync, unlinkSync } from "node:fs"; // prettier-ignore
import path from "node:path";
import { realPathOr } from "../../lib/project-paths.js";
import { checkoutState, gitRunIn } from "./issuekit-checkout.js";
import { mainCheckout } from "./issuekit-worktree.js";
import { ownFolderState } from "./issuekit-cleanup.own.js";

/** @typedef {{ path: string, tracked: boolean, odd: boolean }} Entry */
/** @typedef {{ symref: string, head: string, status: string | null }} State */
/** @typedef {{ dir: string, main: string, P: string }} Spot */

/** Raw git in `dir`: stdout untrimmed (NUL-separated output stays exact), optional stdin.
 * @param {string} dir @param {string[]} args @param {string | Buffer} [input] */
function git(dir, args, input) {
  const r = spawnSync("git", args, { cwd: dir, input, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }); // prettier-ignore
  return { status: r.status ?? 1, out: r.stdout ?? "", err: (r.stderr ? r.stderr : (r.error?.message ?? "")).trim() }; // prettier-ignore
}

/** First line of git's complaint. @param {{ err: string, status: number }} r */
const why = (r) => (r.err ? (r.err.split("\n")[0] ?? "") : `exit ${r.status}`);

/** Where the checkout stands: symbolic HEAD ("" when detached), HEAD sha, raw v2 status (null on
 * a git error). Untracked files are listed one by one; ignored ones are not listed at all.
 * @param {string} dir @returns {State} */
function readState(dir) {
  const sym = git(dir, ["symbolic-ref", "-q", "HEAD"]);
  const head = git(dir, ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"]);
  const st = git(dir, ["status", "--porcelain=v2", "-z", "--untracked-files=all", "--no-renames", "--ignore-submodules=none"]); // prettier-ignore
  return { symref: sym.status === 0 ? sym.out.trim() : "", head: head.out.trim(), status: st.status === 0 ? st.out : null }; // prettier-ignore
}

/** `git status --porcelain=v2 -z` → one entry per dirty path. `odd` (a submodule, an unmerged
 * entry, a name that is not valid UTF-8) can never be proven equal.
 * @param {string} raw @returns {Entry[]} */
export function parseStatusV2(raw) {
  const tokens = raw.split("\0");
  /** @type {Entry[]} */ const out = [];
  /** @param {string} line @param {number} n fields before the path */
  const after = (line, n) => line.split(" ").slice(n).join(" ");
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i] ?? "";
    const kind = t[0];
    const sub = t.split(" ")[2] ?? "";
    /** @param {string} p @param {boolean} tracked @param {boolean} odd */
    const add = (p, tracked, odd) => out.push({ path: p, tracked, odd: odd || p.includes("�") }); // prettier-ignore
    if (kind === "1") add(after(t, 8), true, !sub.startsWith("N"));
    else if (kind === "2") {
      add(after(t, 9), true, !sub.startsWith("N"));
      add(tokens[++i] ?? "", true, !sub.startsWith("N"));
    } else if (kind === "u") add(after(t, 10), true, true);
    else if (kind === "?") add(t.slice(2), false, false);
  }
  return out;
}

/** The paths whose INDEX entry differs from `rev`'s (blob id or mode; present on one side only).
 * `diff --cached <rev>` compares the index with that tree, object ids and modes, no helpers.
 * @param {string} dir @param {string} rev @param {string[]} paths @returns {string[] | null} */
function indexDiffers(dir, rev, paths) {
  const args = ["--literal-pathspecs", "diff", "--cached", "--name-only", "-z", "--no-ext-diff", "--no-textconv"]; // prettier-ignore
  const r = git(dir, [...args, "--no-renames", "--ignore-submodules=none", rev, "--", ...paths]);
  return r.status === 0 ? r.out.split("\0").filter(Boolean) : null;
}

/** Index side: staged content is unique when the entry differs from P's AND from HEAD's (an entry
 * still equal to HEAD's holds nothing HEAD does not keep). @param {string} dir @param {string} P
 * @param {string[]} paths @returns {string[] | null} */
function uniqueStaged(dir, P, paths) {
  const vsP = indexDiffers(dir, P, paths);
  const staged = indexDiffers(dir, "HEAD", paths);
  if (!vsP || !staged) return null;
  return vsP.filter((p) => staged.includes(p));
}

/** P's entries for `paths`: path → "<mode> <sha>". @param {string} dir @param {string} P
 * @param {string[]} paths @returns {Map<string, string> | null} */
function entriesAt(dir, P, paths) {
  const r = git(dir, ["--literal-pathspecs", "ls-tree", "-r", "-z", "--full-tree", P, "--", ...paths]); // prettier-ignore
  if (r.status !== 0) return null;
  /** @type {Map<string, string>} */ const m = new Map();
  for (const rec of r.out.split("\0").filter(Boolean)) {
    const tab = rec.indexOf("\t");
    const [mode = "", , sha = ""] = rec.slice(0, tab).split(" ");
    m.set(rec.slice(tab + 1), `${mode} ${sha}`);
  }
  return m;
}

/** The file at `root`/p as "<mode> <blob id>" ("" = absent), raw bytes (`hash-object --stdin`
 * implies --no-filters: no clean filter or end-of-line conversion), executable bit and symlink vs
 * file. Anything else (a directory, a socket, a git error) → null, which counts as differing.
 * @param {string} dir the repo @param {string} root where the file lives @param {string} p
 * @returns {string | null} */
function treeEntry(dir, root, p) {
  const abs = path.join(root, p);
  /** @type {import("node:fs").Stats} */ let st;
  try {
    st = lstatSync(abs);
  } catch (e) {
    return /** @type {NodeJS.ErrnoException} */ (e).code === "ENOENT" ? "" : null;
  }
  const r = st.isSymbolicLink()
    ? git(dir, ["hash-object", "--stdin"], readlinkSync(abs, { encoding: "buffer" }))
    : st.isFile()
      ? git(dir, ["hash-object", "--stdin"], readFileSync(abs))
      : null;
  if (r?.status !== 0) return null;
  const mode = st.isSymbolicLink() ? "120000" : st.mode & 0o100 ? "100755" : "100644";
  return `${mode} ${r.out.trim()}`;
}

/** Every "<mode> <blob id>" `p` ever had in a commit reachable from P. One `git log` per path:
 * `--full-history` keeps the side-branch commits default simplification would prune
 * (git-log(1) "History Simplification"); `-m` gives merges a diff per parent, so a blob a merge
 * itself made is listed (git-log(1) "Diff Formatting"); `--raw --no-abbrev -z` prints
 * ":<old mode> <new mode> <old id> <new id> <status>\0<path>\0" per change (git-diff(1) "Raw
 * output format"); `--format=` drops the commit lines; `--no-renames` keeps the path exact, and a
 * record counts only when its pathname is `p` byte for byte (a pathspec can match more). Only
 * history of P is walked (rev-list order, starting at P), never loose objects. null on a git error.
 * @param {string} dir @param {string} P @param {string} p @returns {Set<string> | null} */
function historyEntries(dir, P, p) {
  const args = ["--literal-pathspecs", "log", "--full-history", "-m", "--raw", "--no-abbrev", "-z", "--no-renames", "--no-ext-diff", "--no-textconv", "--format=", P, "--", p]; // prettier-ignore
  const r = git(dir, args);
  if (r.status !== 0) return null;
  /** @type {Set<string>} */ const seen = new Set();
  const tokens = r.out.split("\0");
  for (let i = 0; i < tokens.length; i++) {
    const m = /^\n*:\d{6} (\d{6}) [0-9a-f]+ ([0-9a-f]+) [A-Z]/.exec(tokens[i] ?? "");
    if (!m) continue;
    i++; // the path that follows: only a record naming exactly `p` counts (a pathspec that is a
    // directory, or another record of a merge, could name a different path)
    if (tokens[i] !== p) continue;
    if (!/^0+$/.test(m[2] ?? "")) seen.add(`${m[1]} ${m[2]}`);
  }
  return seen;
}

/** The index entries of `paths`: path → "<mode> <blob id>" (stage 0 only; an absent entry is
 * missing from the map). `ls-files -s -z` prints "<mode> <id> <stage>\t<path>\0" (git-ls-files(1)).
 * @param {string} dir @param {string[]} paths @returns {Map<string, string> | null} */
function indexEntries(dir, paths) {
  const r = git(dir, ["--literal-pathspecs", "ls-files", "-s", "-z", "--", ...paths]);
  if (r.status !== 0) return null;
  /** @type {Map<string, string>} */ const m = new Map();
  for (const rec of r.out.split("\0").filter(Boolean)) {
    const tab = rec.indexOf("\t");
    const [mode = "", sha = "", stage = ""] = rec.slice(0, tab).split(" ");
    if (stage === "0") m.set(rec.slice(tab + 1), `${mode} ${sha}`);
  }
  return m;
}

/** The proof, with a reason per failing path. A dirty path passes when its working-tree form
 * (or its copy under `root`) equals P's entry (absent ⇔ absent in P), or is that path's exact
 * blob and mode in some commit reachable from P; and its index entry equals P's or HEAD's, or is
 * such a history entry. A git error makes every path differ.
 * @param {string} dir @param {string} P @param {Entry[]} entries @param {string} [root]
 * @returns {{ path: string, why: string }[]} the differing paths, in order */
export function proveWhy(dir, P, entries, root = dir) {
  const paths = [...new Set(entries.map((e) => e.path))];
  const odd = new Set(entries.filter((e) => e.odd).map((e) => e.path));
  const plain = paths.filter((p) => !odd.has(p));
  const all = (/** @type {string} */ why) => paths.map((p) => ({ path: p, why: odd.has(p) ? "cannot be compared" : why })); // prettier-ignore
  if (!plain.length) return all("");
  const idx = uniqueStaged(dir, P, plain);
  const atP = entriesAt(dir, P, plain);
  /** @type {Map<string, string> | null} */
  const inIndex = idx?.length ? indexEntries(dir, idx) : new Map();
  if (!idx || !atP || !inIndex) return all("git error");
  /** @type {Map<string, Set<string> | null>} */ const hist = new Map();
  const inHistory = (/** @type {string} */ p, /** @type {string | undefined} */ e) => {
    if (!e) return false;
    if (!hist.has(p)) hist.set(p, historyEntries(dir, P, p));
    return hist.get(p)?.has(e) ?? false;
  };
  const at = P.slice(0, 9);
  /** Why `p` differs, or "" when it passes. @param {string} p */
  const reason = (p) => {
    const t = treeEntry(dir, root, p);
    if (t === null) return "unreadable";
    if (t !== (atP.get(p) ?? "") && !inHistory(p, t))
      return t ? `nowhere in the history of ${at}` : `deleted, ${at} has it`;
    if (idx.includes(p) && !inHistory(p, inIndex.get(p)))
      return `staged content nowhere in the history of ${at}`;
    return "";
  };
  /** @type {Map<string, string>} */ const bad = new Map([...odd].map((p) => [p, "cannot be compared"])); // prettier-ignore
  for (const p of plain) {
    const r = reason(p);
    if (r) bad.set(p, r);
  }
  return paths.filter((p) => bad.has(p)).map((p) => ({ path: p, why: bad.get(p) ?? "" }));
}

/** The differing paths of `proveWhy`. @param {string} dir @param {string} P
 * @param {Entry[]} entries @param {string} [root] @returns {string[]} */
export function proveAgainst(dir, P, entries, root = dir) {
  return proveWhy(dir, P, entries, root).map((d) => d.path);
}

/** Drop the proven dirty paths: tracked ones restored from HEAD (index and tree), untracked
 * files removed one by one. A path both tracked and untracked is restored, never removed.
 * @param {string} dir @param {Entry[]} entries @returns {string} "" or why it stopped */
function dropDirty(dir, entries) {
  const tracked = [...new Set(entries.filter((e) => e.tracked).map((e) => e.path))];
  const loose = entries.filter((e) => !e.tracked && !tracked.includes(e.path)).map((e) => e.path); // prettier-ignore
  if (tracked.length) {
    const r = git(dir, ["--literal-pathspecs", "restore", "--source=HEAD", "--staged", "--worktree", "--", ...tracked]); // prettier-ignore
    if (r.status !== 0) return `git restore failed: ${why(r)}`;
  }
  for (const p of loose) {
    try {
      unlinkSync(path.join(dir, p));
    } catch (e) {
      return `could not remove ${p}: ${e instanceof Error ? e.message : String(e)}`;
    }
  }
  return "";
}

/** Why the backup path `at` would land outside the git dir on disk, or "" when it would not: the
 * real path of the git dir and of each existing step from it down to `at` (a dangling link counts
 * as existing and is refused) must stay at or below the git dir's real path. Limit: this is a
 * check before the write, not a lock — a link swapped in between this check and the mkdir/copy
 * that follow is not caught.
 * @param {string} gitDir absolute @param {string} at absolute, below gitDir @returns {string} */
function linkedOut(gitDir, at) {
  const real = realPathOr(gitDir, () => "", realpathSync.native);
  if (!real) return `the git dir ${JSON.stringify(gitDir)} cannot be resolved`;
  for (let step = gitDir, rest = path.relative(gitDir, at).split(path.sep); rest.length;) {
    step = path.join(step, /** @type {string} */ (rest.shift()));
    try {
      lstatSync(step);
    } catch {
      return ""; // the rest does not exist yet: mkdir makes it below a checked step
    }
    const got = realPathOr(step, () => "", realpathSync.native);
    if (!got || (got !== real && !got.startsWith(real + path.sep)))
      return `${step} is a link that leads ${got ? `to ${got}, ` : "nowhere, "}outside the git dir ${real}`; // prettier-ignore
  }
  return "";
}

/** Copy every dirty path that exists into `<git-common-dir>/xenomoon-cleanup/<UTC stamp>/`,
 * relative paths kept, symlinks as symlinks, file mode kept. Never deleted. The common dir is
 * read exactly: only rev-parse's final newline is removed (git-rev-parse(1), git 2.51, has no
 * `-z`), so a git dir whose name ends in whitespace keeps it; the backup root must resolve inside
 * that dir, else nothing is copied. On disk too: no existing step of the backup path may be a
 * symlink that leads out of the git dir's real path (`linkedOut`).
 * @param {string} dir @param {string[]} paths @returns {{ at: string, err: string }} */
export function backupDirty(dir, paths) {
  const common = git(dir, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  if (common.status !== 0) return { at: "", err: `git rev-parse failed: ${why(common)}` };
  const gitDir = common.out.endsWith("\n") ? common.out.slice(0, -1) : common.out;
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(".", "-");
  const at = path.resolve(gitDir, "xenomoon-cleanup", stamp);
  const rel = path.relative(gitDir, at);
  if (!gitDir || !path.isAbsolute(gitDir) || !rel || rel.startsWith("..") || path.isAbsolute(rel))
    return { at: "", err: `the backup root ${at} is not inside the git dir ${JSON.stringify(gitDir)}` }; // prettier-ignore
  const out = linkedOut(gitDir, at);
  if (out) return { at: "", err: `the backup root ${at} is not written: ${out}. Nothing was copied.` }; // prettier-ignore
  try {
    mkdirSync(at, { recursive: true });
    for (const p of paths) {
      const src = path.join(dir, p);
      const dst = path.join(at, p);
      /** @type {import("node:fs").Stats} */ let st;
      try {
        st = lstatSync(src);
      } catch {
        continue; // absent: nothing to keep
      }
      mkdirSync(path.dirname(dst), { recursive: true });
      if (st.isSymbolicLink()) symlinkSync(readlinkSync(src, { encoding: "buffer" }), dst);
      else if (st.isFile()) {
        copyFileSync(src, dst);
        chmodSync(dst, st.mode & 0o777);
      }
    }
  } catch (e) {
    return { at, err: `backup failed: ${e instanceof Error ? e.message : String(e)}` };
  }
  return { at, err: "" };
}

/** Fast-forward to the pinned sha (`--no-overwrite-ignore`: git aborts rather than overwrite an
 * ignored file), then assert HEAD == P and a clean tree. @param {Spot} s @returns {string} */
function fastForward(s) {
  const r = git(s.dir, ["merge", "--ff-only", "--no-overwrite-ignore", s.P]);
  if (r.status !== 0) {
    const listed = r.err
      .split("\n")
      .filter((l) => /^\t/.test(l))
      .map((l) => l.trim());
    const paths = listed.length ? `; paths: ${listed.slice(0, 6).join(", ")}` : "";
    return `stopped: git merge --ff-only ${s.P.slice(0, 9)} failed: ${why(r)}${paths}`;
  }
  const now = readState(s.dir);
  if (now.head !== s.P) return `stopped: HEAD is ${now.head.slice(0, 9)} after the merge, not ${s.P.slice(0, 9)}`; // prettier-ignore
  if (now.status !== "") return "stopped: the tree is not clean after the fast-forward";
  return `fast-forwarded: ${s.main} now at ${s.P.slice(0, 9)} (origin/${s.main})`;
}

/** --apply on a dirty, proven checkout: re-read the state (it must be unchanged), copy the dirty
 * paths to a backup, prove the COPIES, drop the dirty paths, fast-forward.
 * @param {Spot} s @param {State} first @param {Entry[]} entries */
function applyDirty(s, first, entries) {
  const again = readState(s.dir);
  if (again.symref !== first.symref || again.head !== first.head || again.status !== first.status)
    return "kept: the checkout changed since the proof; nothing touched";
  const paths = [...new Set(entries.map((e) => e.path))];
  const bk = backupDirty(s.dir, paths);
  if (bk.err) return `kept: ${bk.err}; nothing touched`;
  const kept = `backup: ${bk.at}`;
  const differ = proveAgainst(s.dir, s.P, parseStatusV2(again.status ?? ""), bk.at);
  if (differ.length) return `kept: ${differ.length} path(s) differ on the second proof; nothing touched; ${kept}`; // prettier-ignore
  const stop = dropDirty(s.dir, entries);
  if (stop) return `stopped: ${stop}; ${kept}`;
  return `restored ${paths.length} path(s); ${fastForward(s)}; ${kept}`;
}

/** Why the checkout may not be acted on, or "" when it may: HEAD exactly `refs/heads/<main>`,
 * and local `<main>` an ancestor of the pinned P. @param {Spot} s @param {State} st */
function gateReason(s, st) {
  if (!st.symref) return "detached HEAD";
  if (st.symref !== `refs/heads/${s.main}`) return `on ${st.symref.replace(/^refs\/heads\//, "")}, not ${s.main}`; // prettier-ignore
  if (st.status === null) return "git status could not be read";
  const anc = git(s.dir, ["merge-base", "--is-ancestor", `refs/heads/${s.main}`, s.P]);
  if (anc.status === 1) return `local commits not on origin/${s.main}`;
  return anc.status === 0 ? "" : `git merge-base failed: ${why(anc)}`;
}

/** What the own-folder update uses of this file (issuekit-cleanup.own.js). */
const OWN_PARTS = { treeEntry, fastForward, readStatus: (/** @type {string} */ dir) => readState(dir).status }; // prettier-ignore

/** The section's one state line, acting under `apply`. @param {Spot} s @param {boolean} apply
 * @param {import("./issuekit-cleanup.own.js").Seams} [seams] tests */
export function mainState(s, apply, seams = {}) {
  const st = readState(s.dir);
  const gate = gateReason(s, st);
  if (gate) return `kept: ${gate}`;
  const count = git(s.dir, ["rev-list", "--count", `refs/heads/${s.main}..${s.P}`]);
  if (count.status !== 0) return `kept: git rev-list failed: ${why(count)}`;
  const behind = Number(count.out.trim());
  const entries = parseStatusV2(st.status ?? "");
  const at = `origin/${s.main} @ ${s.P.slice(0, 9)}`;
  if (!entries.length) {
    if (!behind) return "up to date";
    return apply ? fastForward(s) : `behind ${behind} (clean)  (--apply fast-forwards to ${at})`;
  }
  // The repo's own folder after an issue landed with its changes (#334): moved into a backup.
  const own = ownFolderState(s, apply, entries, st.status, OWN_PARTS, seams);
  if (own !== null) return own;
  const n = new Set(entries.map((e) => e.path)).size;
  const differ = proveWhy(s.dir, s.P, entries);
  const named = differ.slice(0, 6).map((d) => (d.why ? `${d.path} (${d.why})` : d.path));
  if (differ.length)
    return `kept: ${differ.length} path(s) differ from origin/${s.main}: ${named.join(", ")}`; // prettier-ignore
  if (apply) return applyDirty(s, st, entries);
  return `dirty: ${n} path(s), each equal to ${at}, behind ${behind}  (--apply restores them, then fast-forwards)`; // prettier-ignore
}

/** The `main checkout:` section. One fetch (checkoutState), then origin/<main>'s sha is read
 * once and pinned for the run. @param {string} main the main branch @param {boolean} apply
 * @returns {{ lines: string[], acted: boolean }} */
export function mainCheckoutSection(main, apply) {
  /** @type {string} */ let dir;
  try {
    dir = mainCheckout(process.cwd());
  } catch (e) {
    return { lines: [`main checkout: ?`, `  kept: ${e instanceof Error ? e.message : String(e)}`], acted: false }; // prettier-ignore
  }
  const head = `main checkout: ${dir}`;
  const state = checkoutState("origin", main, gitRunIn(dir));
  const pin = git(dir, ["rev-parse", "--verify", "--quiet", `refs/remotes/origin/${main}^{commit}`]); // prettier-ignore
  const early = state.fetchError
    ? `fetch failed: ${state.fetchError}`
    : state.absent || pin.status !== 0
      ? `origin has no branch ${main}`
      : "";
  if (early) return { lines: [head, `  kept: ${early}`], acted: false };
  const line = mainState({ dir, main, P: pin.out.trim() }, apply);
  return { lines: [head, `  ${line}`], acted: /^(fast-forwarded|restored|moved)/.test(line) };
}
