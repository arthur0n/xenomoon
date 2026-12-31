// A big change reviewed in parts (#276): a diff over MAX_PART characters is cut by file, then hunk,
// then lines; each part becomes a pair of temp commits in the throwaway clone (`before` -> `after`),
// so `/security-review`, which diffs `origin/HEAD...`, sees only that part. The temp commits chain
// from the merge base, and the last one must have the tree of the reviewed commit. Code, not the
// model, checks that the finished parts rebuild the commit (uncovered, #297): never a match of
// changed lines by text, because git pairs equal lines differently in each diff.
// Every diff here ignores the change's own .gitattributes (--attr-source=the empty tree), so
// whether a file is text is decided by its content, the same way for the whole change and a part.
// The diff here is read with --no-renames: a rename is its deletion and its addition.
// Long lines (#284): a part shown over MAX_PART only by its context lines is shown with fewer
// (3 down to 0, the clone's diff.context set to match at its run); a changed line over PIECE is
// shown cut in pieces on lines of their own, one temp commit per piece, and a temp commit checked
// by code (never reviewed) turns the line into its pieces (a removed line) or the pieces back into
// the line (an added one). Such a line counts as covered only when each piece is in a finished part.
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { groupPieces, keyText, packAround, unitEntries } from "./security-review.parts.reuse.js";

/** The most characters one part may show `/security-review` (the run's own output limit is 30000). */
export const MAX_PART = 20_000;
/** What the cut aims at: the shown diff adds context lines, so the cut leaves a quarter free; a
 * part still over MAX_PART after its temp commits is cut again in two. */
const CUT = 15_000;
/** The most characters of one piece of a changed line; a longer changed line is cut in pieces. */
export const PIECE = CUT;
/** The diff every count reads: no colour, no outside tool, no rename pairing, fixed prefixes. */
export const DIFF = ["diff", "--no-color", "--no-ext-diff", "--no-textconv", "--no-renames", "--inter-hunk-context=0", "--src-prefix=a/", "--dst-prefix=b/"]; // prettier-ignore
/** The temp commits: a fixed name, no signing, no hooks. */
export const TEMP_ID = ["-c", "user.name=xenomoon-security", "-c", "user.email=security-review@xenomoon.invalid", "-c", "commit.gpgsign=false", "-c", `core.hooksPath=${os.devNull}`]; // prettier-ignore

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
 * GIT_DIFF_OPTS is removed too (#284): it overrides `--unified`, and the reviewer never has it, so
 * only the explicit flags and the clone's config decide what a diff shows.
 * @param {string} dir @returns {import("./security-review.js").GitRun} */
export function cloneGitIn(dir) {
  const env = repoFreeEnv(process.env);
  delete env.GIT_DIFF_OPTS;
  // No attributes from outside the change's tree (#297): no inherited attribute source, no system file.
  delete env.GIT_ATTR_SOURCE;
  env.GIT_ATTR_NOSYSTEM = "1";
  return (args) => {
    const r = spawnSync("git", args, { cwd: dir, env, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 }); // prettier-ignore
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
/** A piece to review: after it, the first `to` changed lines of file `file` are applied; with
 * `cut`, changed line `to` (over PIECE) is shown in pieces: an added line by its first `cut`
 * pieces, a removed line by its pieces from `cut` on. `piece`: it shows a piece of a long line.
 * `step` (alone in its group, never reviewed, checked by code): "split" shows a removed long line
 * as its pieces, "join" makes the added pieces the line again.
 * @typedef {{ file: number, to: number, size: number, cut?: number, piece?: boolean,
 *   step?: "split" | "join" }} Unit */
/** How far a file is applied: its first `to` changed lines, and line `to` in pieces with `cut`.
 * @typedef {{ to: number, cut: number | undefined }} At */
/** A changed line over PIECE: its file's `diff --git` line, its sign and text, and its pieces as
 * the parts show them. @typedef {{ head: string, sign: string, text: string, pieces: string[] }} LongLine */
/** A git call in the clone that returns its output or THROWS with git's error.
 * @typedef {(args: string[], what: string) => string} CloneGit */
/** One part: the temp commit before it, the one after it, the diff between them shown with
 * `context` lines of context, and whether it shows a piece of a long line. `norm`: the text its key
 * is made of (#345, security-review.parts.reuse.js keyText); `group`: its pieces, absent when it
 * shows a piece of a long line (never rebuilt).
 * @typedef {{ before: string, after: string, text: string, context: number, pieces: boolean,
 *   norm: string, group?: string[] }} Part */
/** One link of the chain of temp commits from the merge base to the commit, in order: a part
 * (`part`: its index in the parts) or a step checked by code (`step`: its diff as code checked it).
 * @typedef {{ before: string, after: string, part?: number, step?: string }} Link */
/** The plan of a change reviewed in parts: the full diff, the parts, the long lines, the chain of
 * temp commits, the two ends, the --attr-source flag every diff uses, the file names of the full
 * diff in its order, and the clone. @typedef {{ full: string, parts: Part[], long: LongLine[],
 *   chain: Link[], base: string, commit: string, attr: string, names: string[], cloneDir: string }} Plan */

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
 * lines, a line over PIECE in pieces. @param {FileDiff[]} files @param {number} [budget]
 * @returns {Unit[]} */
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
      to = cutHunk(units, file, h, to, budget);
    }
  });
  return units;
}

/** The units of a hunk too big for one: runs of lines; a line over PIECE in its own pieces.
 * @param {Unit[]} units @param {number} file @param {Hunk} h @param {number} to the changed lines
 * before the hunk @param {number} budget @returns {number} the changed lines after it */
function cutHunk(units, file, h, to, budget) {
  let run = 0;
  for (const o of h.ops) {
    // Long only when it is shown in 2 or more pieces: a line of PIECE characters and its "\n" is one.
    const long = o.text.length > PIECE && piecesOf(o.text).length > 1;
    if (run && (long || run + o.text.length + 1 > budget)) units.push({ file, to, size: run });
    if (run && (long || run + o.text.length + 1 > budget)) run = 0;
    if (long) units.push(...longUnits(file, to, o));
    else run += o.text.length + 1;
    to++;
  }
  if (run) units.push({ file, to, size: run });
  return to;
}

/** The units of changed line `to` of a file, over PIECE: an added line by its pieces one after the
 * other, then the join; a removed line by the split, then its pieces removed one after the other.
 * @param {number} file @param {number} to @param {Op} o @returns {Unit[]} */
function longUnits(file, to, o) {
  const pieces = piecesOf(o.text);
  const size = o.text.length + 1;
  if (o.sign === "+")
    return [
      ...pieces.map((p, k) => ({ file, to, cut: k + 1, piece: true, size: p.length + 1 })),
      { file, to: to + 1, size, step: /** @type {const} */ ("join") },
    ];
  const last = pieces.length - 1;
  return [
    { file, to, cut: 0, size, step: /** @type {const} */ ("split") },
    ...pieces.map((p, k) => ({ file, to: k < last ? to : to + 1, cut: k < last ? k + 1 : undefined, piece: true, size: p.length + 1 })), // prettier-ignore
  ];
}

/** Line `text` (with its "\n", if any) cut in pieces of at most PIECE characters, never inside a
 * surrogate pair: each piece but the last ends with an added "\n", the last keeps the line's own
 * end. Joined without the added "\n" they are the line. @param {string} text @returns {string[]} */
export function piecesOf(text) {
  const end = text.endsWith("\n") ? "\n" : "";
  const body = end ? text.slice(0, -1) : text;
  const size = Math.ceil(body.length / Math.max(1, Math.ceil(body.length / PIECE)));
  /** @type {string[]} */ const out = [];
  for (let i = 0; i < body.length;) {
    let stop = Math.min(i + size, body.length);
    const c = body.charCodeAt(stop - 1);
    if (stop < body.length && c >= 0xd800 && c <= 0xdbff) stop--;
    out.push(body.slice(i, stop));
    i = stop;
  }
  return out.map((p, k) => `${p}${k < out.length - 1 ? "\n" : end}`);
}

/** Consecutive pieces packed into groups of at most `budget` characters; a step is a group alone.
 * @param {Unit[]} units @param {number} [budget] @returns {Unit[][]} */
export function pack(units, budget = CUT) {
  /** @type {Unit[][]} */ const groups = [];
  /** @type {Unit[]} */ let g = [];
  let size = 0;
  for (const u of units) {
    const full = g.length > 0 && (size + u.size > budget || Boolean(u.step ?? g[0]?.step));
    if (full) groups.push(g);
    if (full) [g, size] = [[], 0];
    g.push(u);
    size += u.size;
  }
  if (g.length) groups.push(g);
  return groups;
}

/** The file `old` with the first `p` changed lines of `f` applied (removed lines of the rest are
 * kept, added lines of the rest are left out); with `cut`, changed line `p` in pieces (an added
 * line by its first `cut` pieces, a removed one by its pieces from `cut` on).
 * @param {string} old @param {FileDiff} f @param {number} p @param {number} [cut]
 * @returns {string} */
export function partial(old, f, p, cut) {
  const lines = old.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  /** @type {string[]} */ const out = [];
  let pos = 0;
  let g = 0;
  for (const h of f.hunks) {
    addAll(out, lines, pos, h.before);
    pos = Math.max(pos, h.before);
    /** @type {string[]} */ const added = [];
    for (const o of h.ops) {
      const i = g++;
      const pieces = i === p && cut !== undefined ? piecesOf(o.text) : undefined;
      if (o.sign === "-") {
        if (pieces) addAll(out, pieces, cut ?? 0, pieces.length);
        else if (i >= p) out.push(lines[pos] ?? "");
        pos++;
      } else if (pieces) addAll(added, pieces, 0, cut ?? 0);
      else if (i < p) added.push(o.text);
    }
    addAll(out, added, 0, added.length);
  }
  addAll(out, lines, pos, lines.length);
  return out.join("");
}

/** Add `from[a..b)` to `out` one by one (a spread into push breaks on a long file, #284).
 * @param {string[]} out @param {string[]} from @param {number} a @param {number} b */
function addAll(out, from, a, b) {
  for (let i = a; i < Math.min(b, from.length); i++) out.push(/** @type {string} */ (from[i]));
}

/** A file section's "not text" line, and its blobs line. */
const DIFFER = /^Binary files .* differ$/m;
const INDEX = /^index ([0-9a-f]+)\.\.([0-9a-f]+)(.*)$/m;

/** A not-text file of the whole diff: its path, its "differ" line and its "index" line.
 * @typedef {{ name: string, differ: string, index: string }} NotText */

/** The not-text files of the whole diff (decided once, there), by their `diff --git` line.
 * @param {Plan} plan @returns {Map<string, NotText>} */
function notText(plan) {
  /** @type {Map<string, NotText>} */ const m = new Map();
  parseDiff(plan.full).forEach((f, i) => {
    const differ = DIFFER.exec(f.text)?.[0];
    if (differ && !f.hunks.length) m.set(f.head, { name: plan.names[i] ?? "", differ, index: INDEX.exec(f.text)?.[0] ?? "" }); // prettier-ignore
  });
  return m;
}

/** Whether two "index" lines name the same two blobs (each shortened to any length) and mode.
 * @param {string} a @param {string} b */
function sameIndex(a, b) {
  const [x, y] = [INDEX.exec(a), INDEX.exec(b)];
  const same = /** @param {string} [p] @param {string} [q] */ (p = "", q = "") => p !== "" && q !== "" && (p.startsWith(q) || q.startsWith(p)); // prettier-ignore
  return Boolean(x && y && same(x[1], y[1]) && same(x[2], y[2]) && x[3] === y[3]);
}

/** The file sections of a diff's bytes, each from its `diff --git` line. @param {Buffer} bytes */
function sections(bytes) {
  const mark = Buffer.from("\ndiff --git ");
  /** @type {Buffer[]} */ const out = [];
  let start = 0;
  for (let at = bytes.indexOf(mark); at >= 0; at = bytes.indexOf(mark, at + 1)) {
    out.push(bytes.subarray(start, at + 1));
    start = at + 1;
  }
  if (start < bytes.length) out.push(bytes.subarray(start));
  return out;
}

/** Set file `name` in the clone's index as the commit has it (or remove it).
 * @param {CloneGit} git @param {Plan} plan @param {string} name */
function setBlob(git, plan, name) {
  const row = git(["--literal-pathspecs", "ls-tree", plan.commit, "--", name], "git ls-tree");
  const m = /^(\d+) blob ([0-9a-f]+)\t/.exec(row);
  if (m)
    git(["update-index", "--add", "--cacheinfo", `${m[1]},${m[2]},${name}`], "git update-index"); // prettier-ignore
  else git(["update-index", "--force-remove", "--", name], "git update-index");
}

/** What applying the links needs: the plan, the patch file, the not-text files, the ones a
 * finished part showed, and the link's name in a reason.
 * @typedef {{ plan: Plan, file: string, bin: Map<string, NotText>, shown: Set<string>, name: string }} Rebuild */

/** Apply link `l` to the clone's index: the bytes git gives for its two temp commits, which must
 * read as `seen.text` (what was shown or checked); a not-text section only when the whole diff has
 * it so, with the same "differ" and "index" lines, and then from the commit. "" or why not.
 * @param {CloneGit} git @param {Rebuild} r @param {Link} l
 * @param {{ text: string, context: number }} seen @returns {string} */
function applyLink(git, r, l, seen) {
  git([r.plan.attr, ...DIFF, `--unified=${seen.context}`, `--output=${r.file}`, l.before, l.after], "git diff of a part"); // prettier-ignore
  const bytes = readFileSync(r.file);
  if (bytes.toString("utf8") !== seen.text) return `${r.name} is not the diff of its temp commits`;
  /** @type {Buffer[]} */ const text = [];
  for (const sec of sections(bytes)) {
    const s = sec.toString("utf8");
    const head = s.slice(0, s.indexOf("\n"));
    const differ = DIFFER.exec(s)?.[0];
    const b = r.bin.get(head);
    if (!differ) text.push(sec);
    else if (!b)
      return `${r.name} shows ${head.slice("diff --git ".length)} only as not text, and it is text`; // prettier-ignore
    else if (b.differ !== differ || !sameIndex(INDEX.exec(s)?.[0] ?? "", b.index))
      return `${r.name} does not show the change of ${b.name}`; // prettier-ignore
    else {
      setBlob(git, r.plan, b.name);
      r.shown.add(head);
    }
  }
  if (!text.length) return "";
  writeFileSync(r.file, Buffer.concat(text));
  try {
    git(["-c", "apply.ignoreWhitespace=no", "apply", "--cached", "--whitespace=nowarn", ...(seen.context ? [] : ["--unidiff-zero"]), r.file], "git apply of a part"); // prettier-ignore
  } catch {
    return `${r.name} does not apply after the parts before it`;
  }
  return "";
}

/** "" when the finished parts rebuild the commit (#297): from the merge base, in the clone's index,
 * each link of the chain is applied in order (applyLink), every part must be in `finished`, every
 * not-text file of the whole diff must be shown by a finished part, and the result must be the
 * commit's tree. Else what is missing (a part or a file, never a line's text).
 * @param {CloneGit} git @param {Plan} plan @param {number[]} finished the finished parts' indexes
 * @returns {string} */
export function uncovered(git, plan, finished) {
  /** @type {Rebuild} */
  const r = { plan, file: path.join(plan.cloneDir, ".git", "xenomoon-part.patch"), bin: notText(plan), shown: new Set(), name: "" }; // prettier-ignore
  git(["read-tree", plan.base], "git read-tree of the merge base");
  for (const l of plan.chain) {
    const part = l.part === undefined ? undefined : plan.parts[l.part];
    r.name = l.part === undefined ? "a step of a long line" : `part ${l.part + 1} of ${plan.parts.length}`; // prettier-ignore
    if (l.part !== undefined && (!part || !finished.includes(l.part))) return `${r.name} did not finish`; // prettier-ignore
    const why = applyLink(git, r, l, part ?? { text: l.step ?? "", context: 0 });
    if (why) return why;
  }
  for (const [head] of r.bin) if (!r.shown.has(head)) return `the file ${head.slice("diff --git ".length)} is in no finished part`; // prettier-ignore
  const tree = git(["write-tree"], "git write-tree").trim();
  if (tree === git(["rev-parse", `${plan.commit}^{tree}`], "git rev-parse").trim()) return "";
  const off = git(["diff", "--cached", "--no-renames", "--name-only", "-z", plan.commit], "git diff of the rebuilt change").split("\0").find(Boolean); // prettier-ignore
  return `the finished parts do not rebuild the change: ${off ?? "a file"} differs`;
}

/** What making the parts needs. @typedef {{ git: CloneGit, cloneDir: string, commit: string,
 *   base: string, files: FileDiff[], names: string[], attr: string }} Setup */

/** Set file `i` in the clone's work folder and index to `at`: all its changed lines applied is the
 * reviewed commit's file (or its deletion), as git has it. A write that is not a step gives the
 * file the commit's mode (#284), so a mode change is in a reviewed part, never in a step.
 * @param {Setup} s @param {number} i @param {At} at @param {boolean} step */
function setFile(s, i, at, step) {
  const f = /** @type {FileDiff} */ (s.files[i]);
  const name = s.names[i] ?? "";
  const lit = ["--literal-pathspecs"];
  const whole = at.to === f.ops && at.cut === undefined;
  if (whole && f.gone) return void s.git([...lit, "rm", "--quiet", "-f", "--ignore-unmatch", "--", name], "git rm"); // prettier-ignore
  if (whole) return void s.git([...lit, "checkout", s.commit, "--", name], "git checkout of a file"); // prettier-ignore
  const old = /^new file mode/m.test(f.text)
    ? ""
    : s.git(["show", `${s.base}:${name}`], "git show");
  const file = path.join(s.cloneDir, name);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, partial(old, f, at.to, at.cut));
  const mode = step ? "" : s.git([...lit, "ls-tree", s.commit, "--", name], "git ls-tree").split(" ")[0]; // prettier-ignore
  if (mode === "100755" || mode === "100644") chmodSync(file, mode === "100755" ? 0o755 : 0o644);
  s.git([...lit, "add", "-f", "--", name], "git add");
  if (mode === "100755" || mode === "100644") s.git([...lit, "update-index", `--chmod=${mode === "100755" ? "+" : "-"}x`, "--", name], "git update-index"); // prettier-ignore
}

/** Apply `group` to `done`, set its files, and make its temp commit (number `n`).
 * @param {Setup} s @param {At[]} done @param {Unit[]} group @param {number} n
 * @returns {string} the temp commit */
function commitGroup(s, done, group, n) {
  for (const u of group) done[u.file] = { to: u.to, cut: u.cut };
  const step = Boolean(group[0]?.step);
  for (const i of new Set(group.map((u) => u.file))) setFile(s, i, done[i] ?? { to: 0, cut: undefined }, step); // prettier-ignore
  s.git([...TEMP_ID, "commit", "--quiet", "--no-verify", "--allow-empty", "-m", `security review part ${n}`], "git commit of a part"); // prettier-ignore
  return s.git(["rev-parse", "HEAD"], "git rev-parse").trim();
}

/** The diff of a part with the most context lines (3 down to 0; 3 only for a group that can still
 * be cut) that fits MAX_PART; undefined when none does.
 * @param {Setup} s @param {string} before @param {string} after @param {boolean} cuttable */
function showPart(s, before, after, cuttable) {
  for (const context of cuttable ? [3] : [3, 2, 1, 0]) {
    const text = s.git([s.attr, ...DIFF, `--unified=${context}`, before, after], "git diff of a part"); // prettier-ignore
    if (text.length <= MAX_PART) return { text, context };
  }
  return undefined;
}

/** A line before the first hunk of a step's diff that only names the file and its blobs; any other
 * (a mode, a new or deleted file, a rename, a binary mark) is a change a step may not carry. */
const STEP_HEAD = /^(?:diff --git |index |--- |\+\+\+ |@@ )/;

/** The changed lines of a step's diff `text` when it is file `head` alone and every line before its
 * first hunk is a STEP_HEAD line; else undefined. @param {string} text @param {string} head */
function stepOps(text, head) {
  const lines = text.split("\n");
  const end = lines.findIndex((l) => l.startsWith("@@ "));
  const heads = lines.slice(0, end < 0 ? lines.length : end).every((l) => l === "" || STEP_HEAD.test(l)); // prettier-ignore
  const d = parseDiff(text);
  return heads && d.length === 1 && d[0]?.head === head ? d[0].hunks.flatMap((h) => h.ops) : undefined; // prettier-ignore
}

/** The check of a step (never reviewed): its whole diff is, in file `u.file` only, the long line
 * removed and its pieces added (split), or its pieces removed and the line added (join), with no
 * mode or path change. THROWS otherwise. @param {Setup} s @param {Unit} u @param {string} before
 * @param {string} after @returns {{ line: LongLine, text: string }} the line and the step's diff */
function checkStep(s, u, before, after) {
  const f = /** @type {FileDiff} */ (s.files[u.file]);
  const o = f.hunks.flatMap((h) => h.ops)[u.step === "join" ? u.to - 1 : u.to];
  const text = s.git([s.attr, ...DIFF, "--unified=0", before, after], "git diff of a long line");
  const ops = stepOps(text, f.head);
  const pieces = piecesOf(o?.text ?? "");
  const [one, many] = u.step === "join" ? ["+", "-"] : ["-", "+"];
  /** @param {string | undefined} sign */
  const texts = (sign) => JSON.stringify((ops ?? []).filter((x) => x.sign === sign).map((x) => x.text)); // prettier-ignore
  const ok = o && ops && texts(one) === JSON.stringify([o.text]) && texts(many) === JSON.stringify(pieces); // prettier-ignore
  if (!o || !ok) throw new Error(`a line of ${s.names[u.file] ?? "a file"} over ${PIECE} characters could not be shown in pieces`); // prettier-ignore
  return { line: { head: f.head, sign: o.sign, text: o.text, pieces }, text };
}

/** The empty tree of the clone, in its hash (SHA-1 or SHA-256). @param {CloneGit} git */
export const emptyTree = (git) => git(["hash-object", "-w", "-t", "tree", "--stdin"], "git hash-object of the empty tree").trim(); // prettier-ignore

/** The flag that makes a diff ignore the change's own .gitattributes (#297): attributes are read
 * from the empty tree, so whether a file is text is decided by its content alone.
 * @param {CloneGit} git */
export const attrSource = (git) => `--attr-source=${emptyTree(git)}`;

/** The parts of the change `base`..`commit`, as temp commits made in the clone (its work folder is
 * left at the last one), the full diff, the long lines shown in pieces (each step checked by
 * code), and the chain of parts and steps in order. THROWS with the reason when a piece cannot be
 * shown in MAX_PART characters, git fails, a long line's step is not what it must be, or the parts
 * do not add up to the commit. The saved groups (#345) are rebuilt first, the rest packed around
 * them. @param {CloneGit} git @param {string} cloneDir @param {string} base
 * @param {string} commit @param {import("./security-review.parts.reuse.js").SavedGroups} [saved]
 * @returns {Plan} */
export function buildParts(git, cloneDir, base, commit, saved = () => []) {
  const attr = attrSource(git);
  const full = git([attr, ...DIFF, "--unified=0", base, commit], "git diff");
  const names = git([attr, ...DIFF, "-z", "--name-only", base, commit], "git diff --name-only").split("\0").filter(Boolean); // prettier-ignore
  const files = parseDiff(full);
  if (names.length !== files.length) throw new Error("git diff and its file names do not match");
  const s = { git, cloneDir, commit, base, files, names, attr };
  git(["checkout", "--quiet", "--detach", "-f", base], "git checkout of the merge base");
  /** @type {At[]} */ const done = files.map(() => ({ to: 0, cut: undefined }));
  const units = cutUnits(files);
  const entries = unitEntries(units, files);
  const entryOf = new Map(units.map((u, i) => [u, entries[i] ?? null]));
  const queue = packAround(units, entries, saved, (rest) => pack(rest));
  /** @type {Part[]} */ const parts = [];
  /** @type {LongLine[]} */ const long = [];
  /** @type {Link[]} */ const chain = [];
  let prev = base;
  for (let group = queue.shift(); group; group = queue.shift()) {
    const was = [...done];
    const after = commitGroup(s, done, group, parts.length + 1);
    const first = group[0];
    if (first?.step) {
      const checked = checkStep(s, first, prev, after);
      long.push(checked.line);
      chain.push({ before: prev, after, step: checked.text });
      prev = after;
      continue;
    }
    const shown = showPart(s, prev, after, group.length > 1);
    if (shown) {
      chain.push({ before: prev, after, part: parts.length });
      const norm = keyText(git([attr, ...DIFF, `--unified=${shown.context}`, "--full-index", prev, after], "git diff of a part")); // prettier-ignore
      parts.push({ before: prev, after, ...shown, pieces: group.some((u) => u.piece), norm, group: groupPieces(group, entryOf) }); // prettier-ignore
      prev = after;
      continue;
    }
    git(["reset", "--quiet", "--hard", prev], "git reset");
    done.splice(0, done.length, ...was);
    if (group.length < 2 || !first) throw new Error(`one piece of ${names[first?.file ?? 0] ?? "a file"} is over ${MAX_PART} characters`); // prettier-ignore
    const half = Math.ceil(group.length / 2);
    queue.unshift(group.slice(0, half), group.slice(half));
  }
  const tree = /** @param {string} c */ (c) => git(["rev-parse", `${c}^{tree}`], "git rev-parse").trim(); // prettier-ignore
  if (tree(prev) !== tree(commit)) throw new Error("the parts do not add up to the change");
  return { full, parts, long, chain, base, commit, attr, names, cloneDir };
}
