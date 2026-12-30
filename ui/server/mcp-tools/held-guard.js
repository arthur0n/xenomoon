// One issue, one session (#271): the one check of the agent tool entries that write on an issue's
// flow or its records, beside the tasks tool (tasks-store.js flowOp) and the publish tool, which
// ask heldRefusalFor themselves. The caller's session is the session's SDK id (#327), the one
// makeTaskTool gets (ui-server.js); an issue another live session holds is refused before the
// tool's handler runs, so nothing is written. The owner's answers and the server's own writes never
// come through these handlers.
import { heldRefusalFor, readTasks } from "../features/tasks/tasks-store.js";
import { resolveToolIssue } from "./issue-ctx.js";
import { sessionNow } from "../core/session-ref.js";

/** @typedef {Record<string, unknown>} ToolArgs */
/** What a call writes on: its issue and the name the refusal gives the call, or undefined (no write
 * on an issue). @typedef {(args: ToolArgs) => { issue: unknown, what: string } | undefined} WritesOn */

/** Is `v` an issue a call gave? @param {unknown} v @returns {v is string | number} */
const given = (v) => (typeof v === "number" || typeof v === "string") && String(v).trim() !== "";

/** The tool entries that write on an issue (by tool name), and what each call writes on. */
export const HELD_WRITES = /** @type {Record<string, WritesOn>} */ ({
  // Every op saves on the issue's flow: the Design, the findings, the publish, a drop or undrop.
  design: (a) => ({ issue: a.issue, what: `design op "${String(a.op)}"` }),
  // A design attack saves on the flow; a pr-review keeps its review there and may send it to Fix.
  // Any other kind (review, audit) writes nothing on the issue.
  codex: (a) =>
    a.kind === "adversarial-review" || a.kind === "pr-review"
      ? { issue: a.issue, what: `codex ${a.kind}` }
      : undefined,
  // A run that exits 0 clears the issue's blocked mark.
  pass: (a) => ({ issue: a.issue, what: "pass" }),
  reject_finding: (a) => ({ issue: a.issue, what: "reject_finding" }),
  // Saves the review-comments table on the issue's flow task (writeComments → writeFlowRecord).
  pr_comments: (a) => ({ issue: a.issue, what: "pr_comments" }),
  // land and a client record write in the issue's change folder or hold on its flow; search reads.
  library: (a) =>
    a.action === "land" || (a.action !== "search" && a.audience === "client")
      ? { issue: a.issue, what: `library ${String(a.action)}` }
      : undefined,
});

/** Why a write of `what` on issue `raw` is refused for session `session` (another live session
 * holds it), or undefined: no session, no issue, or an issue the board cannot name (the tool says
 * why itself). @param {unknown} raw @param {string | undefined} session @param {string} what
 * @returns {string | undefined} */
export function heldToolRefusal(raw, session, what) {
  if (!session || !given(raw)) return undefined;
  const board = readTasks();
  const r = resolveToolIssue(raw, board);
  return r.ok ? heldRefusalFor(board, r.key, session, what) : undefined;
}

/**
 * The tools with HELD_WRITES' check put before each handler of a tool named there; the others as
 * they are. @template {{ name: string, handler: (args: never, extra: never) => Promise<unknown> }} T
 * @param {T[]} tools @param {import("../core/session-ref.js").SessionRef} session the session's
 *   SDK id or its reader (#327), read at each call
 * @returns {T[]}
 */
export function guardHeld(tools, session) {
  return tools.map((def) => {
    const writesOn = HELD_WRITES[def.name];
    if (!writesOn) return def;
    const run = /** @type {(args: unknown, extra: unknown) => Promise<unknown>} */ (def.handler);
    /** @param {unknown} args @param {unknown} extra */
    const handler = async (args, extra) => {
      const w = writesOn(/** @type {ToolArgs} */ (args ?? {}));
      const held = w && heldToolRefusal(w.issue, sessionNow(session), w.what);
      if (held) return { content: [{ type: "text", text: `${held} Nothing was written.` }] };
      return run(args, extra);
    };
    return /** @type {T} */ ({ ...def, handler });
  });
}
