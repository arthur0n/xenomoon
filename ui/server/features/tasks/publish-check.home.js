// Where the Publish check reads the issue at a workspace of 2+ repos (#265): ONCE, at its home
// list. A repo key `x#12` lives in the list of the child named `x`; a bare number in the one list
// that has it, found by the same list read as a new flow's (issue-lists.js findIssueHome); children
// sharing one list read it as before #265. The other children give only pull-request, main-commit
// and git facts.
import { parseIssueRef } from "../../../lib/issue-ref.js";
import { json } from "../../cli/issue-landing.js";
import { findIssueHome, ghIssueIn } from "./issue-lists.js";

/** @typedef {import("../../cli/issuekit-lib.js").VerbRepos} VerbRepos */
/** The issue's home: its list (the issues repo) and the body read there (How far is in it).
 * @typedef {{ issues: string, body: unknown }} Home */
/** @typedef {{ ok: true, home: Home } | { ok: false, error: string }} HomeRead */

/** @param {unknown} e */
const why = (e) => (e instanceof Error ? e.message : String(e));

/** @param {string} error @returns {HomeRead} */
const refuse = (error) => ({ ok: false, error });

/** The check's gh (THROWS) as the runner ghIssueIn takes (a failure → status 1 with its words).
 * @param {(a: string[]) => string} gh @returns {import("../../cli/issuekit-lib.js").run} */
const asRun = (gh) =>
  /** @type {import("../../cli/issuekit-lib.js").run} */ (
    /** @type {unknown} */ (
      (/** @type {string} */ _cmd, /** @type {string[]} */ args) => {
        try {
          return { status: 0, out: gh(args), err: "" };
        } catch (e) {
          return { status: 1, out: "", err: why(e) };
        }
      }
    )
  );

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
 * refuses; so do a bare number in no list or in several (open or closed), and a key whose repo is
 * not a child.
 * @param {string} key `"x#12"` or `"12"` @param {{ name: string, dir: string }[]} children
 * @param {(dir: string) => VerbRepos} reposOf a child's repos (deadline-wrapped; THROWS)
 * @param {(a: string[]) => string} gh deadline-wrapped; THROWS
 * @param {{ now?: () => number }} [deps] @returns {HomeRead}
 */
export function issueHome(key, children, reposOf, gh, deps = {}) {
  const ref = parseIssueRef(key);
  if (!ref) return refuse(`"${key}" is not an issue`);
  const lists = listsOf(ref.repo, children, reposOf);
  if (typeof lists === "string") return refuse(lists);
  if (ref.repo && !lists.length)
    return refuse(`issue ${ref.key} names repo "${ref.repo}", which is not one of this workspace's repos (${children.map((c) => c.name).join(", ")})`); // prettier-ignore
  let home = lists.length === 1 ? lists[0] : undefined;
  if (!home) {
    const found = findIssueHome(ref.number, lists, { issueIn: ghIssueIn(asRun(gh)), now: deps.now }); // prettier-ignore
    if ("error" in found) return refuse(found.error);
    home = lists.find((l) => `${l.name}#${ref.number}` === found.key);
  }
  if (!home) return refuse(`the issue list of ${ref.key} is not known`);
  const issues = home.slug;
  try {
    const read = /** @type {{ body?: unknown } | null} */ (
      json(gh(["issue", "view", ref.number, "-R", issues, "--json", "body"]))
    );
    return { ok: true, home: { issues, body: read?.body } };
  } catch (e) {
    return refuse(`cannot read issue ${ref.repo ? ref.key : `#${ref.number}`} of ${issues}: ${why(e)}`); // prettier-ignore
  }
}
