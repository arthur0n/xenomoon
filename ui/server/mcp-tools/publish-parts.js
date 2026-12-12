// The real parts of the Publish chain (#159), by name. Each part calls the existing issuekit verb
// as a child process (the verb keeps its own contract, How far and receipt checks) and reads the
// real state for its "already done" check. Everything that touches the outside world comes in
// through `deps`. The parts live in the dotted siblings: `.pr.js` (up to the merges), `.after.js`
// (deploy check, cleanup); `.io.js` holds the runner and the shared readers.
import { waitForRun as realWaitForRun } from "../cli/ci-run.js";
import { runPrReview } from "./codex-tool.js";
import { cleanupPart, deployCheckPart } from "./publish-parts.after.js";
import { defaultRun, io } from "./publish-parts.io.js";
import {
  CI_WAIT_MS,
  ciWaitPart,
  mergeMainPart,
  mergePart,
  pullRequestMainPart,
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
/**
 * `ciWaitMs`: the CI wait's time limit (default CI_WAIT_MS); `waitForRun` and `ciLimits` are the
 * deploy check's wait on a run still going; `now` and `sleep` the clock of the wait for the
 * pushed commit (#163).
 * @typedef {{ run?: Run, review?: typeof runPrReview, ciWaitMs?: number,
 *   now?: () => number, sleep?: (ms: number) => Promise<void>,
 *   waitForRun?: typeof realWaitForRun, ciLimits?: import("../cli/ci-run.js").WaitLimits,
 *   send?: import("./codex-tool.pr-review.js").Send }} PartDeps */

/** The real parts by name. @param {PartDeps} [deps] @returns {Partial<Record<PartName, ChainPart>>} */
export function makeParts(deps = {}) {
  const x = io(deps.run ?? defaultRun, { now: deps.now, sleep: deps.sleep });
  const review = deps.review ?? runPrReview;
  const send = deps.send ?? (() => {});
  const ciWaitMs = deps.ciWaitMs ?? CI_WAIT_MS;
  const deploy = { waitForRun: deps.waitForRun ?? realWaitForRun, ciLimits: deps.ciLimits ?? {} };
  return {
    push: pushPart(x),
    "pull-request": pullRequestPart(x),
    review: reviewPart(x, { review, send }),
    "ci-wait": ciWaitPart(x, ciWaitMs),
    merge: mergePart(x),
    "pull-request-main": pullRequestMainPart(x),
    "merge-main": mergeMainPart(x, ciWaitMs),
    "deploy-check": deployCheckPart(x, deploy),
    cleanup: cleanupPart(x),
  };
}
