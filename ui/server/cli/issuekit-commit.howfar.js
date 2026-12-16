// issuekit commit's How-far check (#151): an issue whose contract says "How far: no commit" is
// refused before the commit gate is asked. Only "no commit" refuses here: a body with no "How far"
// line (or one that cannot be read) keeps the commit's old path, and the commit gate
// (plugin/hooks/commit-gate.sh) reads the same line again, so a body this call could not fetch is
// still judged there. The line is read by how-far.js, the one reader.
import { howFarStop, readHowFar } from "./how-far.js";

/** @typedef {typeof import("./issuekit-lib.js").gh} Gh */

/**
 * The refusal for committing issue `num` of `repo`, or "" when its How far line allows a commit
 * (or the body could not be read: the gate decides then). One gh call: the issue's body.
 * @param {string} repo the issues repo @param {string} num @param {Gh} ghFn @returns {string}
 */
export function howFarCommitRefusal(repo, num, ghFn) {
  const r = readCommitHowFar(repo, num, ghFn);
  return "refusal" in r ? r.refusal : "";
}

/**
 * The same read, telling an unreadable issue apart: `{ refusal }` ("" allows a commit) when the
 * body was read, `{ unreadable }` (why) when gh failed or its output is not an issue's JSON.
 * @param {string} repo the issues repo @param {string} num @param {Gh} ghFn
 * @returns {{ refusal: string } | { unreadable: string }} */
export function readCommitHowFar(repo, num, ghFn) {
  const r = ghFn(["issue", "view", String(num), "-R", repo, "--json", "body"], { allowFail: true });
  if (r.status !== 0) return { unreadable: `gh exited ${r.status}` };
  /** @type {unknown} */
  let raw;
  try {
    raw = JSON.parse(r.out);
  } catch {
    return { unreadable: "gh's output is not JSON" };
  }
  const body =
    raw && typeof raw === "object" ? /** @type {{ body?: unknown }} */ (raw).body : undefined;
  if (typeof body !== "string") return { unreadable: "gh's output is not an issue" };
  const howFar = readHowFar(body);
  if (howFar !== "no-commit") return { refusal: "" };
  return {
    refusal:
      `${howFarStop(howFar, "commit", num)} The change stays staged and uncommitted for the owner. ` +
      "Nothing was posted or committed.",
  };
}
