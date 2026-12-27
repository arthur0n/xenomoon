// The owner pass's "Run once and file an issue" (#239, slice 2). Split out of pass-tool.js.
// Before the search and the card the agent's report and search words are checked for known project
// names, read strictly (known-projects.js strictProjectTerms): a name in them sends the agent back
// to reword them, no search, no card; a list that cannot be read or has no names makes no search.
// When no older issue was found the card shows the issue's full title and text and a third
// button, unless filing cannot be made safe, and then the card says why: the framework repo
// owner's account is not logged in, a name list exists but cannot be read, or no names are known.
// The body is the intake body `issuekit new` files (ui/lib/issue-kinds.js renderRecord), and the
// issue is filed with the framework repo owner's env (gh-token.js frameworkOwnerEnv) through a
// runner that keeps it (issuekit-lib.js run), never runGh: the project's account never files it.
// #281: an open framework issue found gets the report as one line, posted as a comment there
// (`gh issue comment`) the same way; and right before any post the name lists are read again
// (postRefusal): unreadable, empty or a name in the posted text, and nothing is posted.
// No message here names a matched term or a list's path.
import { checkRecord, renderRecord } from "../../lib/issue-kinds.js";
import { findTerms } from "../cli/denylist.js";
import { issueCreateArgs, titleError } from "../cli/issuekit-issue.js";
import { olderIssue } from "./pass-tool.search.js";

/** @typedef {import("./pass-tool.search.js").PassReport} PassReport */
/** @typedef {import("./pass-tool.search.js").OlderIssue} OlderIssue */
/** @typedef {import("../cli/known-projects.js").StrictTerms} StrictTerms */
/** @typedef {Record<string, string | undefined>} Env */
/** @typedef {(repo: string) => { env: Env } | { refusal: string }} OwnerEnv */
/** @typedef {(cmd: string, args: string[], opts: { input: string, env: Env, allowFail: boolean }) => { status: number, out: string, err: string }} FileRun */
/** The issue the card shows and the file button files, word for word. */
/** @typedef {{ title: string, body: string }} ShownIssue */
/** The line the file button adds to an open issue found (#281), word for word. */
/** @typedef {{ number: number, line: string }} AddTo */
/**
 * What the card offers besides Run once: the issue to file (`file`) or the line to add to the open
 * issue found (`addTo`), each with the owner's env kept for the post, or the reason there is no
 * file button (`noFile`, and `why`, the reason alone).
 * @typedef {{ file: ShownIssue, env: Env } | { addTo: AddTo, env: Env } | { noFile: string, why: string }} FileOffer
 */

/** The parts of a report the name check reads, in the order a refusal names them. */
const PARTS = /** @type {const} */ (["title", "whatHappened", "expected"]);

/** The intake fields of a report. @param {PassReport} r */
const fieldsOf = (r) => ({ whatHappened: r.whatHappened.trim(), expected: r.expected.trim() });

/** The refusal for a report `issuekit new` would refuse (title on one line and short enough, the
 * intake field limits), else null. @param {PassReport} report @returns {string | null} */
export function reportShapeRefusal(report) {
  const why =
    titleError(report.title.trim()) ?? checkRecord("intake", fieldsOf(report), { issue: 1 }).error;
  return why ? `The report cannot be filed as it is: ${why}. Fix it and call the pass again. Nothing was run.` : null; // prettier-ignore
}

/** The issue as it is shown and filed: the title, and the intake body of the report.
 * @param {PassReport} report @returns {ShownIssue} */
export const shownIssue = (report) => ({
  title: report.title.trim(),
  body: renderRecord("intake", fieldsOf(report), { issue: 1 }),
});

/** The parts of the report, then the search words, that name a known project, never the names
 * themselves. @param {PassReport} report @param {string[]} terms @param {string} [searchWords]
 * @returns {string[]} */
export function namedParts(report, terms, searchWords = "") {
  const parts = PARTS.filter((k) => findTerms(report[k], k, terms).length > 0);
  const inWords = findTerms(searchWords, "searchWords", terms).length > 0;
  return inWords ? [...parts, "searchWords"] : parts;
}

/** The refusal when the report or the search words name a known project (the agent rewords them;
 * no search, no card), else null. A list that cannot be read or has no names gives null here: the
 * card opens with no file button (and the search does not run, prepareFile).
 * @param {PassReport} report @param {StrictTerms} names @param {string} [searchWords]
 * @returns {string | null} */
export function namedRefusal(report, names, searchWords = "") {
  if (!("terms" in names)) return null;
  const parts = namedParts(report, names.terms, searchWords);
  if (!parts.length) return null;
  return `The pass names a known project (in: ${parts.join(", ")}). Reword it with a neutral word such as alpha or beta and call the pass again. No search was made and no card was shown. Nothing was run.`; // prettier-ignore
}

/** The line added to an open issue found (#281), word for word: the report on one line.
 * @param {PassReport} r @returns {string} */
export const addedLine = (r) => {
  const one = (/** @type {string} */ s) => s.trim().replace(/\s*\n\s*/g, " ");
  return `Seen again — ${one(r.title)} — what happened: ${one(r.whatHappened)} — expected: ${one(r.expected)}`; // prettier-ignore
};

/** Why nothing can be filed, as a sentence, or the owner's env to file with. @param {string | null} repo
 * @param {StrictTerms} names @param {OwnerEnv} ownerEnv @returns {{ why: string } | { env: Env }} */
function fileEnv(repo, names, ownerEnv) {
  if ("unreadable" in names)
    return { why: `a name list cannot be read (${names.unreadable}), so the text cannot be checked for project names.` }; // prettier-ignore
  if (!names.terms.length)
    return { why: "no project names were found on this machine, so the text cannot be checked for them." }; // prettier-ignore
  if (!repo) return { why: "the framework's repo cannot be read from its checkout." };
  const owner = ownerEnv(repo);
  if ("refusal" in owner) return { why: `the framework repo owner's account cannot file it. ${owner.refusal}` }; // prettier-ignore
  return { env: owner.env };
}

/** What the card offers to file: the new issue, the line to add to the open issue found, or the
 * reason there is no file button. @param {{ report: PassReport, older: OlderIssue | null,
 * repo: string | null, names: StrictTerms, ownerEnv: OwnerEnv }} o @returns {FileOffer} */
export function fileOffer({ report, older, repo, names, ownerEnv }) {
  const can = fileEnv(repo, names, ownerEnv);
  if ("why" in can) return { noFile: `No file button: ${can.why}`, why: can.why };
  if (older) return { addTo: { number: older.number, line: addedLine(report) }, env: can.env };
  return { file: shownIssue(report), env: can.env };
}

/** @typedef {{ older: OlderIssue | null, repo: string | null, offer: FileOffer, shown: Record<string, unknown> }} Prepared */

/** Before the card: the name check of the report and the search words (a hit refuses: no search,
 * no card), the older-issue search and what the card offers to file; `shown` is the card's part
 * of it. A name list that cannot be read or has no names makes no search at all (the words cannot
 * be checked) and the card has no file button. A search that ran and failed finds nothing and keeps the file
 * button. @param {{ report: PassReport, searchWords: string }} input
 * @param {{ projectTerms: () => StrictTerms, frameworkRepo: () => string | null,
 *   gh: import("./pass-tool.search.js").PassGh, ownerEnv: OwnerEnv }} d
 * @returns {{ refusal: string } | Prepared} */
export function prepareFile(input, d) {
  const names = d.projectTerms();
  const named = namedRefusal(input.report, names, input.searchWords);
  if (named) return { refusal: named };
  const repo = d.frameworkRepo();
  const checked = "terms" in names && names.terms.length > 0;
  const older = checked ? olderIssue(input.searchWords, repo, d.gh) : null;
  const offer = fileOffer({ report: input.report, older, repo, names, ownerEnv: d.ownerEnv });
  const part =
    "file" in offer ? { file: offer.file } : "addTo" in offer ? { addTo: offer.addTo } : { noFile: offer.noFile }; // prettier-ignore
  return { older, repo, offer, shown: { ...(older ? { older } : {}), ...part } };
}

/** The refusal of a post (#281), read right before it: the name lists read again must be readable
 * and hold names, and no name may be in `text`; else null. Never names the matched name.
 * @param {StrictTerms} names @param {string} text @returns {string | null} */
export function postRefusal(names, text) {
  const head = "Not posted: right before the post";
  if ("unreadable" in names)
    return `${head} a name list could not be read (${names.unreadable}), so the text could not be checked for project names.`; // prettier-ignore
  if (!names.terms.length)
    return `${head} no project names were found, so the text could not be checked for them.`;
  if (findTerms(text, "post", names.terms).length)
    return `${head} the text names a known project. Reword it and call the pass again.`;
  return null;
}

/** The `gh` arguments that add a comment to issue `n` of `repo`, the body read from stdin.
 * @param {string} repo @param {number} n @returns {string[]} */
export const issueCommentArgs = (repo, n) => ["issue", "comment", String(n), "-R", repo, "--body-file", "-"]; // prettier-ignore

/** After the owner's yes (after the run, whatever its exit, when there is a command): the post's
 * line when the owner clicked the file button and the card offered it, else "". The name lists
 * are read again right before the post. `ran`: a command ran (the failure line says it is not run
 * again). @param {import("../../lib/types.js").Reply} reply @param {Prepared} prep
 * @param {{ fileRun: FileRun, projectTerms: () => StrictTerms }} d @param {boolean} ran
 * @returns {string} */
export function postAfterYes(reply, { repo, offer }, d, ran) {
  const plan = reply.values?.file === true && repo ? postPlan(offer, repo) : null;
  if (!plan) return "";
  const refused = postRefusal(d.projectTerms(), plan.checked);
  if (refused) return refused;
  const r = ghPost(plan.args, plan.input, plan.env, d.fileRun);
  if (r.ok) return `${plan.done}${r.out}`;
  return `${plan.what} failed (${r.out}).${ran ? " The command is not run again;" : ""} tell the owner it was not posted.`; // prettier-ignore
}

/** The post the card offered, or null: the text the name check reads, the gh arguments, the text
 * on stdin, the owner's env and the lines for the agent. @param {FileOffer} offer @param {string} repo */
function postPlan(offer, repo) {
  if ("addTo" in offer) {
    const { number, line } = offer.addTo;
    return { checked: line, args: issueCommentArgs(repo, number), input: line, env: offer.env, done: `Added the line to #${number} as the owner showed it: `, what: `Adding the line to #${number}` }; // prettier-ignore
  }
  if ("file" in offer) {
    const { title, body } = offer.file;
    return { checked: `${title}\n${body}`, args: issueCreateArgs(repo, title), input: body, env: offer.env, done: "Filed the framework issue as the owner showed it: ", what: "Filing the framework issue" }; // prettier-ignore
  }
  return null;
}

/** One `gh` post with the owner's `env`, the text on stdin: its output, or why it failed.
 * @param {string[]} args @param {string} input @param {Env} env @param {FileRun} exec
 * @returns {{ ok: boolean, out: string }} */
function ghPost(args, input, env, exec) {
  let r;
  try {
    r = exec("gh", args, { input, env, allowFail: true });
  } catch (e) {
    r = { status: 1, out: "", err: e instanceof Error ? e.message : String(e) };
  }
  if (r.status === 0) return { ok: true, out: r.out };
  return { ok: false, out: r.err || r.out || `gh exit ${r.status}` };
}
