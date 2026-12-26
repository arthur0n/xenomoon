// issuekit — the one place a verb's issue argument is read (#265 slice 2). `12` and `#12` reach the
// verb as typed, as before; a repo key `x#12` (ui/lib/issue-ref.js) is resolved here: its number
// goes to the verb, its home (the repo whose issue list holds it, from the workspace manifest) goes
// beside the flags (`setIssueHome`), never as `--repo`. In a multi-repo project a bare number whose
// one open flow on the board is `x#12` is that key (slice 4). Keys stay refused while MULTI_REPO_KEYS is off (resolveIssue).
import { parseIssueRef, resolveIssue } from "../../lib/issue-ref.js";
import { homeOfKey, ownListRepos } from "../../lib/github-context.js";
import { readProjectBoard } from "../../lib/board-read.js";
import { resolveProjectDir } from "../../lib/project-settings.js";
import { str, setIssueHome } from "./issuekit-lib.js";

/** @typedef {import("./issuekit-lib.js").Flags} Flags */
/** A verb's issue: `key` as the board holds it, `number` the digits the verb works with, `home` the
 * `owner/name` of the repo whose list holds it (null: a bare number, the issues repo as before).
 * @typedef {{ key: string, number: string, home: string | null }} VerbIssue */
/** `cwd`: where the project is read.
 * @typedef {{ cwd?: string }} VerbIssueOpts */

/** The project's board as the server keeps it (board-read.js `readProjectBoard`, from the project
 * of `cwd`, a worktree mapped to its main checkout's: `resolveProjectDir`); none when it cannot be
 * read. @param {string} cwd */
function projectBoard(cwd) {
  try {
    return readProjectBoard(resolveProjectDir(cwd) || cwd);
  } catch {
    return [];
  }
}

/**
 * THE resolver of an issue argument (`12`, `#12`, `x#12`) for every issuekit verb. A repo key is
 * refused while the switch is off, outside a multi-repo project with own lists, for a repo with no
 * GitHub remote, and with a `--repo` other than its home. A bare number in a multi-repo project
 * with own lists is read against the board first (`resolveIssue`): the open flow with exactly that
 * key wins, else the one open flow with that number (`x#12` → its home); two → refused, naming
 * them. A one-repo project reads no board. THROWS the refusal.
 * @param {string} raw @param {Flags} flags @param {VerbIssueOpts} [opts] @returns {VerbIssue}
 */
export function verbIssue(raw, flags, { cwd = process.cwd() } = {}) {
  const ref = parseIssueRef(raw);
  const repos = ref ? ownListRepos(cwd) : [];
  const board = ref && !ref.repo && repos.length > 1 ? projectBoard(cwd) : [];
  const r = resolveIssue(raw, { board, repos: repos.map((x) => x.name) });
  if (!r.ok || !ref) throw new Error(r.ok ? `issue "${raw}" is not an issue number` : r.error);
  const got = parseIssueRef(r.key);
  if (!got?.repo) return { key: r.key, number: ref.number, home: null };
  return { key: r.key, number: got.number, home: keyedHome(got, repos, flags) };
}

/** The home of a resolved repo key: its repo's GitHub `owner/name`. THROWS for a repo with no
 * GitHub remote, and for a `--repo` other than the home.
 * @param {import("../../lib/issue-ref.js").IssueRef} got @param {{ name: string, slug: string | null }[]} repos
 * @param {Flags} flags @returns {string} */
function keyedHome(got, repos, flags) {
  const home = repos.find((x) => x.name === got.repo)?.slug;
  if (!home)
    throw new Error(`issue "${got.key}": repo "${got.repo}" has no GitHub remote in the workspace manifest, so its issue list cannot be read.`); // prettier-ignore
  const flagRepo = str(flags.repo);
  if (flagRepo && flagRepo.toLowerCase() !== home.toLowerCase())
    throw new Error(`issue "${got.key}" lives in ${home}; --repo ${flagRepo} names another repo; drop the flag.`); // prettier-ignore
  return home;
}

/** The verbs that take no issue key: their number is a pull request, an index issue, a search
 * term or none. `pr update|merge|retarget` are judged by `issueArgAt`. */
const NO_KEY_VERBS = new Set(["search", "new", "finding"]);

/** Where a verb's issue argument sits in `pos`: an index, null (it takes none), or "no-key" (its
 * words may hold no repo key). @param {string} verb @param {string[]} pos
 * @returns {number | null | "no-key"} */
function issueArgAt(verb, pos) {
  const [a = ""] = pos;
  if (NO_KEY_VERBS.has(verb)) return "no-key";
  if (verb === "pr") return /^(update|merge|retarget)$/.test(a) ? "no-key" : 0;
  if (verb === "branch") return a === "update" ? 1 : /^(sync|contained)$/.test(a) ? null : 0;
  const atFirst = ["commit", "attempt", "resolve", "show", "record", "patch", "close", "worktree", "deploy-check"]; // prettier-ignore
  return atFirst.includes(verb) ? 0 : null;
}

/** @param {unknown} v */
const isKey = (v) => typeof v === "string" && Boolean(parseIssueRef(v)?.repo);
/** @param {unknown} v */
const isIssue = (v) => (typeof v === "string" || typeof v === "number") && parseIssueRef(v) !== null; // prettier-ignore

/** The home (`owner/name`) of repo key `key` (`x#12`) in the workspace of `cwd`; null for a bare
 * number, or a repo the workspace does not list or that has no GitHub remote.
 * @param {string} key @param {string} [cwd] @returns {string | null} */
export const keyHome = (key, cwd = process.cwd()) => homeOfKey(key, cwd);

/** Where a cited issue is read (#265): a number at `repo` (the issues repo) as given; a repo key
 * `x#N` at its home (keyHome) with its number, `at` null when it has none.
 * @param {string} repo @param {string} num @param {string} [cwd]
 * @returns {{ at: string | null, n: string }} */
export function issueAt(repo, num, cwd) {
  const ref = parseIssueRef(num);
  return ref?.repo ? { at: keyHome(ref.key, cwd), n: ref.number } : { at: repo, n: num };
}

/**
 * The CLI's issue step, after the identity and before the verb: the verb's issue argument (or
 * `--issue`) is resolved (`verbIssue`); when it names a repo key (`x#12`, typed or the one open flow
 * a bare number finds) the number is put in its place and the home set beside the flags; a key
 * where a verb takes none is refused. A bare number that stays bare is left as typed.
 * Returns the verb's issue when it was a key, else null.
 * @param {string} verb @param {string[]} pos @param {Flags} flags @param {VerbIssueOpts} [opts]
 * @returns {VerbIssue | null}
 */
export function enterVerbIssue(verb, pos, flags, opts) {
  setIssueHome(null);
  const at = issueArgAt(verb, pos);
  if (at === "no-key") {
    const key = [...pos, flags.issue].find(isKey);
    if (key) {
      const what = verb === "pr" ? `issuekit pr ${pos[0]} takes a pull request number` : `issuekit ${verb} takes no issue`; // prettier-ignore
      throw new Error(`${what}: "${key}" is an issue key; send the number alone.`);
    }
    return null;
  }
  /** @type {VerbIssue | null} */
  let found = null;
  if (at !== null && isIssue(pos[at])) {
    const got = verbIssue(String(pos[at]), flags, opts);
    if (got.home) [found, pos[at]] = [got, got.number];
  }
  if (isIssue(flags.issue)) {
    const got = verbIssue(String(flags.issue), flags, opts);
    if (got.home) [found, flags.issue] = [got, got.number];
  }
  if (found) setIssueHome(found.home, found.key);
  return found;
}
