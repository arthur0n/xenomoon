// Where the Publish check reads the issue at a workspace of 2+ repos (#265): ONCE, at its home
// list. A repo key `x#12` lives in the list of the child named `x`; a bare number where the children
// keep their own lists names no repo and stops (#283: no list is searched for it); children sharing
// one list read it as before #265. With own lists only the home child is read (`child`); with one
// shared list the other children give pull-request, main-commit and git facts.
import { parseIssueRef } from "../../../lib/issue-ref.js";
import { homeNotKnown } from "../../../lib/github-context.js";
import { json } from "../../cli/issue-landing.js";

/** @typedef {import("../../cli/issuekit-lib.js").VerbRepos} VerbRepos */
/** The issue's home: its list (the issues repo), the body read there (How far is in it), and the
 * home child's name (lower-case) when the children keep their own lists, else null.
 * @typedef {{ issues: string, body: unknown, child: string | null }} Home */
/** @typedef {{ ok: true, home: Home } | { ok: false, error: string }} HomeRead */

/** @param {unknown} e */
const why = (e) => (e instanceof Error ? e.message : String(e));

/** @param {string} error @returns {HomeRead} */
const refuse = (error) => ({ ok: false, error });

/** The issue lists to look in: the child named `repo` (a repo key), else every child, each list
 * once (children sharing one list); or why a child's repo cannot be read.
 * @param {string | null} repo @param {{ name: string, dir: string }[]} children
 * @param {(dir: string) => VerbRepos} reposOf @returns {{ name: string, slug: string }[] | string} */
function listsOf(repo, children, reposOf) {
  /** @type {{ name: string, slug: string }[]} */ const lists = [];
  for (const c of repo ? children.filter((x) => x.name.toLowerCase() === repo) : children)
    try {
      const slug = reposOf(c.dir).issues;
      if (!lists.some((l) => l.slug === slug)) lists.push({ name: c.name.toLowerCase(), slug });
    } catch (e) {
      return `cannot read the GitHub repo of ${c.name}: ${why(e)}`;
    }
  return lists;
}

/**
 * The home of issue `key` among `children`, and its body, read once. A list that cannot be read
 * refuses; so do a bare number where the children keep their own lists (homeNotKnown) and a key
 * whose repo is not a child.
 * @param {string} key `"x#12"` or `"12"` @param {{ name: string, dir: string }[]} children
 * @param {(dir: string) => VerbRepos} reposOf a child's repos (deadline-wrapped; THROWS)
 * @param {(a: string[]) => string} gh deadline-wrapped; THROWS
 * @returns {HomeRead}
 */
export function issueHome(key, children, reposOf, gh) {
  const ref = parseIssueRef(key);
  if (!ref) return refuse(`"${key}" is not an issue`);
  const lists = listsOf(ref.repo, children, reposOf);
  if (typeof lists === "string") return refuse(lists);
  if (ref.repo && !lists.length)
    return refuse(`issue ${ref.key} names repo "${ref.repo}", which is not one of this workspace's repos (${children.map((c) => c.name).join(", ")})`); // prettier-ignore
  const home = lists.length === 1 ? lists[0] : undefined;
  if (!home) return refuse(homeNotKnown(ref.number));
  const issues = home.slug;
  try {
    const read = /** @type {{ body?: unknown } | null} */ (
      json(gh(["issue", "view", ref.number, "-R", issues, "--json", "body"]))
    );
    return { ok: true, home: { issues, body: read?.body, child: ref.repo ? home.name : null } };
  } catch (e) {
    return refuse(`cannot read issue ${ref.repo ? ref.key : `#${ref.number}`} of ${issues}: ${why(e)}`); // prettier-ignore
  }
}
