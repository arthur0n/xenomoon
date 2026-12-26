// A big change reviewed in parts (#276): a diff over MAX_PART characters is cut by file, then hunk,
// then lines; each part becomes a pair of temp commits in the throwaway clone (`before` -> `after`),
// so `/security-review`, which diffs `origin/HEAD...`, sees only that part. The temp commits chain
// from the merge base, and the last one must have the tree of the reviewed commit. Code, not the
// model, counts that every changed line and every changed file is in a finished part (uncovered).
// The diff here is read with --no-renames: a rename is its deletion and its addition, both counted.
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

/** The most characters one part may show `/security-review` (the run's own output limit is 30000). */
export const MAX_PART = 20_000;
/** What the cut aims at: the shown diff adds context lines, so the cut leaves a quarter free; a
 * part still over MAX_PART after its temp commits is cut again in two. */
const CUT = 15_000;
/** The diff every count reads: no colour, no outside tool, no rename pairing, fixed prefixes. */
export const DIFF = ["diff", "--no-color", "--no-ext-diff", "--no-textconv", "--no-renames", "--src-prefix=a/", "--dst-prefix=b/"]; // prettier-ignore
/** The temp commits: a fixed name, no signing, no hooks. */
const TEMP_ID = ["-c", "user.name=xenomoon-security", "-c", "user.email=security-review@xenomoon.invalid", "-c", "commit.gpgsign=false", "-c", `core.hooksPath=${os.devNull}`]; // prettier-ignore

/** The variables that send git to a repository other than its folder's: git's own list of
 * repository-local variables (`local_repo_env` in git's environment.c, printed by
 * `git rev-parse --local-env-vars`), plus GIT_NAMESPACE and GIT_QUARANTINE_PATH. */
export const REPO_ENV = ["GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_CONFIG", "GIT_CONFIG_PARAMETERS", "GIT_CONFIG_COUNT", "GIT_OBJECT_DIRECTORY", "GIT_DIR", "GIT_WORK_TREE", "GIT_IMPLICIT_WORK_TREE", "GIT_GRAFT_FILE", "GIT_INDEX_FILE", "GIT_NO_REPLACE_OBJECTS", "GIT_REPLACE_REF_BASE", "GIT_PREFIX", "GIT_SHALLOW_FILE", "GIT_COMMON_DIR", "GIT_NAMESPACE", "GIT_QUARANTINE_PATH"]; // prettier-ignore

/** `env` without REPO_ENV. @param {NodeJS.ProcessEnv} env @returns {NodeJS.ProcessEnv} */
export function repoFreeEnv(env) {
  const out = { ...env };
  for (const k of REPO_ENV) delete out[k];
  return out;
}

/** A git runner in `dir` that reaches only the repo of `dir` (REPO_ENV removed): every git call
 * that makes or reads the throwaway clone goes through it, so nothing lands in the real repo.
 * @param {string} dir @returns {import("./security-review.js").GitRun} */
export function cloneGitIn(dir) {
  return (args) => {
    const r = spawnSync("git", args, { cwd: dir, env: repoFreeEnv(process.env), encoding: "utf8", maxBuffer: 256 * 1024 * 1024 }); // prettier-ignore
    return { status: r.status, out: r.stdout ?? "", err: r.stderr ?? "" };
  };
}

/** One changed line: its sign and its text with its "\n" (none when the file ends without one).
 * @typedef {{ sign: string, text: string }} Op */
/** One hunk: `before` the old lines before it, then its changed lines.
 * @typedef {{ before: number, ops: Op[] }} Hunk */
/** One file of a diff: its `diff --git` line, its text, whether the change deletes it, its hunks,
 * and its number of changed lines. @typedef {{ head: string, text: string, gone: boolean,
 *   hunks: Hunk[], ops: number }} FileDiff */
/** A piece to review: after it, the first `to` changed lines of file `file` are applied.
 * @typedef {{ file: number, to: number, size: number }} Unit */
/** A git call in the clone that returns its output or THROWS with git's error.
 * @typedef {(args: string[], what: string) => string} CloneGit */
/** One part: the temp commit before it, the one after it, and the diff between them.
 * @typedef {{ before: string, after: string, text: string }} Part */

/** The files of a diff (any context size): the changed lines of each hunk; a context line is not
 * kept, a "\ No newline" mark takes the "\n" off the changed line just before it.
 * @param {string} text @returns {FileDiff[]} */
export function parseDiff(text) {
  /** @type {FileDiff[]} */ const files = [];
  /** @type {{ f?: FileDiff, hunk?: Hunk, last?: Op }} */ const at = {};
  const lines = text.split("\n");
  if (lines.at(-1) === "") lines.pop();
  for (const l of lines) {
    if (l.startsWith("diff --git ")) {
      at.f = { head: l, text: "", gone: false, hunks: [], ops: 0 };
      files.push(at.f);
      at.hunk = undefined;
    }
    if (at.f) addLine(at, at.f, l);
  }
  return files;
}

/** @param {{ hunk?: Hunk, last?: Op }} at @param {FileDiff} f @param {string} l */
function addLine(at, f, l) {
  f.text += `${l}\n`;
  const m = /^@@ -(\d+)(?:,(\d+))? \+\d+(?:,\d+)? @@/.exec(l);
  if (m) {
    const start = Number(m[1]);
    at.hunk = { before: m[2] === "0" ? start : start - 1, ops: [] };
    f.hunks.push(at.hunk);
    at.last = undefined;
  } else if (!at.hunk) {
    if (l.startsWith("deleted file mode")) f.gone = true;
  } else if (l[0] === "+" || l[0] === "-") {
    at.last = { sign: l[0], text: `${l.slice(1)}\n` };
    at.hunk.ops.push(at.last);
    f.ops++;
  } else if (l.startsWith("\\") && at.last) at.last.text = at.last.text.slice(0, -1);
  else at.last = undefined;
}

/** The pieces of a diff in order: a file that fits whole; else each hunk that fits; else runs of
 * lines. @param {FileDiff[]} files @param {number} [budget] @returns {Unit[]} */
export function cutUnits(files, budget = CUT) {
  /** @type {Unit[]} */ const units = [];
  files.forEach((f, file) => {
    if (f.text.length <= budget || !f.ops) return void units.push({ file, to: f.ops, size: f.text.length }); // prettier-ignore
    let to = 0;
    for (const h of f.hunks) {
      const size = h.ops.reduce((s, o) => s + o.text.length + 1, 0);
      if (size <= budget) {
        to += h.ops.length;
        units.push({ file, to, size: size + f.head.length });
        continue;
      }
      let run = 0;
      for (const o of h.ops) {
        if (run && run + o.text.length + 1 > budget) units.push({ file, to, size: run });
        if (run && run + o.text.length + 1 > budget) run = 0;
        run += o.text.length + 1;
        to++;
      }
      units.push({ file, to, size: run });
    }
  });
  return units;
}

/** Consecutive pieces packed into groups of at most `budget` characters.
 * @param {Unit[]} units @param {number} [budget] @returns {Unit[][]} */
export function pack(units, budget = CUT) {
  /** @type {Unit[][]} */ const groups = [];
  /** @type {Unit[]} */ let g = [];
  let size = 0;
  for (const u of units) {
    if (g.length && size + u.size > budget) groups.push(g);
    if (g.length && size + u.size > budget) [g, size] = [[], 0];
    g.push(u);
    size += u.size;
  }
  if (g.length) groups.push(g);
  return groups;
}

/** The file `old` with the first `p` changed lines of `f` applied (removed lines of the rest are
 * kept, added lines of the rest are left out). @param {string} old @param {FileDiff} f
 * @param {number} p @returns {string} */
export function partial(old, f, p) {
  const lines = old.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  /** @type {string[]} */ const out = [];
  let pos = 0;
  let g = 0;
  for (const h of f.hunks) {
    out.push(...lines.slice(pos, h.before));
    pos = Math.max(pos, h.before);
    /** @type {string[]} */ const added = [];
    for (const o of h.ops) {
      const done = g++ < p;
      if (o.sign === "-" && !done) out.push(lines[pos] ?? "");
      if (o.sign === "-") pos++;
      else if (done) added.push(o.text);
    }
    out.push(...added);
  }
  out.push(...lines.slice(pos));
  return out.join("");
}

/** Every changed line (with its file) and every file of a diff, counted.
 * @param {string} text @returns {Map<string, number>} */
function changes(text) {
  /** @type {Map<string, number>} */ const m = new Map();
  /** @param {string} k */
  const add = (k) => m.set(k, (m.get(k) ?? 0) + 1);
  for (const f of parseDiff(text)) {
    add(`file\0${f.head}`);
    for (const h of f.hunks) for (const o of h.ops) add(`${f.head}\0${o.sign}${o.text}`);
  }
  return m;
}

/** "" when every changed line and every file of `full` is in one of the `finished` parts' diffs;
 * else what is missing (the file, never the line's text).
 * @param {string} full @param {string[]} finished @returns {string} */
export function uncovered(full, finished) {
  /** @type {Map<string, number>} */ const have = new Map();
  for (const t of finished) for (const [k, n] of changes(t)) have.set(k, (have.get(k) ?? 0) + n);
  for (const [k, n] of changes(full)) {
    if ((have.get(k) ?? 0) >= n) continue;
    const [a, b = ""] = k.split("\0");
    const file = (a === "file" ? b : (a ?? "")).slice("diff --git ".length);
    return a === "file" ? `the file ${file} is in no finished part` : `a changed line of ${file} is in no finished part`; // prettier-ignore
  }
  return "";
}

/** Set file `i` in the clone's work folder and index to its first `p` changed lines applied: all
 * of them is the reviewed commit's file (or its deletion), as git has it.
 * @param {{ git: CloneGit, cloneDir: string, commit: string, base: string, files: FileDiff[], names: string[] }} s
 * @param {number} i @param {number} p */
function setFile(s, i, p) {
  const f = /** @type {FileDiff} */ (s.files[i]);
  const name = s.names[i] ?? "";
  const lit = ["--literal-pathspecs"];
  if (p === f.ops && f.gone) return void s.git([...lit, "rm", "--quiet", "-f", "--ignore-unmatch", "--", name], "git rm"); // prettier-ignore
  if (p === f.ops) return void s.git([...lit, "checkout", s.commit, "--", name], "git checkout of a file"); // prettier-ignore
  const old = /^new file mode/m.test(f.text)
    ? ""
    : s.git(["show", `${s.base}:${name}`], "git show");
  const file = path.join(s.cloneDir, name);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, partial(old, f, p));
  s.git([...lit, "add", "-f", "--", name], "git add");
}

/** The parts of the change `base`..`commit`, as temp commits made in the clone (its work folder is
 * left at the last one), and the full diff they must cover. THROWS with the reason when a piece
 * cannot be shown in MAX_PART characters, git fails, or the parts do not add up to the commit.
 * @param {CloneGit} git @param {string} cloneDir @param {string} base @param {string} commit
 * @returns {{ full: string, parts: Part[] }} */
export function buildParts(git, cloneDir, base, commit) {
  const full = git([...DIFF, "--unified=0", base, commit], "git diff");
  const names = git([...DIFF, "-z", "--name-only", base, commit], "git diff --name-only").split("\0").filter(Boolean); // prettier-ignore
  const files = parseDiff(full);
  if (names.length !== files.length) throw new Error("git diff and its file names do not match");
  const s = { git, cloneDir, commit, base, files, names };
  git(["checkout", "--quiet", "--detach", "-f", base], "git checkout of the merge base");
  const done = files.map(() => 0);
  const queue = pack(cutUnits(files));
  /** @type {Part[]} */ const parts = [];
  let prev = base;
  for (let group = queue.shift(); group; group = queue.shift()) {
    const was = [...done];
    for (const u of group) done[u.file] = u.to;
    for (const i of new Set(group.map((u) => u.file))) setFile(s, i, done[i] ?? 0);
    git([...TEMP_ID, "commit", "--quiet", "--no-verify", "--allow-empty", "-m", `security review part ${parts.length + 1}`], "git commit of a part"); // prettier-ignore
    const after = git(["rev-parse", "HEAD"], "git rev-parse").trim();
    const text = git([...DIFF, prev, after], "git diff of a part");
    if (text.length <= MAX_PART) {
      parts.push({ before: prev, after, text });
      prev = after;
      continue;
    }
    git(["reset", "--quiet", "--hard", prev], "git reset");
    done.splice(0, done.length, ...was);
    const first = group[0];
    if (group.length < 2 || !first) throw new Error(`one piece of ${names[first?.file ?? 0] ?? "a file"} is over ${MAX_PART} characters`); // prettier-ignore
    const half = Math.ceil(group.length / 2);
    queue.unshift(group.slice(0, half), group.slice(half));
  }
  const tree = /** @param {string} c */ (c) => git(["rev-parse", `${c}^{tree}`], "git rev-parse").trim(); // prettier-ignore
  if (tree(prev) !== tree(commit)) throw new Error("the parts do not add up to the change");
  return { full, parts };
}
