// issuekit — the one place a verb's issue argument is read (#265 slice 2). `12` and `#12` reach the
// verb as typed, as before; a repo key `x#12` (ui/lib/issue-ref.js) is resolved here: its number
// goes to the verb, its home (the repo whose issue list holds it, from the workspace manifest) goes
// beside the flags (`setIssueHome`), never as `--repo`. Keys stay refused while MULTI_REPO_KEYS is off.
import { parseIssueRef, resolveIssue, MULTI_REPO_KEYS } from "../../lib/issue-ref.js";
import { projectRepos } from "../../lib/workspace.js";
import { str, findConfig, projectGithub, setIssueHome } from "./issuekit-lib.js";

/** @typedef {import("./issuekit-lib.js").Flags} Flags */
/** A verb's issue: `key` as the board holds it, `number` the digits the verb works with, `home` the
 * `owner/name` of the repo whose list holds it (null: a bare number, the issues repo as before).
 * @typedef {{ key: string, number: string, home: string | null }} VerbIssue */
/** `cwd`: where the project is read; `keysOn`: tests only, the switch's value (MULTI_REPO_KEYS).
 * @typedef {{ cwd?: string, keysOn?: boolean }} VerbIssueOpts */

/** The repos of a project whose repos keep their own issue lists: the workspace's children, or
 * none when the settings name one shared list (`github.issuesRepo`, kept as before).
 * @param {string} cwd */
function ownListRepos(cwd) {
  if (projectGithub(cwd, findConfig(cwd))?.issuesRepo) return [];
  return projectRepos(cwd);
}

/**
 * THE resolver of an issue argument (`12`, `#12`, `x#12`) for every issuekit verb. A repo key is
 * refused while the switch is off, outside a multi-repo project with own lists, for a repo with no
 * GitHub remote, and with a `--repo` other than its home. THROWS the refusal.
 * @param {string} raw @param {Flags} flags @param {VerbIssueOpts} [opts] @returns {VerbIssue}
 */
export function verbIssue(raw, flags, { cwd = process.cwd(), keysOn = MULTI_REPO_KEYS } = {}) {
  const ref = parseIssueRef(raw);
  const repos = ref?.repo && keysOn ? ownListRepos(cwd) : [];
  const r = resolveIssue(raw, { board: [], repos: repos.map((x) => x.name), keysOn });
  if (!r.ok || !ref) throw new Error(r.ok ? `issue "${raw}" is not an issue number` : r.error);
  if (!ref.repo) return { key: r.key, number: ref.number, home: null };
  const home = repos.find((x) => x.name === ref.repo)?.slug;
  if (!home)
    throw new Error(`issue "${ref.key}": repo "${ref.repo}" has no GitHub remote in the workspace manifest, so its issue list cannot be read.`); // prettier-ignore
  const flagRepo = str(flags.repo);
  if (flagRepo && flagRepo.toLowerCase() !== home.toLowerCase())
    throw new Error(`issue "${ref.key}" lives in ${home}; --repo ${flagRepo} names another repo; drop the flag.`); // prettier-ignore
  return { key: r.key, number: ref.number, home };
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

/**
 * The CLI's issue step, after the identity and before the verb: a repo key in the verb's issue
 * argument (or `--issue`) is resolved (`verbIssue`), the number put in its place and the home set
 * beside the flags; a key where a verb takes none is refused. A bare number is left as typed.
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
  if (at !== null && isKey(pos[at])) {
    found = verbIssue(String(pos[at]), flags, opts);
    pos[at] = found.number;
  }
  if (isKey(flags.issue)) {
    found = verbIssue(String(flags.issue), flags, opts);
    flags.issue = found.number;
  }
  if (found) setIssueHome(found.home, found.key);
  return found;
}
