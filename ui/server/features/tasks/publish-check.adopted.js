// The Publish exit check of an adopted issue (#221 slice 2). Only a flow with the `adopted` list
// asks it (tasks-store.js publishCheckOf): the pull requests the owner saw on the adopt card are
// read by number (adoptedPrs), the ordinary check (publishVerdict) runs on facts that see only the
// merged ones of them (the newest of those is the landing; an open citing pull request not on the
// card is not looked at), and every one of them still open refuses. A merged one counts, a closed
// one is dropped. A read that fails refuses.
// A sibling of publish-check.js, not imported by it (tasks-store.wait.adopt.js imports that file).
import { gatherPublishFacts, publishVerdict } from "./publish-check.js";
import { issueLabel } from "../../../lib/issue-ref.js";
import { adoptedPrs } from "./tasks-store.wait.adopt.js";

/** @typedef {import("./publish-check.js").PublishDeps} PublishDeps */
/** @typedef {import("../../cli/issue-landing.js").GhRow} GhRow */
/** @typedef {import("./tasks-store.wait.adopt.js").AdoptedPr} AdoptedPr */
/** @typedef {ReturnType<typeof publishVerdict>} Verdict */

/** `deps` whose `citing` reader hands the Publish check the merged ones of `prs` as the pull
 * requests citing the issue (issue-landing.js citingPr), so the landing, its branch and its deploy
 * are those of an approved pull request; every other read as `deps` does it.
 * @param {PublishDeps} deps @param {AdoptedPr[]} prs @returns {PublishDeps} */
export function approvedOnly(deps, prs) {
  const merged = /** @type {GhRow[]} */ (prs.filter((p) => p.state === "MERGED"));
  return { ...deps, citing: () => merged };
}

/** The Publish exit verdict of an adopted issue (file head). Fails closed.
 * @param {string} issue @param {string} projectDir @param {readonly number[]} approved
 * @param {PublishDeps} [deps] @returns {Verdict} */
export function adoptedVerdict(issue, projectDir, approved, deps = {}) {
  const key = String(issue).replace(/^#/, "");
  let read;
  try {
    read = adoptedPrs(key, projectDir, approved, deps);
  } catch (e) {
    return { ready: false, missing: `cannot read the adopted pull requests of ${issueLabel(key)}: ${e instanceof Error ? e.message : String(e)}` }; // prettier-ignore
  }
  const verdict = publishVerdict(gatherPublishFacts(key, projectDir, approvedOnly(deps, read.prs)));
  if (!verdict.ready) return verdict;
  const open = read.prs.filter((p) => p.state === "OPEN").map((p) => `#${p.number}`);
  if (!open.length) return verdict;
  const many = open.length > 1;
  return { ready: false, missing: `the adopted pull request${many ? "s" : ""} ${open.join(", ")} into ${read.target} ${many ? "are" : "is"} still open: every one is merged first` }; // prettier-ignore
}
