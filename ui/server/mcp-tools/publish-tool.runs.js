// A publish in the background (#345): the tool answers "started" at once, the run goes on under the
// project's list of running publishes (core/publish-runs.js), and its result comes back later as
// its own message in the chat (the session's inbox push, as the Hermes and Kimi results do). Here:
// the texts of the start, the refusal of a second publish, the stop and the result message, the
// progress that also feeds the running list, and the parts card's two stops (#345 slice 7).
import { issueLabel } from "../../lib/issue-ref.js";
import { readAsk, readPartLine } from "../cli/security-review.ask.js";
import { PARTS_NO_TO } from "../features/tasks/tasks-store.wait.parts.js";
import { PARTS_ASK_CODE, PARTS_NO_CODE } from "./publish-parts.pr.js";
import { moveTo } from "./publish-tool.stopped.js";

/** @typedef {import("./publish-progress.js").Progress} Progress */
/** @typedef {import("../core/publish-runs.js").PublishHandle} PublishHandle */
/** @typedef {import("../core/publish-runs.js").PublishView} PublishView */
/** @typedef {import("@anthropic-ai/claude-agent-sdk").SDKUserMessage} SDKUserMessage */
/** How a late result reaches the chat: the session's inbox push. @typedef {(msg: SDKUserMessage) => void} Push */

/** The answer of a call that started the run. @param {string} issue */
export const startedText = (issue) =>
  `STARTED: the publish of ${issueLabel(issue)} runs in the background. Its result comes later as its own message in this chat. Do other work meanwhile; do not call publish again to look. \`stop: true\` ends it.`; // prettier-ignore

/** The refusal of a second publish of an issue whose publish runs, from any chat (#345 slice 6).
 * @param {string} issue @param {PublishView} run @param {string | null} session the asking chat */
export const runningRefusal = (issue, run, session) =>
  `publish refused: the publish of ${issueLabel(issue)} runs already, since ${new Date(run.since).toISOString()}, at ${run.part || "its start"}, started from ${run.session === session ? "this chat" : "another chat"}. Its result comes as its own message there. Nothing was run.`; // prettier-ignore

/** The answer of `stop: true`. @param {string} issue @param {boolean} stopped */
export const stopText = (issue, stopped) =>
  stopped
    ? `Stopping the publish of ${issueLabel(issue)}: it ends what it started and pushes nothing more; its result comes as its own message when it has ended.` // prettier-ignore
    : `No publish of ${issueLabel(issue)} is running; nothing was stopped.`;

/** The chat message that brings the result. @param {string} issue @param {string} text
 * @returns {SDKUserMessage} */
export const resultTurn = (issue, text) => ({
  type: "user",
  parent_tool_use_id: null,
  message: { role: "user", content: [{ type: "text", text: `[Publish of ${issueLabel(issue)} ended]\n\n${text}` }] }, // prettier-ignore
});

/** The call's progress line, also feeding the running list: each step by name, and the review's
 * "part N of M". @param {Progress} p @param {PublishHandle} h @returns {Progress} */
export const teeProgress = (p, h) => ({
  stage: (name) => {
    h.step(name);
    p.stage(name);
  },
  count: (stage, text) => {
    const part = readPartLine(text);
    if (part) h.progress(part.n, part.m);
    p.count(stage, text);
  },
  done: () => {
    p.done();
  },
});

/** The answer of a chain stopped by the parts card (#345 slice 7), or null for another stop. The
 * review asks first: the issue waits for the owner from Publish with the card open (the ask in the
 * same write, `_parts`). The owner said no for this commit: the issue moves to Ready, not published.
 * @param {import("./publish-tool.js").Deps} d @param {string} issue
 * @param {{ code: string | null, text: string }} f @param {string} steps @returns {string | null} */
export function partsStop(d, issue, f, steps) {
  if (f.code === PARTS_NO_CODE) {
    const r = moveTo(d, issue, PARTS_NO_TO);
    if (r.error) return [`STOPPED: ${f.text}, but the move to Ready, not published was refused: ${r.error}`, steps].join("\n"); // prettier-ignore
    return `NOT PUBLISHED: ${f.text}. ${issueLabel(issue)} is now at Ready, not published; the owner's word brings it back to Publish.\n${steps}`; // prettier-ignore
  }
  const ask = f.code === PARTS_ASK_CODE ? readAsk(f.text) : null;
  if (!ask) return null;
  const r = d.flow({ op: "flow", issue, to: "waiting-owner", _parts: ask });
  d.send({ type: "tasks", tasks: r.list });
  if (r.error) return [`STOPPED: the security review of ${ask.commit.slice(0, 12)} has ${ask.parts} parts to run, but the owner's card could not be opened: ${r.error}`, steps].join("\n"); // prettier-ignore
  return `WAITING FOR THE OWNER: the security review of commit ${ask.commit.slice(0, 12)} has ${ask.parts} parts to run, more than its limit, so the owner is asked first. The owner's card is open: "Review all ${ask.parts} parts" or "Do not review now". Nothing was reviewed or pushed. Stop here; the owner's answer comes back to you.\n${steps}`; // prettier-ignore
}
