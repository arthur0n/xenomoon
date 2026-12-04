// The two setup questions (way of working, go live) as picklists the installer prints and
// parses. The questions and options are defined once in ui/lib/ways-of-working.js; this file
// only orders them by evidence and names the project's real branch.
//
// Order and default are DERIVED from the project: if something deploys on push to the default
// branch, the pull-request way leads and `goLive: "ci"` is proposed, with the deploy workflows
// named; otherwise pushing straight to main leads and `none` is proposed. Say what you found
// and why you picked it, never decide silently. Pure.

import { render, choose as pick } from "./picklist.js";
import { SETUP_QUESTIONS } from "../../lib/ways-of-working.js";

/** @typedef {import("../../lib/ways-of-working.js").SetupOption} SetupOption */

/** `options` with the option `first` moved to the front, the rest in definition order.
 * @param {SetupOption[]} options @param {string} first @returns {SetupOption[]} */
const leading = (options, first) => [
  ...options.filter((o) => o.id === first),
  ...options.filter((o) => o.id !== first),
];

/** The way options, the reviewed way first when the default branch is a deploy trigger.
 * @param {boolean} deploysFromDefault @returns {SetupOption[]} */
export const wayOrder = (deploysFromDefault) =>
  leading(SETUP_QUESTIONS.way.options, deploysFromDefault ? "pr-into-main" : "push-to-main");

/** The go-live options, `ci` first when a deploy workflow runs on push to the default branch.
 * @param {boolean} deploysFromDefault @returns {SetupOption[]} */
export const goLiveOrder = (deploysFromDefault) =>
  leading(SETUP_QUESTIONS["go-live"].options, deploysFromDefault ? "ci" : "none");

/** Workflow files that run on a push to `branch`.
 *
 * Deliberately conservative: it matches the `on: push:` trigger listing the branch, NOT the
 * word "deploy" anywhere in the file. A workflow that merely mentions deployment is not a
 * deployment, and a false warning here would train someone to ignore a true one.
 * @param {{ name: string, text: string }[]} workflows @param {string} branch
 * @returns {string[]} names, in the order given */
export function deploysOnPush(workflows, branch) {
  return workflows
    .filter(({ text }) => {
      const on = /(^|\n)on:\s*(\n[\s\S]*?)?(?=\n\S|$)/.exec(text)?.[0] ?? "";
      const push = /(^|\n)\s+push:\s*(\n[\s\S]*?)?(?=\n\s{0,2}\S|$)/.exec(on)?.[0] ?? "";
      if (!push) return false;
      const branches = /branches:\s*(\[[^\]]*\]|(?:\n\s+-\s*\S+)+)/.exec(push)?.[1] ?? "";
      // No `branches:` filter means every branch, which includes this one.
      if (!branches) return true;
      return new RegExp(`(^|[\\s\\[,'"-])${branch}([\\s\\],'"]|$)`).test(branches);
    })
    .map(({ name }) => name);
}

/** Name the actual branch instead of the generic "main" — on a repo whose branch is `master`
 * the generic word is one more thing to translate mid-decision.
 * @param {string} text @param {string} branch @returns {string} */
const named = (text, branch) => text.replace(/\bmain\b/g, `\`${branch}\``);

/** The options as picklist rows, with the project's real branch name in the prose.
 * @param {SetupOption[]} options @param {string} branch
 * @returns {import("./picklist.js").PickItem[]} */
export const items = (options, branch) =>
  options.map((o) => ({
    id: o.id,
    summary: named(o.label, branch),
    detail: named(o.meaning, branch),
  }));

/** @typedef {{ options: SetupOption[], branch: string, deployWorkflows: string[] }} PromptInput */
/** @typedef {{ title: string, items: import("./picklist.js").PickItem[], warning: string[], note: string[] }} PromptParts */

/** The deploy evidence, one line, or none. @param {PromptInput} opts @returns {string[]} */
const found = ({ branch, deployWorkflows }) =>
  deployWorkflows.length > 0 ? [`${deployWorkflows.join(", ")} run on push to \`${branch}\`.`] : [];

/** The way question's parts — consumed whole by the interactive picker, or rendered by
 * prompt() for the piped/CI flow. One builder so the two modes cannot drift.
 * @param {PromptInput} opts @returns {PromptParts} */
export function wayPromptOpts(opts) {
  const ev = found(opts);
  return {
    title: SETUP_QUESTIONS.way.question.replace(/\bmain\b/, `\`${opts.branch}\``),
    items: items(opts.options, opts.branch),
    warning: ev.length > 0 ? [...ev, "  Pushing directly, every commit ships to production."] : [],
    note: [
      "A guideline the agents follow — and the line the push gates draw: a work-branch push",
      "is routine, one reaching your deploy branch asks (policy.push). Recorded as",
      "waysOfWorking in <project>/.xenomoon/settings.json.",
    ],
  };
}

/** The go-live question's parts; the found deploy workflows are named as the evidence.
 * @param {PromptInput} opts @returns {PromptParts} */
export function goLivePromptOpts(opts) {
  const ev = found(opts);
  return {
    title: SETUP_QUESTIONS["go-live"].question.replace(/\bmain\b/, `\`${opts.branch}\``),
    items: items(opts.options, opts.branch),
    warning: [],
    note: ev.length > 0 ? ev : [`No workflow runs on push to \`${opts.branch}\`.`],
  };
}

/** What the installer prints in the piped/CI flow. @param {PromptParts} parts @returns {string} */
export const prompt = (parts) => render(parts);

/** The option id an answer selects. @param {string} answer @param {SetupOption[]} options
 * @returns {string | null} */
export const choose = (answer, options) => pick(answer, items(options, ""));

/** What the installer adds to a multi-repo workspace parent's branch facts (projectBranchFacts
 * in ui/lib/git-branches.js — the parent itself is not a repo, so reading IT gave "main, nothing
 * deploys", probe #35 item 6): the children's deploy-on-push workflows, prefixed by child name,
 * and the warnings to print, ending in what happens instead of a guess — never silent. Pure: the caller reads
 * each child's workflow files.
 * @param {{ guess: string, warnings: string[],
 *   repos: { name: string, branch: string | null, workflows: { name: string, text: string }[] }[] }} ws
 * @returns {{ branch: string, deployWorkflows: string[], warnings: string[] }} */
export function workspaceBranchFacts({ guess, warnings, repos }) {
  const deployWorkflows = repos.flatMap((c) =>
    c.branch ? deploysOnPush(c.workflows, c.branch).map((w) => `${c.name}/${w}`) : [],
  );
  const assumed =
    `no way of working is assumed ("${guess}" is only a guess): the first Direction asks for it, ` +
    "or the install asks for the main branch";
  return {
    branch: guess,
    deployWorkflows,
    warnings: warnings.length > 0 ? [...warnings, assumed] : [],
  };
}
