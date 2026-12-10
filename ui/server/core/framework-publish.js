// The one publisher of "push a branch and open a pull request" on the framework repo (#147), used
// by `issuekit framework-fix submit` and the lesson promotion. Runs git and gh as child processes
// with the env it is given (never mutating process.env); tests inject `exec`.
import { run } from "../cli/issuekit-lib.js";

/** @typedef {{ status: number, out: string, err: string }} ExecResult */
/** @typedef {{ cwd?: string, allowFail?: boolean, env?: Record<string, string | undefined> }} ExecOpts */
/** @typedef {(cmd: string, args: string[], opts?: ExecOpts) => ExecResult} Exec */
/** @typedef {{ number: number, url: string }} OpenPr */

/** @param {{ out: string, err: string }} r @returns {string} */
export const outputOf = (r) => (r.err || r.out).trim();

/** @param {string} dir @param {Record<string, string | undefined> | undefined} env */
const optsOf = (dir, env) => ({ cwd: dir, allowFail: true, ...(env ? { env } : {}) });

/**
 * The open pull request whose head is `branch` on `repo`.
 * @param {{ dir: string, repo: string, branch: string, env?: Record<string, string | undefined> }} at
 * @param {Exec} exec @returns {{ pr: OpenPr | null } | { error: string }}
 */
export function findOpenPr({ dir, repo, branch, env }, exec) {
  const args = ["pr", "list", "-R", repo, "--head", branch, "--state", "open"];
  const r = exec("gh", [...args, "--json", "number,url", "--limit", "1"], optsOf(dir, env));
  if (r.status !== 0) return { error: outputOf(r) || "gh failed" };
  try {
    const list = /** @type {unknown} */ (JSON.parse(r.out || "[]"));
    const first = Array.isArray(list) ? /** @type {Record<string, unknown>} */ (list[0]) : null;
    if (!first) return { pr: null };
    const url = typeof first.url === "string" ? first.url : "";
    return { pr: { number: Number(first.number), url } };
  } catch {
    return { error: "gh printed no JSON" };
  }
}

/**
 * @typedef {object} PublishRequest
 * @property {string} dir the checkout the branch is pushed from
 * @property {string} destination a remote name or an HTTPS URL
 * @property {string} repo `owner/name` the pull request is opened on, against `main`
 * @property {string} branch
 * @property {string} title
 * @property {string} body
 * @property {string} [label] none: no `--label` argument
 * @property {Record<string, string | undefined>} [env] the children's env (default: inherited)
 * @property {OpenPr | null} [open] the open PR when the caller already read it; undefined: read here
 * @property {string} [retry] appended as `retry: <retry>` when gh pr create fails
 */

/**
 * Push `branch` to `destination`, then open a pull request on `repo`, or report the one already
 * open for that head. `pushed` is the sentence "pushed <branch> to <destination>".
 * @param {PublishRequest} req @param {{ exec?: Exec }} [deps]
 * @returns {{ ok: true, url: string, pushed: string, existing: boolean } | { ok: false, refusal: string }}
 */
export function pushAndOpenPr(req, { exec = run } = {}) {
  const { dir, destination, repo, branch, env } = req;
  let open = req.open;
  if (open === undefined) {
    const found = findOpenPr({ dir, repo, branch, env }, exec);
    if ("error" in found)
      return {
        ok: false,
        refusal: `the open pull request of ${branch} on ${repo} could not be read (${found.error}); nothing was pushed`,
      };
    open = found.pr;
  }
  const upstream = /^https:\/\//i.test(destination) ? [] : ["-u"];
  const pushed = exec("git", ["push", ...upstream, destination, branch], optsOf(dir, env));
  if (pushed.status !== 0) {
    return {
      ok: false,
      refusal: `git push ${destination} ${branch} was refused; nothing was published:\n${outputOf(pushed)}`,
    };
  }
  const done = `pushed ${branch} to ${destination}`;
  if (open) return { ok: true, url: open.url, pushed: done, existing: true };
  const ghArgs = ["pr", "create", "-R", repo, "--base", "main", "--head", branch];
  const text = ["--title", req.title, "--body", req.body];
  const label = req.label ? ["--label", req.label] : [];
  const made = exec("gh", [...ghArgs, ...text, ...label], optsOf(dir, env));
  if (made.status !== 0) {
    const why = outputOf(made) || `exit ${String(made.status)}`;
    const retry = req.retry ? `\nretry: ${req.retry}` : "";
    return { ok: false, refusal: `${done}, but gh pr create failed:\n${why}${retry}` };
  }
  return { ok: true, url: made.out.split("\n").pop() ?? "", pushed: done, existing: false };
}
