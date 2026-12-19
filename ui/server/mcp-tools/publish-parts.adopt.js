// An adopted pull request before its chain (#221 slice 2): as read by number (adoptedPrs), refuse a
// fork, a draft or one retargeted, and fetch its head into the main checkout, so publish-tool.adopt.js
// can run its review, CI wait and merge in a detached worktree of that head (publish-parts.main.js
// inDetachedTree).
import { refusalText } from "./publish-parts.io.js";

/** @typedef {import("./publish-parts.io.js").Io} Io */
/** @typedef {import("../features/tasks/tasks-store.wait.adopt.js").AdoptedPr} AdoptedPr */

/** The refusal codes of adoptedHead that can change by themselves (a read, a fetch, a draft marked
 * ready, a base set back): publish-tool.js runs them again (RETRYABLE). */
export const ADOPT_RETRYABLE = Object.freeze(["adopt-unread", "adopt-not-open", "adopt-draft", "adopt-retargeted", "adopt-fetch-refused"]); // prettier-ignore

/** Pull request `v` (read by its number, adoptedPrs): open, into `target` (the way's target branch:
 * one retargeted since the adopt card is refused), not a draft, its branch in this repo (not a
 * fork), its head fetched from origin into `mainDir` and present there; then its head (lowercase)
 * and branch. Else blocked, with a sentence that says why nothing was reviewed or merged and what
 * lets it go on. @param {Io} x @param {string} mainDir @param {AdoptedPr} v @param {string} target
 * @returns {Promise<{ head: string, branch: string } | { blocked: string, text: string }>} */
export async function adoptedHead(x, mainDir, v, target) {
  const n = v.number;
  const head = typeof v.headRefOid === "string" ? v.headRefOid.toLowerCase() : "";
  const branch = typeof v.headRefName === "string" ? v.headRefName : "";
  const none = "nothing was reviewed or merged";
  if (!head || !branch) return { blocked: "adopt-unread", text: `Pull request #${n} could not be read, so ${none}` }; // prettier-ignore
  if (v.state !== "OPEN") return { blocked: "adopt-not-open", text: `Pull request #${n} is ${String(v.state).toLowerCase()}, not open, so ${none}; call publish again to read the open ones` }; // prettier-ignore
  if (v.baseRefName !== target) return { blocked: "adopt-retargeted", text: `Pull request #${n} goes into ${String(v.baseRefName)}, not ${target}, the branch this project's pull requests go into, so ${none}; point it back at ${target}, then call publish again` }; // prettier-ignore
  if (v.isCrossRepository === true) return { blocked: "adopt-fork", text: `Pull request #${n} comes from a fork, and Publish merges only a pull request whose branch is in this repo, so ${none}; the owner merges it by hand or it is opened again from a branch here` }; // prettier-ignore
  if (v.isDraft === true) return { blocked: "adopt-draft", text: `Pull request #${n} is a draft, so ${none}; mark it ready for review, then call publish again` }; // prettier-ignore
  const f = await x.run("git", ["fetch", "origin", branch], { cwd: mainDir });
  if (f.code !== 0) return { blocked: "adopt-fetch-refused", text: `The branch ${branch} of pull request #${n} could not be fetched, so ${none}: ${refusalText(f)}` }; // prettier-ignore
  const e = await x.run("git", ["cat-file", "-e", `${head}^{commit}`], { cwd: mainDir });
  if (e.code !== 0) return { blocked: "adopt-fetch-refused", text: `Commit ${head.slice(0, 12)} of pull request #${n} is not in the main checkout after the fetch of ${branch}, so ${none}` }; // prettier-ignore
  return { head, branch };
}
