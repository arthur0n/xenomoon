// The hub row's `weekly` link (#203): the GitHub page of a webapp project's open issues labelled
// weekly-health, where its weekly-health workflow keeps its one report. Built from the project's git
// origin with no token and no lookup; the origin is read once per project (a changed origin needs a
// hub restart). null when the project is not a webapp project or its origin is no GitHub repo.
import { repoFromUrl, runGit } from "../../../lib/framework-remote.js";
import { LABEL } from "../../cli/weekly-health.js";

/** @typedef {import("../../../lib/framework-remote.js").GitRunner} GitRunner */

/** The open weekly-health issues of the GitHub repo an origin URL names, or null for another host.
 * @param {string} origin @returns {string | null} */
export function weeklyUrl(origin) {
  if (!/(?:^|[@/])github\.com[:/]/i.test(origin.trim())) return null;
  const repo = repoFromUrl(origin);
  if (repo === null) return null;
  const query = encodeURIComponent(`is:issue is:open label:${LABEL}`);
  return `https://github.com/${repo}/issues?q=${query}`;
}

/** A `weeklyOf(dir, domain)` that reads each project's origin once and keeps the answer.
 * @param {{ run?: GitRunner }} [deps] @returns {(dir: string, domain: string | null) => string | null} */
export function makeWeeklyLink({ run = runGit } = {}) {
  /** @type {Map<string, string | null>} */
  const byDir = new Map();
  return (dir, domain) => {
    if (domain !== "webapp") return null;
    const known = byDir.get(dir);
    if (known !== undefined) return known;
    const r = run(dir, ["remote", "get-url", "origin"]);
    const url = r.status === 0 ? weeklyUrl(r.stdout) : null;
    byDir.set(dir, url);
    return url;
  };
}
