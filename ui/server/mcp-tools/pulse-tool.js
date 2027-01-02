// mcp__ui__pulse — the Hive's read/nudge handle on the ambient landing sweep.
//
// Deliberately NARROW. Pulse is a fallback that works whether or not the Hive thinks about it, so
// this tool cannot make it do more: there is no "run these extra checks" op and no way to add a
// check at runtime. `propose_check` files a QUESTION for the human instead — a new check is a
// human-approved change to the code, which is what keeps Pulse from quietly growing its own
// surface area and becoming a second Autonomous Mode.
import { tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { readPulse, armPulse, disarmPulse } from "../features/pulse/pulse-store.js";
import { beatNow, publish } from "../features/pulse/pulse-control.js";
import { addQuestion } from "../features/tasks/tasks-store.js";
import { MAX_TRADE_OFF } from "../../lib/question-preset.js";

/** @typedef {import("../../lib/types.js").OutMsg} OutMsg */

/** A tool text result. @param {string} text */
const ok = (text) => ({ content: [{ type: /** @type {const} */ ("text"), text }] });

/** @param {import("../../lib/types.js").Pulse} p @returns {string} */
function summarize(p) {
  const state = !p.active ? "off" : p.sleeping ? "sleeping" : "armed";
  return (
    `pulse ${state} · beats ${p.beats} · last found ${p.found} (${p.suppressed} unchanged) · ` +
    `flat ${p.flatBeats} · scope ${p.scope}` +
    (p.nextBeatAt ? ` · next ${p.nextBeatAt}` : "") +
    (p.lastError ? ` · last error: ${p.lastError}` : "")
  );
}

/** An input for what the owner gains or loses by one answer (#350).
 * @param {"gains" | "loses"} verb @param {"approve" | "reject"} answer */
const tradeOff = (verb, answer) =>
  z
    .string()
    .optional()
    .describe(
      `propose_check only, required: what the owner ${verb} by answering "${answer}", at most ${MAX_TRADE_OFF} characters.`,
    );

/** @param {(o: OutMsg) => void} send */
export function makePulseTool(send) {
  return tool(
    "pulse",
    "Read or nudge Pulse, the ambient landing sweep that reports work which finished but never " +
      "landed (unpushed branches, idle PRs, issues waiting on the human). " +
      'op:"status" reads it · op:"now" forces one beat · op:"arm"/"disarm" toggles it · ' +
      'op:"propose_check" files a question asking the human to approve a NEW check (you cannot ' +
      "add one yourself — that is deliberate); it needs `proposal`, `why`, and for " +
      "each answer what it does (`approve`, `reject`), its upside and its downside; it is refused " +
      "without them, naming the missing part.",
    {
      op: z.enum(["status", "now", "arm", "disarm", "propose_check"]),
      proposal: z
        .string()
        .optional()
        .describe('propose_check only: the check to add, e.g. "flag release tags never pushed"'),
      why: z
        .string()
        .optional()
        .describe(
          "propose_check only, required: why the owner is asked now — what the sweep misses today that this check would catch.",
        ),
      approve: z
        .string()
        .optional()
        .describe(
          'propose_check only, required: what answering "approve" does, e.g. "a builder adds the check to the sweep code".',
        ),
      reject: z
        .string()
        .optional()
        .describe(
          'propose_check only, required: what answering "reject" does, e.g. "the sweep stays as it is; the gap stays unreported".',
        ),
      approveUpside: tradeOff("gains", "approve"),
      approveDownside: tradeOff("loses", "approve"),
      rejectUpside: tradeOff("gains", "reject"),
      rejectDownside: tradeOff("loses", "reject"),
    },
    async (input) => {
      const now = new Date().toISOString();
      if (input.op === "status") return ok(summarize(readPulse()));

      if (input.op === "arm") {
        const state = armPulse(now);
        publish();
        void beatNow(); // arming runs a sweep immediately — the "opens the session" behaviour
        return ok(`armed. ${summarize(state)}`);
      }

      if (input.op === "disarm") {
        const state = disarmPulse(now);
        publish();
        return ok(`disarmed. ${summarize(state)}`);
      }

      if (input.op === "now") {
        await beatNow();
        return ok(summarize(readPulse()));
      }

      const proposal = (input.proposal ?? "").trim();
      if (!proposal) return ok("propose_check needs a `proposal` describing the check.");
      // addQuestion coalesces on the normalized title, so proposing the same check twice does not
      // stack a second card on the board.
      // The one card check (#230) refuses it without a why or an answer's meaning, upside or downside (#350).
      const { list, refusal } = addQuestion({
        question: `Add a Pulse check: ${proposal}`,
        options: [
          { label: "approve", meaning: input.approve, upside: input.approveUpside, downside: input.approveDownside }, // prettier-ignore
          { label: "reject", meaning: input.reject, upside: input.rejectUpside, downside: input.rejectDownside }, // prettier-ignore
        ],
        agent: "main",
        now,
        why: input.why,
      });
      if (refusal) return { ...ok(`propose_check refused: ${refusal}`), isError: true };
      send({ type: "tasks", tasks: list });
      return ok(`filed for the human: "${proposal}". A check lands only once they approve it.`);
    },
  );
}
