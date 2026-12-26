// The design tool's op "drop" (issue #123): the product-owner drops a business finding of the
// saved Codex attack, the senior-analyst a tech one, with one sentence why, before the owner
// answers. Who drops is the calling agent's label, never an input. The drop is saved through the
// one writer of the flow record (writeFlowRecord + dropFinding), then posted as one comment on
// the issue; a failed post never undoes the saved drop. A drop repeats the finding's title, and op
// "undrop" brings a dropped finding back until the owner answers (#214), saved and posted the same way.
import { writeFlowRecord } from "../features/tasks/tasks-store.js";
import { dropFinding, undropFinding } from "../features/tasks/design-record.js";
import { findingKind } from "../integrations/codex/design-findings.js";
import { PUBLISH_TIMEOUT_MS, issueTarget } from "../features/tasks/design-publish.js";
import { run as realRun } from "../cli/issuekit-lib.js";
import { bareAgent } from "../../lib/consequential.js";
import { issueLabel } from "../../lib/issue-ref.js";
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
 * The poster of the drop comment when none is injected: the issue's repo and number (issueTarget:
 * a repo key's home, else the PROJECT's repo; its pinned account switched to, as the Design
 * comments are), never process.cwd(). Never throws.
 * @type {DropPoster} */
export function defaultPostDrop({ issue, body }) {
  /** @type {typeof realRun} */
  const run = (cmd, args, opts) => realRun(cmd, args, { ...opts, timeout: PUBLISH_TIMEOUT_MS });
  const found = issueTarget(PROJECT_DIR, issue, run);
  if ("error" in found) return { error: found.error };
  try {
    run("gh", ["issue", "comment", found.number, "--repo", found.repo, "--body-file", "-"], {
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

/** @typedef {{ issue: string | number, id?: string, why?: string, findingTitle?: string }} DropArgs */
/** @typedef {"product-owner" | "senior-analyst"} Dropper */

/**
 * The one path of ops "drop" and "undrop": refused unless the caller is the product-owner or the
 * senior-analyst; else `write` saves it (its refusals pass through), then it is posted on the issue.
 * @param {"drop" | "undrop"} op @param {DropArgs} args @param {string} agent the caller's label
 * @param {DropPoster} post @param {OpenFlowOf} openFlowOf
 * @param {(flow: FlowState, change: { id: string, why: string, by: Dropper }) => { state?: FlowState, error?: string }} write
 * @returns {Result} */
function dropChange(op, args, agent, post, openFlowOf, write) {
  const by = bareAgent(agent);
  if (!Object.hasOwn(SIDE, by))
    return refuse(
      `${op} refused: the caller "${agent}" may not ${op} a finding. Only the product-owner (business findings) or the senior-analyst (tech findings) ${op}s one; dispatch that agent.`,
    );
  const who = /** @type {Dropper} */ (by);
  const at = openFlowOf(args.issue, op);
  if ("error" in at) return refuse(at.error);
  const id = String(args.id ?? "").trim();
  const why = String(args.why ?? "").trim();
  const res = writeFlowRecord(at.key, (flow) => write(flow, { id, why, by: who }));
  if ("error" in res) return refuse(res.error);
  const side = SIDE[who];
  const left = undecided(res.state, side);
  const done = op === "drop" ? "dropped" : "kept again";
  const saved = `Saved: ${id} (${side}) of ${issueLabel(at.key)} is ${done} by the ${who}. ${left} ${side} finding${left === 1 ? " is" : "s are"} still undecided.`;
  const verb = op === "drop" ? "Dropped" : "Undropped";
  /** @type {PostResult} */
  let posted;
  try {
    posted = post({ issue: at.key, body: `${verb} ${id} (${side}) by the ${who}: ${why}` });
  } catch (e) {
    posted = { error: /** @type {Error} */ (e).message };
  }
  if ("error" in posted)
    return ok(
      `${saved} The comment on the issue failed (${posted.error}); the ${op} is saved and stays.`,
    );
  return ok(`${saved} The ${op} is posted on the issue.`);
}

/**
 * Op "drop": the drop, repeating the finding's title (#214), is written by dropFinding.
 * @param {DropArgs} args @param {string} agent the caller's label @param {DropPoster} post
 * @param {OpenFlowOf} openFlowOf @returns {Result} */
export function dropOp(args, agent, post, openFlowOf) {
  const findingTitle = String(args.findingTitle ?? "");
  const now = new Date().toISOString();
  return dropChange("drop", args, agent, post, openFlowOf, (flow, d) =>
    dropFinding(flow, { ...d, findingTitle }, now),
  );
}

/**
 * Op "undrop" (#214): brings a dropped finding back as kept, until the owner answers; written by
 * undropFinding (its refusals pass through), then posted on the issue.
 * @param {DropArgs} args @param {string} agent the caller's label @param {DropPoster} post
 * @param {OpenFlowOf} openFlowOf @returns {Result} */
export function undropOp(args, agent, post, openFlowOf) {
  return dropChange("undrop", args, agent, post, openFlowOf, undropFinding);
}
