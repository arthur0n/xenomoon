// The design tool's op "drop" (issue #123): the product-owner drops a business finding of the
// saved Codex attack, the senior-analyst a tech one, with one sentence why, before the owner
// answers. Who drops is the calling agent's label, never an input. The drop is saved through the
// one writer of the flow record (writeFlowRecord + dropFinding), then posted as one comment on
// the issue; a failed post never undoes the saved drop.
import { writeFlowRecord } from "../features/tasks/tasks-store.js";
import { dropFinding } from "../features/tasks/design-record.js";
import { findingKind } from "../integrations/codex/design-findings.js";
import { PUBLISH_TIMEOUT_MS, projectTarget } from "../features/tasks/design-publish.js";
import { run as realRun } from "../cli/issuekit-lib.js";
import { bareAgent } from "../../lib/consequential.js";
import { PROJECT_DIR } from "../core/config.js";

/** @typedef {import("../../lib/types.js").FlowState} FlowState */
/** @typedef {{ content: { type: "text", text: string }[], isError?: true }} Result */
/** @typedef {{ ok: true } | { error: string }} PostResult */
/** @typedef {(input: { issue: string, body: string }) => PostResult} DropPoster */
/** @typedef {(issue: string | number, what: string) => { key: string, flow: FlowState } | { error: string }} OpenFlowOf */

/** @param {string} text @returns {Result} */
const ok = (text) => ({ content: [{ type: "text", text }] });
/** @param {string} text @returns {Result} */
const refuse = (text) => ({ content: [{ type: "text", text }], isError: true });

/** The agents that may drop, and the side each one drops. */
const SIDE = /** @type {const} */ ({ "product-owner": "business", "senior-analyst": "tech" });

/**
 * The poster of the drop comment when none is injected: the PROJECT's repo (resolved and its
 * pinned account switched to, as the Design comments are), never process.cwd(). Never throws.
 * @type {DropPoster} */
export function defaultPostDrop({ issue, body }) {
  /** @type {typeof realRun} */
  const run = (cmd, args, opts) => realRun(cmd, args, { ...opts, timeout: PUBLISH_TIMEOUT_MS });
  const found = projectTarget(PROJECT_DIR, run);
  if ("error" in found) return { error: found.error };
  try {
    run("gh", ["issue", "comment", issue, "--repo", found.repo, "--body-file", "-"], {
      input: body,
    });
    return { ok: true };
  } catch (e) {
    return { error: /** @type {Error} */ (e).message };
  }
}

/** The findings of `side` the owner has not answered and nobody dropped.
 * @param {FlowState} flow @param {"business" | "tech"} side @returns {number} */
function undecided(flow, side) {
  const a = flow.attack;
  if (!a) return 0;
  return a.findings.filter(
    (f) =>
      findingKind(f) === side &&
      !Object.hasOwn(a.drops ?? {}, f.id) &&
      !Object.hasOwn(a.answers ?? {}, f.id),
  ).length;
}

/**
 * Op "drop": refused unless the caller is the product-owner or the senior-analyst; else the
 * drop is written by dropFinding (its refusals pass through), then posted on the issue.
 * @param {{ issue: string | number, id?: string, why?: string }} args @param {string} agent the
 *   caller's label @param {DropPoster} post @param {OpenFlowOf} openFlowOf
 * @returns {Result} */
export function dropOp(args, agent, post, openFlowOf) {
  const by = bareAgent(agent);
  if (!Object.hasOwn(SIDE, by))
    return refuse(
      `drop refused: the caller "${agent}" may not drop a finding. Only the product-owner (business findings) or the senior-analyst (tech findings) drops one; dispatch that agent.`,
    );
  const who = /** @type {keyof typeof SIDE} */ (by);
  const at = openFlowOf(args.issue, "drop");
  if ("error" in at) return refuse(at.error);
  const id = String(args.id ?? "").trim();
  const why = String(args.why ?? "").trim();
  const now = new Date().toISOString();
  const res = writeFlowRecord(at.key, (flow) => dropFinding(flow, { id, why, by: who }, now));
  if ("error" in res) return refuse(res.error);
  const side = SIDE[who];
  const left = undecided(res.state, side);
  const saved = `Saved: ${id} (${side}) of #${at.key} is dropped by the ${who}. ${left} ${side} finding${left === 1 ? " is" : "s are"} still undecided.`;
  /** @type {PostResult} */
  let posted;
  try {
    posted = post({ issue: at.key, body: `Dropped ${id} (${side}) by the ${who}: ${why}` });
  } catch (e) {
    posted = { error: /** @type {Error} */ (e).message };
  }
  if ("error" in posted)
    return ok(
      `${saved} The comment on the issue failed (${posted.error}); the drop is saved and stays.`,
    );
  return ok(`${saved} The drop is posted on the issue.`);
}
