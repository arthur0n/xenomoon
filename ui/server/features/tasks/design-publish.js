/**
 * Writes the Design comment and the Plan comment on the GitHub issue from the approved
 * Design record (issue #114). The only caller is the design tool: on the owner's approval,
 * and on its op "publish". The repo is the PROJECT's (resolved in the project dir), never
 * the framework's. Writes nothing to the flow record: the caller saves the returned ids.
 */
import { homeOfKey, resolveGithubContext } from "../../../lib/github-context.js";
import { issueArg, issueLabel, parseIssueRef } from "../../../lib/issue-ref.js";
import { renderDesign, renderPlan } from "../../../lib/issue-texts.js";
import { upsertComment as realUpsert } from "../../cli/issuekit-record.js";
import { assertIdentityCurrent } from "../../core/gh-token.js";
import {
  codeFolder,
  configuredRepo,
  maybeSwitchUser,
  projectConfig,
  realOr,
  run as realRun,
} from "../../cli/issuekit-lib.js";

/** @typedef {import("../../../lib/types.js").FlowState} FlowState */
/** @typedef {import("../../cli/issuekit-record.js").UpsertInput} UpsertInput */
/** @typedef {import("../../cli/issuekit-record.js").UpsertResult} UpsertResult */
/** @typedef {import("../../cli/issuekit-record.js").GhFn} GhFn */
/** @typedef {typeof realRun} RunFn */
/** @typedef {"design" | "plan"} PublishKind */
/** @typedef {{ ids: { design?: string, plan?: string }, failed: { kind: PublishKind, error: string }[] }} PublishResult */
/** @typedef {{ upsertComment?: (input: UpsertInput) => UpsertResult, gh?: GhFn, run?: RunFn,
 *   target?: (projectDir: string, issue: string) => { repo: string, number?: string } | { error: string } }} PublishDeps */

/** Each gh and git call of a publication is stopped after this long, so a stalled process
 * never holds the server. */
export const PUBLISH_TIMEOUT_MS = 20_000;

/** `run` with the publication timeout on every call. @param {RunFn} run @returns {RunFn} */
const timed = (run) => (cmd, args, opts) =>
  run(cmd, args, { ...opts, timeout: PUBLISH_TIMEOUT_MS });

/**
 * Where and as whom the comments are written, resolved on every call. The settings' `github`
 * block (#140) wins: its `issuesRepo` is the repo, and no account is switched (the process
 * already carries the project's token). Else the project's OWN `.issuekit.json` (inside its
 * git repo, never a parent folder's), read ONCE, gives the repo (else the workspace manifest,
 * else gh run IN the project dir) and the pinned account, switched to or refused
 * (`maybeSwitchUser`, mutating). Every process goes through `run`. Never throws. The repo is
 * resolved in the code folder (`codeFolder`: the only child of a one-child workspace parent). A
 * token installed for a user the block no longer names refuses (`assertIdentityCurrent`).
 * @param {string} projectDir @param {RunFn} run @returns {{ repo: string } | { error: string }}
 */
export function projectTarget(projectDir, run) {
  return targetIn(projectDir, run, () => null);
}

/** projectTarget with the repo `homeOf` gives (a repo key's home) before the project's own.
 * @param {string} projectDir @param {RunFn} run @param {() => string | null} homeOf
 * @returns {{ repo: string } | { error: string }} */
function targetIn(projectDir, run, homeOf) {
  /** @type {GhFn} */
  const gh = (args, opts) => run("gh", args, opts);
  try {
    const home = homeOf();
    const dir = codeFolder(realOr(projectDir));
    const config = projectConfig(dir, { run });
    const lookup = (/** @type {string} */ d) => (d === dir ? config : projectConfig(d, { run }));
    const { github } = resolveGithubContext(dir, { config: lookup });
    assertIdentityCurrent(github);
    const repo =
      home ?? github?.issuesRepo ?? configuredRepo(dir, config) ?? ghRepo(projectDir, dir, run);
    if (!github) maybeSwitchUser({}, { mutating: true, config, gh });
    return { repo };
  } catch (e) {
    return { error: `nothing was written: ${/** @type {Error} */ (e).message}` };
  }
}

/**
 * THE place where something is written on or read from the issue of a flow (#265): its repo and
 * its number. A bare number: projectTarget's repo and the number as given, as before. A repo key
 * (`x#12`): the home of repo x (homeOfKey, ui/lib/github-context.js) and the number 12; the account
 * is resolved as projectTarget does. A key whose repo the project does not list, or that has no
 * GitHub remote: nothing is written. Never throws.
 * @param {string} projectDir @param {string | number} issue the board's key or a number
 * @param {RunFn} run @returns {{ repo: string, number: string } | { error: string }}
 */
export function issueTarget(projectDir, issue, run) {
  const ref = parseIssueRef(issue);
  const homeOf = () => {
    if (!ref?.repo) return null;
    const home = homeOfKey(ref.key, projectDir);
    if (!home)
      throw new Error(`issue ${ref.key}: repo "${ref.repo}" is not a GitHub repo of this project`);
    return home;
  };
  const found = targetIn(projectDir, run, homeOf);
  if ("error" in found) return found;
  return { repo: found.repo, number: ref?.repo ? ref.number : String(issue) };
}

/** @param {string} projectDir @param {string} dir @param {RunFn} run @returns {string} */
function ghRepo(projectDir, dir, run) {
  const r = run("gh", ["repo", "view", "--json", "nameWithOwner", "-q", ".nameWithOwner"], {
    allowFail: true,
    cwd: dir,
  });
  if (r.status === 0 && r.out) return r.out;
  throw new Error(
    `the GitHub repo of the project (${projectDir}) is not known (${r.err || "gh repo view failed"}). Run \`issuekit init\` in the project, or give it a GitHub origin remote`,
  );
}

/** The saved ids that may be passed on: one id saved for both kinds is passed to neither.
 * @param {FlowState["published"]} saved */
const usableIds = (saved) => (saved?.design && saved.design === saved.plan ? {} : { ...saved });

/** @param {string} error @returns {PublishResult} */
const failBoth = (error) => ({
  ids: {},
  failed: [
    { kind: "design", error },
    { kind: "plan", error },
  ],
});

/**
 * Renders both texts from `flow.design` and writes the Design comment, then the Plan
 * comment, replacing the ones whose ids `flow.published` keeps. A repo or git boundary that
 * cannot be resolved, a pinned account that cannot be activated, or no approved Design
 * writes nothing and fails both kinds.
 * @param {{ issue: string, flow: FlowState, projectDir: string }} input
 * @param {PublishDeps} [deps] @returns {PublishResult}
 */
export function publishDesign({ issue, flow, projectDir }, deps = {}) {
  const run = timed(deps.run ?? realRun);
  /** @type {GhFn} */
  const gh = deps.gh ?? ((args, opts) => run("gh", args, opts));
  const upsert = deps.upsertComment ?? ((i) => realUpsert(i, gh));
  const target = deps.target ?? ((dir, key) => issueTarget(dir, key, run));
  const again = `run the design tool ({op:"publish", issue:${issueArg(issue)}}) again; the approval stays saved`;
  /** @type {PublishResult} */
  const out = { ids: {}, failed: [] };
  const record = flow.design;
  if (!record)
    return failBoth(
      `${issueLabel(issue)} has no approved Design: get the owner's approval with the design tool first`,
    );
  const found = target(projectDir, issue);
  if ("error" in found) return failBoth(`${found.error}. Then ${again}`);
  const number = "number" in found && found.number ? found.number : issue;
  const saved = usableIds(flow.published);
  /** @type {[PublishKind, string][]} */
  const texts = [
    ["design", renderDesign(record, { issue: number })],
    ["plan", renderPlan(record, { issue: number })],
  ];
  for (const [kind, body] of texts) {
    const res = upsert({ repo: found.repo, issue: number, kind, body, id: saved[kind] });
    if (!("error" in res)) out.ids[kind] = res.id;
    else if (/timed out/.test(res.error))
      out.failed.push({ kind, error: `${res.error} The gh call timed out: ${again}` });
    else out.failed.push({ kind, error: res.error });
  }
  return out;
}
