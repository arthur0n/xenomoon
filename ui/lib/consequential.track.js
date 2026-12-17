/** A hand-typed git command that would make a branch track (follow) a base branch (#197): the
 * editor's Push/Sync would then send the branch's commits straight into the base. Refused for every
 * agent by the hook and the server gate; `issuekit worktree <N>` makes an issue branch with no such
 * link. Segments come from the shell reader, the subcommand from `gitReadings`, the `git branch`
 * create reading from `branchWordsCreate`; the git facts (remotes, autoSetupMerge) are injected. */
import { readShell } from "./shell-read.js";
import { gitReadings } from "./consequential.worktree.js";
import { branchWordsCreate } from "./consequential.branch.js";
import { runGit } from "./framework-remote.js";

/** @typedef {import("./shell-read.js").Seg} Seg */
/** @typedef {{ bases: string[], remotes: string[], autoSetupMerge: string }} TrackFacts */

export const TRACK_BASE_DENY =
  "An issue branch never follows (tracks) a base branch such as develop or main: the editor's " +
  "Push/Sync would send its commits straight into the base. Use `issuekit worktree <N>` (N = the " +
  "issue number): it makes the issue's branch from the remote base with no such link. A typed " +
  "branch create, `git branch -u` or `git branch -c` that would track a base is refused.";

/** Per subcommand: long options and short letters that take the next word as their value (git's
 * parse-options: a required value may be attached or the next word), and the state key a word sets. */
const SPEC = /** @type {Record<string, { valued: string[], keys: Record<string, string> }>} */ ({
  branch: {
    valued: ["set-upstream-to", "sort", "format", "u"],
    keys: { t: "track", track: "track", "no-track": "no-track", u: "upstream", "set-upstream-to": "upstream", c: "copy", C: "copy", copy: "copy" }, // prettier-ignore
  },
  switch: {
    valued: ["create", "force-create", "orphan", "conflict", "c", "C"],
    keys: { t: "track", track: "track", "no-track": "no-track", c: "new", C: "new", create: "new", "force-create": "new" }, // prettier-ignore
  },
  checkout: {
    valued: ["orphan", "conflict", "pathspec-from-file", "b", "B"],
    keys: { t: "track", track: "track", "no-track": "no-track", b: "new", B: "new" },
  },
});

/** The words after the subcommand, read into options (in order) and positionals. `-t` and
 * `--track` take only an attached value (`--track=inherit`), as in git.
 * @param {string[]} words @param {{ valued: string[], keys: Record<string, string> }} spec */
function readWords(words, spec) {
  /** @type {[string, string][]} */ const opts = [];
  /** @type {string[]} */ const pos = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i] ?? "";
    if (w === "--") {
      pos.push(...words.slice(i + 1));
      break;
    }
    if (w.startsWith("--")) {
      const [name = "", attached] = w.slice(2).split("=", 2);
      const value = attached ?? (spec.valued.includes(name) ? (words[++i] ?? "") : "");
      opts.push([spec.keys[name] ?? name, value]);
    } else if (w.startsWith("-") && w.length > 1) {
      if (readShort(w, words[i + 1], spec, opts)) i++;
    } else pos.push(w);
  }
  return { opts, pos };
}

/** Read one short group (`-fc`, `-bname`) into `opts`; true when its value is the next word.
 * @param {string} w @param {string | undefined} next
 * @param {{ valued: string[], keys: Record<string, string> }} spec @param {[string, string][]} opts */
function readShort(w, next, spec, opts) {
  for (let k = 1; k < w.length; k++) {
    const letter = w[k] ?? "";
    if (spec.valued.includes(letter)) {
      const attached = w.slice(k + 1);
      opts.push([spec.keys[letter] ?? letter, attached || (next ?? "")]);
      return !attached;
    }
    opts.push([spec.keys[letter] ?? letter, ""]);
    if (letter === "t") return false; // `-tinherit`: the rest is t's value
  }
  return false;
}

/** The base a ref names (`develop`, `refs/heads/develop`, `<remote>/develop`,
 * `refs/remotes/<remote>/develop`), with whether it names it on a remote; null when none.
 * @param {string} ref @param {TrackFacts} f @returns {{ base: string, remote: boolean } | null} */
function baseOf(ref, f) {
  for (const base of f.bases) {
    if (ref === base || ref === `refs/heads/${base}`) return { base, remote: false };
    for (const r of f.remotes)
      for (const p of [`${r}/`, `remotes/${r}/`, `refs/remotes/${r}/`])
        if (ref === `${p}${base}`) return { base, remote: true };
  }
  return null;
}

/** Does creating `name` from `start` make it track a base? `track` is the last of
 * `-t/--track` (true) and `--no-track` (false), undefined when neither is given.
 * @param {string} name @param {string} start @param {boolean | undefined} track @param {TrackFacts} f */
function createTracksBase(name, start, track, f) {
  if (!name || f.bases.includes(name) || track === false) return false;
  const b = baseOf(start, f);
  if (!b) return false;
  return b.remote || track === true || ["always", "inherit"].includes(f.autoSetupMerge);
}

/** The last of `track` / `no-track` in `opts`. @param {[string, string][]} opts */
function trackOf(opts) {
  const last = opts.filter(([k]) => k === "track" || k === "no-track").pop();
  return last ? last[0] === "track" : undefined;
}

/** Does `git branch <words>` set a base upstream, copy a base, or create a branch tracking one?
 * @param {string[]} words @param {TrackFacts} f */
function branchTracksBase(words, f) {
  const spec = SPEC.branch;
  if (!spec) return false;
  const { opts, pos } = readWords(words, spec);
  const up = opts.filter(([k]) => k === "upstream").pop();
  if (up) {
    const b = baseOf(up[1], f);
    return b !== null && pos[0] !== b.base;
  }
  if (opts.some(([k]) => k === "copy")) return pos.length > 1 && baseOf(pos[0] ?? "", f) !== null;
  return branchWordsCreate(words) && createTracksBase(pos[0] ?? "", pos[1] ?? "", trackOf(opts), f);
}

/** Does one git reading (from its subcommand on) make a branch track a base?
 * @param {string[]} a @param {TrackFacts} f @returns {boolean} */
export function tracksBase(a, f) {
  const [sub = "", ...words] = a;
  if (sub === "branch") return branchTracksBase(words, f);
  const spec = SPEC[sub];
  if (!spec) return false;
  const { opts, pos } = readWords(words, spec);
  const made = opts.filter(([k]) => k === "new").pop();
  return made ? createTracksBase(made[1], pos[0] ?? "", trackOf(opts), f) : false;
}

/** Might this reading make a branch track anything (the git facts are read only then)?
 * @param {string[]} a */
const branchShaped = (a) => ["branch", "switch", "checkout"].includes(a[0] ?? "");

/** Does any segment make a branch track a base? `facts` is called at most once, and only when a
 * segment runs `git branch|switch|checkout`. @param {Seg[]} segs @param {() => TrackFacts} facts */
export function trackBaseIn(segs, facts) {
  const readings = segs.flatMap((seg) => gitReadings(seg)).filter(branchShaped);
  if (!readings.length) return false;
  const f = facts();
  return readings.some((a) => tracksBase(a, f));
}

/** The git facts of the repo at `dir`: the bases (the way of working's main and develop, plus
 * main, master, develop), the remotes (`origin` always among them) and `branch.autoSetupMerge`.
 * @param {string} dir @param {string[]} wayBases @param {import("./framework-remote.js").GitRunner} [run]
 * @returns {TrackFacts} */
export function trackFactsAt(dir, wayBases, run = runGit) {
  const remotes = run(dir, ["remote"]);
  const auto = run(dir, ["config", "--get", "branch.autoSetupMerge"]);
  const listed = remotes.status === 0 ? remotes.stdout.split("\n").map((s) => s.trim()) : [];
  return {
    bases: [...new Set([...wayBases.filter(Boolean), "main", "master", "develop"])],
    remotes: [...new Set(["origin", ...listed.filter(Boolean)])],
    autoSetupMerge: auto.status === 0 ? auto.stdout.trim().toLowerCase() : "",
  };
}

/** The refusal of `cmd` run in `dir`, or null. A command the reader cannot read is refused by the
 * gates' own read before this runs, so it is null here. @param {string} cmd @param {string} dir
 * @param {string[]} wayBases @param {import("./framework-remote.js").GitRunner} [run] */
export function trackBaseDeny(cmd, dir, wayBases, run = runGit) {
  const r = readShell(cmd);
  if (r.unreadable) return null;
  return trackBaseIn([...r.segs, ...r.subst], () => trackFactsAt(dir, wayBases, run))
    ? TRACK_BASE_DENY
    : null;
}
