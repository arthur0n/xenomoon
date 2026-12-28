// The ask tool's kind "remove-issues" (#296): the owner asked to remove issues from the board, and
// the main session files ONE card that names them all; the owner's Yes on it removes them. The
// server writes the card (tasks-store.remove.js openRemoval). It opens at any step and beside any
// other open card: this kind goes around the chat's one-card rule (chatBusy) and the question gate
// (refuseQuestion), and calls no GitHub.
import { z } from "zod";
import { readTasks, writeTasks } from "../features/tasks/tasks-store.js";
import { openRemoval } from "../features/tasks/tasks-store.remove.js";
import { issueLabel } from "../../lib/issue-ref.js";
import { resolveToolIssue } from "./issue-ctx.js";

/** @typedef {{ content: { type: "text", text: string }[], isError?: true }} ToolResult */

/** The ask tool's `issues` field: the issues of a removal card. */
export const ISSUES_FIELD = z
  .array(z.union([z.number(), z.string()]))
  .optional()
  .describe(
    'kind "remove-issues" only: every issue the owner asked to remove from the board, e.g. [84, 85]. One card names them all.',
  );

/** @param {string} text @returns {ToolResult} */
const fail = (text) => ({ content: [{ type: "text", text }], isError: true });

/**
 * File the removal card of the issues the owner named. Main session only. An issue that is not on
 * the board is told back and left off the card; an earlier open removal card closes.
 * @param {(obj: import("../../lib/types.js").OutMsg) => void} send
 * @param {{ issues?: (number | string)[], _by?: string }} input @param {string} [key] the asking session
 * @returns {ToolResult} */
export function askRemoval(send, input, key) {
  if (input._by !== "main")
    return fail('ask refused: kind "remove-issues" is for the main session only. Tell the main session that the owner asked to remove the issues.'); // prettier-ignore
  const raw = Array.isArray(input.issues) ? input.issues : [];
  if (!raw.length)
    return fail('ask refused: kind "remove-issues" needs issues, every issue the owner named: issues:[84, 85].'); // prettier-ignore
  const list = readTasks();
  /** @type {string[]} */
  const keys = [];
  /** @type {string[]} */
  const bad = [];
  for (const one of raw) {
    const r = resolveToolIssue(one, list);
    if (r.ok) keys.push(r.key);
    else bad.push(String(one));
  }
  const unread = bad.length ? ` Not read as an issue: ${bad.join(", ")}.` : "";
  // No issue read at all is no order: the board stays as it is, the earlier card stays open.
  if (!keys.length) return fail(`ask refused: no issue number in issues; nothing changed.${unread}`); // prettier-ignore
  const res = openRemoval(list, keys, { agent: input._by, askedBy: key, now: new Date().toISOString() }); // prettier-ignore
  // Written also when refused: the newer order closed the earlier removal card.
  if (res.list !== list) {
    writeTasks(res.list);
    send({ type: "tasks", tasks: res.list });
  }
  if ("error" in res) return fail(`ask refused: ${res.error}${unread}`);
  const off = res.off.length ? ` Not on the board, so not on the card: ${res.off.map(issueLabel).join(", ")}; tell the owner.` : ""; // prettier-ignore
  return {
    content: [
      {
        type: "text",
        text:
          `Removal card ${res.card} is shown in the chat.${off}${unread} Stop and wait: the owner's answer arrives as a turn. ` +
          "Do not remove or move these issues yourself; his Yes removes them. Write no message after this card in this turn.",
      },
    ],
  };
}
