// The issue lists of a multi-repo project read for one bare number (#265 slice 4): a new flow asked
// with `12` in a project whose repos keep their own lists gets its repo from the lists. Each list is
// read once, all under ONE deadline (publish-check.js budgetOf), through gh as the Publish check
// reads GitHub. N in exactly one list → `x#N`; in several (open or closed) → refused, naming them, so
// the agent asks the owner once; a list that cannot be read → refused.
import { run } from "../../cli/issuekit-lib.js";
import { json } from "../../cli/issue-landing.js";
import { budgetOf } from "./publish-check.js";
import { noRepoFound } from "../../../lib/workspace.js";

/** A repo of the project with its own issue list: its name (the key prefix) and `owner/name`
 * (null: no source of the one order, workspace.js repoInOrder, names one). @typedef {{ name: string, slug: string | null }} ListRepo */
/** The state of issue `number` in the list of `slug` ("OPEN", "CLOSED"), null when that list holds
 * no such issue; THROWS when the list cannot be read. `slice`: the read's time left (ms).
 * @typedef {(slug: string, number: string, slice: () => number) => string | null} IssueIn */
/** `issueIn`: tests only, the read of one list; `run` / `now`: the runner and clock (PublishDeps').
 * @typedef {{ issueIn?: IssueIn, run?: typeof run, now?: () => number }} ListDeps */
/** @typedef {{ key: string } | { error: string }} IssueHome */

/** gh's answer for a number no issue (nor pull request) of the repo has. */
const ABSENT = /could not resolve to an issue/i;

/** The default IssueIn: `gh issue view N -R <slug> --json state,url`. A number that is a pull
 * request reads as no issue. @param {typeof run} exec @returns {IssueIn} */
export const ghIssueIn = (exec) => (slug, number, slice) => {
  const args = ["issue", "view", number, "-R", slug, "--json", "state,url"];
  const r = exec("gh", args, { allowFail: true, timeout: slice() });
  if (r.status !== 0) {
    if (ABSENT.test(r.err)) return null;
    throw new Error(r.err || `gh exited ${r.status}`);
  }
  const read = /** @type {{ state?: unknown, url?: unknown } | null} */ (json(r.out));
  if (typeof read?.url === "string" && /\/pull\/\d+\/?$/.test(read.url)) return null;
  if (typeof read?.state !== "string" || !read.state) throw new Error("gh gave no issue state");
  return read.state;
};

/** @param {unknown} e */
const message = (e) => (e instanceof Error ? e.message : String(e));

/** One repo's list read: its state of the issue (null: not in it), or why it was not read.
 * @param {string} slug @param {(slug: string) => string | null} read
 * @returns {{ state: string | null } | { error: string }} */
function readList(slug, read) {
  try {
    return { state: read(slug) };
  } catch (e) {
    return { error: message(e) };
  }
}

/**
 * The key of bare issue `number` in a project whose `repos` keep their own lists: each list read
 * once, one deadline for all. Found in exactly one → `{ key: "x#N" }`; else `{ error }` (in several,
 * open or closed, naming each; in none; a list not read).
 * @param {string} number canonical digits @param {ListRepo[]} repos @param {ListDeps} [deps]
 * @returns {IssueHome}
 */
export function findIssueHome(number, repos, deps = {}) {
  const { wrap } = budgetOf(deps.now ?? Date.now);
  const issueIn = deps.issueIn ?? ghIssueIn(deps.run ?? run);
  const read = wrap((/** @type {string} */ slug, slice) => issueIn(slug, number, slice));
  const askKey = `send the key, e.g. "${repos[0]?.name}#${number}"`;
  /** @type {{ key: string, state: string }[]} */
  const found = [];
  for (const r of repos) {
    // No source of the one order (workspace.js repoInOrder) names its GitHub repo: one message.
    if (!r.slug) return { error: `issue #${number}: ${noRepoFound(r.name)}` };
    const got = readList(r.slug, read);
    if ("error" in got)
      return {
        error: `issue #${number}: the issue list of repo ${r.name} (${r.slug}) could not be read (${got.error}), so its repo is not known. Ask again, or ${askKey}.`,
      };
    if (got.state) found.push({ key: `${r.name}#${number}`, state: got.state.toLowerCase() });
  }
  const only = found.length === 1 ? found[0] : undefined;
  if (only) return { key: only.key };
  if (!found.length)
    return {
      error: `issue #${number} is in none of the issue lists of this project's repos (${repos.map((r) => r.name).join(", ")}). Check the number, or ${askKey}.`,
    };
  const names = found.map((f) => `${f.key} (${f.state})`).join(", ");
  return {
    error: `issue #${number} is in ${found.length} issue lists: ${names}. Ask the owner once which repo is meant, then send that key, e.g. {op:"flow", issue:"${found[0]?.key}"}.`,
  };
}
