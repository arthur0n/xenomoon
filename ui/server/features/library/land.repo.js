// Which change folder each stored client record of an issue lands in (#198): the folder of the repo
// the record names (`repo`, a workspace child), else the only repo that holds a change folder. A
// record naming no repo while two repos hold one, an unknown repo, or a repo without a change
// folder is refused by its own line: nothing guesses. Land-list entries are keyed by repo + id.
import { existsSync } from "node:fs";
import path from "node:path";

/** @typedef {import("./change-folder.js").RepoFolder} RepoFolder */
/** @typedef {import("./land.js").LandRecord} LandRecord */
/** @typedef {import("../../../lib/types.js").LandedEntry} LandedEntry */
/** `name`: the repo (workspace child), null in a project without children.
 * @typedef {{ dir: string, name: string | null, records: LandRecord[] }} LandTarget */

/** The id of a land-list entry. @param {LandedEntry} e */
export const entryId = (e) => (typeof e === "string" ? e : e.id);

/** The repo of a land-list entry; null for an entry that names none (written before #198).
 * @param {LandedEntry} e */
export const entryRepo = (e) => (typeof e === "string" ? null : (e.repo ?? null));

/** One key per repo and record id: the same `kind/slug` in two repos is two entries.
 * @param {LandedEntry} e */
export const entryKey = (e) => `${entryRepo(e) ?? ""}\u0000${entryId(e)}`;

/** Whether entry `e` speaks for the repo `name`: always when either names no repo (a project
 * without children, or an entry written before #198, read in every repo as it was).
 * @param {LandedEntry} e @param {string | null} name */
export const entryIn = (e, name) => name === null || [null, name].includes(entryRepo(e));

/** The entries of `listed` for the repo `name`, those naming no repo first (so the repo's own
 * entry of an id wins). @param {LandedEntry[]} listed @param {string | null} name */
export const listedFor = (listed, name) => {
  const mine = listed.filter((e) => entryIn(e, name));
  return [...mine.filter((e) => entryRepo(e) === null), ...mine.filter((e) => entryRepo(e) !== null)]; // prettier-ignore
};

/** Entry `e` as land lists it for the repo `name` (a string entry stays as it is: no hash to keep).
 * @param {LandedEntry} e @param {string | null} name @returns {LandedEntry} */
export const stamped = (e, name) => (name && typeof e !== "string" ? { ...e, repo: name } : e);

/** The repos of `folders` as a list for a refusal line. @param {RepoFolder[]} folders */
const namesOf = (folders) => folders.map((f) => f.name ?? f.dir).join(", ");

/**
 * The folder record `r` lands in, or the refusal line. A repo named in a project without workspace
 * children (`name` null) is read as that one repo, as before #198.
 * @param {string} issue @param {LandRecord} r @param {RepoFolder[]} folders
 * @param {RepoFolder[]} found  the folders with a change folder
 * @returns {RepoFolder | string}
 */
function whereLands(issue, r, folders, found) {
  const named = folders.some((f) => f.name !== null);
  if (r.repo && named) {
    const f = folders.find((x) => x.name === r.repo);
    if (!f)
      return `${r.id} names the repo ${r.repo}, which is not a repo of this workspace (${namesOf(folders)}): store it again with one of them`; // prettier-ignore
    return f.dir ? f : `${r.id} names the repo ${r.repo}, which has no change folder for issue ${issue}: ${f.why}`; // prettier-ignore
  }
  if (found.length === 1) return /** @type {RepoFolder} */ (found[0]);
  if (!found.length) return `${r.id}: issue ${issue} has no change folder`;
  return `${r.id} names no repo, and issue ${issue} has a change folder in more than one repo (${namesOf(found)}): store it again with \`repo\`, one of them`; // prettier-ignore
}

/**
 * How many entries of `listed` name a file that is in none of the change folders the entry speaks
 * for (`entryIn`) and whose record is not stored there: land drops each and rebuilds its index. An
 * entry naming no repo is "stored" when any stored record has its id (as before #198); an entry
 * whose repo has no change folder now counts nowhere (land keeps it as it is).
 * @param {LandedEntry[]} listed @param {LandTarget[]} targets @param {string[]} roots  per target
 * @param {Set<string>} stored  the ids of every stored client record */
export function absentCount(listed, targets, roots, stored) {
  return listed.filter((e) => {
    const id = entryId(e);
    const at = targets.flatMap((t, i) => (entryIn(e, t.name) ? [i] : []));
    const here = entryRepo(e) === null ? stored.has(id) : at.some((i) => targets[i]?.records.some((r) => r.id === id)); // prettier-ignore
    return at.length > 0 && !here && at.every((i) => !existsSync(path.join(String(roots[i]), `${id}.md`))); // prettier-ignore
  }).length;
}

/**
 * Every repo with a change folder of `issue`, each with the records that land there (possibly
 * none: land still brings its own files in line), and one refusal line per record that lands nowhere.
 * @param {string} issue @param {LandRecord[]} records @param {RepoFolder[]} folders
 * @returns {{ targets: LandTarget[], refused: string[] }}
 */
export function landTargets(issue, records, folders) {
  const found = folders.filter((f) => f.dir);
  // A project of one repo (also a one-child workspace) keeps its list as before: no repo on an entry.
  const one = folders.length === 1;
  /** @type {LandTarget[]} */
  const targets = found.map((f) => ({ dir: String(f.dir), name: one ? null : f.name, records: [] })); // prettier-ignore
  /** @type {string[]} */
  const refused = [];
  for (const r of records) {
    const at = whereLands(issue, r, folders, found);
    if (typeof at === "string") refused.push(at);
    else targets[found.indexOf(at)]?.records.push(r);
  }
  return { targets, refused };
}
