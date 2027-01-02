// The `base-repo` ask (#236): "Which repo does <code repo> get its updates from?", once per code
// repo. Built here, never by the agent: the buttons are the addresses found (the workspace file's
// `upstream`, the git remote named upstream) and "No base repo"; each button's label is the full
// address, so the owner's click carries it whole (labels hold up to MAX_LABEL characters, and a
// longer address is never offered: base-repo.js). The card names a code repo, never the issue
// tracker repo. Only the owner's click records (tasks-store.setup.js). Typed words are Other
// (#288): they are his answer, close the card and record nothing.
import { PROJECT_DIR } from "../core/config.js";
import { projectConfig } from "../cli/issuekit-lib.js";
import {
  NO_BASE_REPO,
  baseRepoCandidates,
  baseRepoSettingsDir,
  codeRepos,
  readBaseRepo,
} from "../cli/base-repo.js";
import { BASE_REPO_PRESET } from "../../lib/question-preset.js";

/** @typedef {{ content: { type: "text", text: string }[], isError: true }} ErrorResult */
/** @typedef {{ text: string, why: string, options: import("../../lib/question-preset.js").WrittenOption[], preset: { preset: "base-repo", repo: string } }} BaseRepoBuilt */

/** @param {string} text @returns {ErrorResult} */
const fail = (text) => ({ content: [{ type: "text", text }], isError: true });

const WHY =
  "An update from a base repo is taken, committed and pushed only from the repo recorded here; its issue numbers are never read as ours. Only your click records it.";

/** The code repo the question is about: the `repo` input when it is one of the project's code
 * repos, else the only one. @param {string | undefined} repo
 * @returns {import("../cli/base-repo.js").CodeRepo | ErrorResult} */
function pickCodeRepo(repo) {
  /** @type {import("../cli/base-repo.js").CodeRepo[]} */
  let all;
  try {
    all = codeRepos(PROJECT_DIR, { config: (d) => projectConfig(d) });
  } catch (e) {
    return fail(`ask refused: the project's code repos could not be read: ${/** @type {Error} */ (e).message}`); // prettier-ignore
  }
  const names = all.map((c) => c.repo).join(", ") || "none known";
  if (repo !== undefined) {
    const hit = all.find((c) => c.repo.toLowerCase() === repo.toLowerCase());
    if (hit) return hit;
    return fail(`ask refused: "${repo}" is not a code repo of this project (the issue tracker repo is never asked); code repos: ${names}.`); // prettier-ignore
  }
  if (all.length === 1 && all[0]) return all[0];
  return fail(`ask refused: kind "base-repo" needs the code repo; pass repo: "owner/name", one of: ${names}.`); // prettier-ignore
}

/** The `base-repo` question for one code repo; refused when its answer is already recorded (also
 * "No base repo": the card is not shown again), or with an issue, suggest or redo.
 * @param {{ repo?: string, issue?: unknown, suggest?: unknown, redo?: unknown }} input
 * @returns {BaseRepoBuilt | ErrorResult} */
export function baseRepoQuestion(input) {
  const extra = ["issue", "suggest", "redo"].find((k) => input[/** @type {"issue"} */ (k)] !== undefined); // prettier-ignore
  if (extra)
    return fail(`ask refused: kind "base-repo" is asked per code repo; drop ${extra} (pass repo only).`); // prettier-ignore
  const code = pickCodeRepo(input.repo);
  if ("isError" in code) return code;
  try {
    const now = readBaseRepo(baseRepoSettingsDir(PROJECT_DIR), code.repo);
    if (now.state !== "unasked")
      return fail(
        `ask refused: the base repo of ${code.repo} is already recorded (${now.state === "set" ? now.address : NO_BASE_REPO}); it is not asked again.`,
      );
  } catch (e) {
    return fail(`ask refused: ${/** @type {Error} */ (e).message}`);
  }
  const options = baseRepoCandidates(code).map((a) => ({
    label: a,
    meaning: `${code.repo} takes its updates from this repo; its issue numbers are never read as ours.`,
    upside: "Fixes and new parts made in that repo can be taken over with little work.",
    downside: "Its updates can clash with your own changes and must be checked each time.",
  }));
  options.push({
    label: NO_BASE_REPO,
    meaning: `${code.repo} takes no updates from a base repo; an update is refused.`,
    upside: "Only your own changes reach this repo.",
    downside: "If it was made from another repo, the fixes made there must be added by hand.",
  });
  return {
    text: `Which repo does ${code.repo} get its updates from?`,
    why: WHY,
    options,
    preset: { preset: BASE_REPO_PRESET, repo: code.repo },
  };
}
