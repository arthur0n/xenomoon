// The real parts of the Publish chain (#159), by name. Each part calls the existing issuekit verb
// as a child process (the verb keeps its own contract, How far and receipt checks) and reads the
// real state for its "already done" check. Everything that touches the outside world comes in
// through `deps`. The parts live in the dotted siblings: `.pr.js` (up to the merge), `.main.js`
// (develop → main), `.after.js` (deploy check, cleanup); `.io.js` the runner and shared readers.
import { issueLabel } from "../../lib/issue-ref.js";
import { readIssueDeployLine } from "../cli/issuekit-plumb.deploy.js";
import { runPrReview } from "./codex-tool.js";
import { cleanupPart, deployCheckPart } from "./publish-parts.after.js";
import { defaultRun, io, issueNum, part } from "./publish-parts.io.js";
import { mergeMainPart, pullRequestMainPart, reviewMainPart } from "./publish-parts.main.js";
import {
  CI_WAIT_MS,
  ciWaitPart,
  mergePart,
  pullRequestPart,
  pushPart,
  reviewPart,
} from "./publish-parts.pr.js";

export { RUN_TIMEOUT_MS, TEXT_CAP, defaultRun } from "./publish-parts.io.js";
export { CI_WAIT_MS, HEAD_POLL_MS, HEAD_WAIT_MS, pushArgs, reviewPassedAtHead } from "./publish-parts.pr.js"; // prettier-ignore
export { cleanupLeft } from "./publish-parts.after.js";

/** @typedef {import("../features/tasks/publish-chain.js").ChainPart} ChainPart */
/** @typedef {import("../features/tasks/publish-chain.js").PartName} PartName */
/** @typedef {import("./publish-parts.io.js").RunOut} RunOut */
/** @typedef {import("./publish-parts.io.js").Run} Run */
/** @typedef {import("./publish-parts.io.js").PublishCtx} PublishCtx */
/** @typedef {import("./publish-parts.io.js").Io} Io */
/** @typedef {import("./publish-parts.after.js").DeployDeps} DeployDeps */
/**
 * `ciWaitMs`: the CI wait's time limit (default CI_WAIT_MS); `waitForRunId`, `waitForRun`, `ciLimits` and
 * `config` are the deploy check's (DeployDeps: the wait on a run still going, the project's
 * `.issuekit.json`; real ones when absent); `now` and `sleep` the clock of the wait for the
 * pushed commit (#163); `turn` the seams of the wait for the repo's turn (#271). `signal`: the one
 * stop of ONE publish (#345): make the parts per publish when it is given, never per chat. `out`
 * and `lateMs`: the check before a write goes out and the time it still has after a stop (Clock).
 * @typedef {{ run?: Run, review?: typeof runPrReview, ciWaitMs?: number, signal?: AbortSignal,
 *   out?: import("./publish-parts.out.js").OutReads, lateMs?: number,
 *   now?: () => number, sleep?: (ms: number) => Promise<void>, turn?: import("./publish-parts.io.js").Clock["turn"],
 *   waitForRunId?: DeployDeps["waitForRunId"], waitForRun?: DeployDeps["waitForRun"], ciLimits?: DeployDeps["ciLimits"],
 *   config?: DeployDeps["config"], send?: import("./codex-tool.pr-review.js").Send }} PartDeps */

/** The deploy verdict after a run that ends at the landing point of a route with `live` (#201):
 * no deploy is started and nothing is waited on. Not deployed yet (waiting, or no landing
 * commit) is blocked `deploy-waiting`; every other verdict is the deploy part's own
 * (deployCheckPart over the one read already made: deployed ok, a failed deploy repair or
 * `deploy-other-commit`, a gh error `deploy-gh-error`, a history too long to read
 * `deploy-history-incomplete`).
 * @param {Io} x @param {DeployDeps} d @returns {ChainPart} */
function landedDeployPart(x, d) {
  return part("deploy-check", async (ctx) => {
    const r = await x.issuekit(["deploy-check", issueNum(ctx)], ctx.mainDir);
    const v = readIssueDeployLine(`${r.stdout}\n${r.stderr}`);
    if (v?.state === "waiting" || v?.state === "not-landed")
      return { blocked: "deploy-waiting", text: `${issueLabel(ctx.issue)} is not deployed yet` };
    return deployCheckPart({ ...x, issuekit: async () => r }, d).run(ctx);
  });
}

/** The real parts by name, and `deploy-landed` (landedDeployPart: publish-tool.js asks it after
 * a run to the landing point of a route with `live`).
 * @param {PartDeps} [deps] @returns {Partial<Record<PartName | "deploy-landed", ChainPart>>} */
export function makeParts(deps = {}) {
  const { signal } = deps;
  const x = io(deps.run ?? defaultRun, { now: deps.now, sleep: deps.sleep, turn: deps.turn, out: deps.out, lateMs: deps.lateMs, ...(signal ? { signal } : {}) }); // prettier-ignore
  const given = deps.review ?? runPrReview;
  /** @type {typeof runPrReview} */
  const review = signal ? (args, send, rDeps) => given(args, send, { ...rDeps, signal }) : given;
  const send = deps.send ?? (() => {});
  const ciWaitMs = deps.ciWaitMs ?? CI_WAIT_MS;
  /** @type {DeployDeps} */
  const deploy = { waitForRunId: deps.waitForRunId, waitForRun: deps.waitForRun, ciLimits: deps.ciLimits ?? {}, config: deps.config }; // prettier-ignore
  return {
    push: pushPart(x),
    "pull-request": pullRequestPart(x),
    review: reviewPart(x, { review, send }),
    "ci-wait": ciWaitPart(x, ciWaitMs),
    merge: mergePart(x),
    "pull-request-main": pullRequestMainPart(x),
    "review-main": reviewMainPart(x, { review, send }),
    "merge-main": mergeMainPart(x, ciWaitMs),
    "deploy-check": deployCheckPart(x, deploy),
    cleanup: cleanupPart(x),
    "deploy-landed": landedDeployPart(x, deploy),
  };
}
