// Design tool (issue #113): shows the owner the fixed-shape Design screen and the screen of
// Codex's findings on it, blocks until he answers, and writes his answers through the one
// writer of the flow record (tasks-store.js writeFlowRecord). Called by the main session, or by
// the Design agent in the foreground for the design and findings screens.
import { tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { refuseQuestion } from "./question-gate.js";
import { readTasks, writeFlowRecord } from "../features/tasks/tasks-store.js";
import { findOpenFlow } from "../features/tasks/flow-task.js";
import { canonicalIssue, fromLegacyTitle } from "../features/tasks/flow-machine.js";
import {
  DESIGN_LINES,
  answerFindings,
  approve,
  checkDesign,
  designReady,
  designStamp,
  isLoss,
  setPublished,
} from "../features/tasks/design-record.js";
import { publishDesign } from "../features/tasks/design-publish.js";
import { DESIGN_TOOL, PROJECT_DIR } from "../core/config.js";

/** @typedef {import("../../lib/types.js").FlowState} FlowState */
/** @typedef {import("../../lib/types.js").DesignFinding} DesignFinding */
/** @typedef {import("../../lib/types.js").DesignScreen} DesignScreen */
/** @typedef {import("../../lib/types.js").Reply} Reply */
/** @typedef {import("../../lib/types.js").WaitFor} WaitFor */
/** @typedef {import("../features/tasks/design-record.js").Design} Design */
/** @typedef {{ content: { type: "text", text: string }[], isError?: true }} Result */
/** @typedef {import("../../lib/types.js").FindingView} FindingView */
/** @typedef {{ id: string, wrong: string, happens: string, suggests: string, view: FindingView["view"], why: string }} FindingInput */
/** @typedef {import("../features/tasks/design-publish.js").PublishResult} PublishResult */
/** @typedef {(input: { issue: string, flow: FlowState }) => PublishResult} Publisher */

const TOOL_NAME = DESIGN_TOOL;

/** @type {Readonly<Record<DesignFinding["severity"], "must fix" | "should fix" | "small">>} */
const SERIOUS = Object.freeze({ P0: "must fix", P1: "must fix", P2: "should fix", P3: "small" });

/** @param {string} text @returns {Result} */
const ok = (text) => ({ content: [{ type: "text", text }] });
/** @param {string} text @returns {Result} */
const refuse = (text) => ({ content: [{ type: "text", text }], isError: true });
/** @param {unknown} v */
const clean = (v) => (typeof v === "string" ? v.trim() : "");
/** @param {string[]} ids */
const list = (ids) => ids.join(", ") || "none";

/** The publisher of the tool when none is injected: the PROJECT's repo, never process.cwd().
 * @type {Publisher} */
const defaultPublish = (input) => publishDesign({ ...input, projectDir: PROJECT_DIR });

/** The publish line when both comments were written. */
const PUBLISHED_LINE = "Design and Plan are on the issue.";

/** The Design or findings screen waiting for the owner, per issue, in this server process. Both
 * callers (main session, foreground Design agent) share it: one screen per issue at a time.
 * @type {Map<string, "design" | "findings">} */
const openScreens = new Map();

/**
 * Shows one screen of issue `key` and hands the reply to `answer`; refused, with no screen, while
 * another screen of the same issue waits. The lock is released on every exit (answer, closed
 * screen, thrown error).
 * @param {string} key @param {"design" | "findings"} screen
 * @param {() => Promise<Reply | undefined>} show @param {(reply: Reply | undefined) => Result} answer
 * @returns {Promise<Result>} */
async function oneScreen(key, screen, show, answer) {
  const open = openScreens.get(key);
  if (open)
    return refuse(
      `${screen} refused: the ${open} screen of #${key} is open and waits for the owner's answer. Wait for his answer to that screen, then call again.`,
    );
  openScreens.set(key, screen);
  try {
    return answer(await show());
  } finally {
    openScreens.delete(key);
  }
}

/**
 * Writes `write` into the issue's flow record only when its Design part still has the stamp
 * the screen was shown with. The check runs on the record writeFlowRecord itself read, in the
 * same synchronous update, so nothing written before it is overwritten unseen.
 * @param {string} key @param {string} stamp @param {(flow: FlowState) => { state?: FlowState, error?: string }} write */
function writeIfUnchanged(key, stamp, write) {
  return writeFlowRecord(key, (flow) =>
    designStamp(flow) === stamp
      ? write(flow)
      : {
          error: `The Design record of #${key} changed while the screen was open (a newer approval, attack or finding answer was saved): nothing was written. Show the screen again.`,
        },
  );
}

/**
 * The open flow of the issue, else why not.
 * @param {string | number} issue @param {string} what the op, for the refusal text
 * @returns {{ key: string, flow: FlowState } | { error: string }} */
function openFlowOf(issue, what) {
  const key = canonicalIssue(issue);
  if (!key)
    return {
      error: `${what} refused: issue "${issue}" is not a number. Send the issue as a number, e.g. 84.`,
    };
  const open = findOpenFlow(readTasks(), key);
  const flow = open && (open.flow ?? fromLegacyTitle(open.title));
  if (!flow)
    return {
      error: `${what} refused: #${key} has no open flow task. Start the flow of the issue first, with the tasks tool ({op:"flow", issue:${key}}).`,
    };
  return { key, flow };
}

/**
 * The open flow of the issue when it is at Design, else why not.
 * @param {string | number} issue @param {string} what the op, for the refusal text
 * @returns {{ key: string, flow: FlowState } | { error: string }} */
function flowAtDesign(issue, what) {
  const at = openFlowOf(issue, what);
  if ("error" in at) return at;
  const { key, flow } = at;
  if (flow.at !== "design")
    return {
      error: `${what} refused: #${key} is at "${flow.at}", not "design". The Design screens are shown only at the Design step: move the issue to Design with the tasks tool ({op:"flow", issue:${key}, to:"design"}) when the flow allows it, then show the screen.`,
    };
  return { key, flow };
}

/**
 * True when `given` answers every id with one of `allowed`, and names no other id.
 * @param {unknown} given @param {string[]} ids @param {string[]} allowed */
function answersExactly(given, ids, allowed) {
  if (!given || typeof given !== "object" || Array.isArray(given)) return false;
  const map = /** @type {Record<string, unknown>} */ (given);
  const keys = Object.keys(map);
  return (
    keys.length === ids.length &&
    ids.every((id) => Object.hasOwn(map, id) && allowed.includes(String(map[id])))
  );
}

/** The line that says what comes after the Design step's last write. @param {FlowState} flow */
function readyLine(flow) {
  const r = designReady(flow);
  return r.ready
    ? `#${flow.issue} is ready: move it to Plan with the tasks tool ({op:"flow", issue:${flow.issue}, to:"plan"}).`
    : `#${flow.issue} is not ready to leave Design: ${r.missing}`;
}

/**
 * Writes the Design and Plan comments from `flow.design` and saves the ids that came back.
 * The one publish path: the approval and op "publish" both call it. Never undoes anything.
 * @param {string} key @param {FlowState} flow @param {Publisher} publish @returns {string} */
function publishLine(key, flow, publish) {
  /** @type {PublishResult} */
  let res;
  try {
    res = publish({ issue: key, flow });
  } catch (e) {
    const error = /** @type {Error} */ (e).message;
    res = {
      ids: {},
      failed: [
        { kind: "design", error },
        { kind: "plan", error },
      ],
    };
  }
  const notes = res.failed.map(
    (f) => `the ${f.kind === "design" ? "Design" : "Plan"} comment is not on the issue: ${f.error}`,
  );
  if (Object.keys(res.ids).length > 0) {
    const saved = writeFlowRecord(key, (f) => setPublished(f, res.ids));
    if ("error" in saved) notes.push(`the comment ids were not saved: ${saved.error}`);
  }
  if (notes.length === 0) return PUBLISHED_LINE;
  return `${notes.join("; ")}. Then write them again with the design tool ({op:"publish", issue:${key}}).`;
}

/**
 * Op "publish": writes both comments again from the SAVED approved Design. No screen, no
 * change to the approval.
 * @param {string | number} issue @param {Publisher} publish @returns {Result} */
function publishSaved(issue, publish) {
  const at = openFlowOf(issue, "publish");
  if ("error" in at) return refuse(at.error);
  if (!at.flow.design)
    return refuse(
      `publish refused: #${at.key} has no approved Design. Show the Design to the owner with the design tool (op "design") and get his approval; the comments are written then.`,
    );
  const line = publishLine(at.key, at.flow, publish);
  return line === PUBLISHED_LINE ? ok(line) : refuse(line);
}

/** @param {Reply | undefined} reply */
const changeText = (reply) => clean(reply?.values?.change);

/**
 * Op "design": check the Design, show it, write the owner's approval.
 * @param {WaitFor} waitFor @param {Publisher} publish @param {string} agent the caller's label
 * @param {{ issue: string | number, title?: string, lines?: Record<string, string | undefined>, slices?: Array<{ title: string, text: string, together?: number[] }> }} args
 * @returns {Promise<Result>} */
async function showDesign(waitFor, publish, agent, { issue, title, lines, slices }) {
  const at = flowAtDesign(issue, "design");
  if ("error" in at) return refuse(at.error);
  const checked = checkDesign({ lines, slices, issue: at.key });
  if (!checked.design) return refuse(`design refused: ${checked.error}`);
  const design = checked.design;
  /** @type {DesignScreen} */
  const input = {
    screen: "design",
    issue: at.key,
    title: clean(title) || `Design of #${at.key}`,
    lines: DESIGN_LINES.map(({ id, label }) => ({ id, label, text: design.lines[id] })),
    slices: design.slices.map(({ n, title: t, text, together }) =>
      together ? { n, title: t, text, together: [...together] } : { n, title: t, text },
    ),
    loss: isLoss(design.lines.notDelivered),
  };
  const stamp = designStamp(at.flow);
  return oneScreen(
    at.key,
    "design",
    () => waitFor("design", { input, agent }),
    (reply) => designReply(at.key, design, reply, publish, stamp),
  );
}

/**
 * The owner's reply on the Design screen. Writes only on a complete all-"approve" answer.
 * On approval the Design and Plan comments are written AFTER the approval is saved.
 * @param {string} key @param {Design} design @param {Reply | undefined} reply
 * @param {Publisher} publish @param {string} stamp the record's designStamp when shown
 * @returns {Result} */
function designReply(key, design, reply, publish, stamp) {
  if (reply?.cancelled)
    return ok(
      `The owner closed the screen: the Design of #${key} is NOT approved. Show it again when he is back.`,
    );
  const ids = design.slices.map((s) => String(s.n));
  const given = /** @type {Record<string, string>} */ (reply?.values?.slices);
  if (!answersExactly(given, ids, ["approve", "change"]))
    return refuse(
      `The answer on the Design of #${key} was incomplete (every slice needs "approve" or "change"): nothing was written. Show the screen again.`,
    );
  const changed = ids.filter((id) => given[id] === "change");
  if (changed.length > 0)
    return ok(
      `The Design of #${key} is NOT approved: the owner asked to change slice ${list(changed)}. His words: ${changeText(reply) || "(none)"}`,
    );
  const answer = { slices: /** @type {Record<string, "approve">} */ (given) };
  if (reply?.values?.loss === "accept") Object.assign(answer, { loss: "accept" });
  const now = new Date().toISOString();
  const res = writeIfUnchanged(key, stamp, (flow) => approve(flow, design, answer, now));
  if ("error" in res) return refuse(res.error);
  const slices = design.slices.map((s) => `${s.n}. ${s.title}`).join("; ");
  const next = res.state.attack
    ? readyLine(res.state)
    : `Next: run the Codex design attack with this issue number (${key}).`;
  const published = publishLine(key, res.state, publish);
  return ok(`The Design of #${key} is approved. Slices: ${slices}. ${next}\n${published}`);
}

/**
 * Why the caller's findings do not match the saved attack, or undefined.
 * @param {DesignFinding[]} saved @param {FindingInput[] | undefined} given
 * @returns {string | undefined} */
function findingsMismatch(saved, given) {
  const rows = Array.isArray(given) ? given : [];
  const ids = saved.map((f) => f.id);
  const sent = rows.map((f) => String(f?.id ?? ""));
  const missing = ids.filter((id) => !sent.includes(id));
  const unknown = sent.filter((id) => !ids.includes(id));
  const twice = sent.filter((id, i) => sent.indexOf(id) !== i);
  const blank = rows
    .filter((f) => !clean(f?.wrong) || !clean(f?.happens) || !clean(f?.suggests))
    .map((f) => String(f?.id ?? ""));
  const noView = rows
    .filter((f) => f?.view !== "agree" && f?.view !== "disagree")
    .map((f) => String(f?.id ?? ""));
  const noWhy = rows.filter((f) => !clean(f?.why)).map((f) => String(f?.id ?? ""));
  const parts = [
    missing.length ? `missing: ${list(missing)}` : "",
    unknown.length ? `not in the saved attack: ${list(unknown)}` : "",
    twice.length ? `sent more than once: ${list(twice)}` : "",
    blank.length ? `a blank sentence in: ${list(blank)}` : "",
    noView.length ? `no view "agree" or "disagree" in: ${list(noView)}` : "",
    noWhy.length ? `a blank why in: ${list(noWhy)}` : "",
  ].filter(Boolean);
  if (parts.length === 0) return undefined;
  return `findings refused: ${parts.join("; ")}. Send each finding of the saved attack (${list(ids)}) once, with three plain sentences (wrong, happens, suggests) and your view: "agree" or "disagree" with one sentence why.`;
}

/**
 * Op "findings": show Codex's findings in plain words, write the owner's answer on each.
 * @param {WaitFor} waitFor @param {string} agent the caller's label
 * @param {{ issue: string | number, title?: string, findings?: FindingInput[] }} args
 * @returns {Promise<Result>} */
async function showFindings(waitFor, agent, { issue, title, findings }) {
  const at = flowAtDesign(issue, "findings");
  if ("error" in at) return refuse(at.error);
  const attack = at.flow.attack;
  if (!attack)
    return refuse(
      `findings refused: #${at.key} has no saved attack. Run the Codex design attack with the issue number (${at.key}) first.`,
    );
  const mismatch = findingsMismatch(attack.findings, findings);
  if (mismatch) return refuse(mismatch);
  const byId = new Map((findings ?? []).map((f) => [String(f.id), f]));
  /** @type {DesignScreen} */
  const input = {
    screen: "findings",
    issue: at.key,
    title: clean(title) || `Findings on the Design of #${at.key}`,
    findings: attack.findings.map((f) => {
      const g = /** @type {FindingInput} */ (byId.get(f.id));
      return {
        id: f.id,
        serious: SERIOUS[f.severity] ?? "must fix",
        wrong: clean(g.wrong),
        happens: clean(g.happens),
        suggests: clean(g.suggests),
        original: f.text,
        view: g.view,
        why: clean(g.why),
      };
    }),
  };
  /** @type {Record<string, FindingView>} */
  const views = {};
  for (const f of input.findings) views[f.id] = { view: f.view, why: f.why };
  const stamp = designStamp(at.flow);
  return oneScreen(
    at.key,
    "findings",
    () => waitFor("design", { input, agent }),
    (reply) => findingsReply(at.key, attack.findings, reply, stamp, views),
  );
}

/**
 * The owner's reply on the findings screen. Writes only on a complete answer.
 * @param {string} key @param {DesignFinding[]} saved @param {Reply | undefined} reply
 * @param {string} stamp the record's designStamp when shown
 * @param {Record<string, FindingView>} views the agent's view of each finding, by id
 * @returns {Result} */
function findingsReply(key, saved, reply, stamp, views) {
  if (reply?.cancelled)
    return ok(
      `The owner closed the screen: the findings on #${key} are NOT answered. Show them again when he is back.`,
    );
  const ids = saved.map((f) => f.id);
  const given = /** @type {Record<string, "change" | "leave">} */ (
    reply?.values?.findings ?? (ids.length === 0 ? {} : undefined)
  );
  if (!answersExactly(given, ids, ["change", "leave"]))
    return refuse(
      `The answer on the findings of #${key} was incomplete (every finding needs "change" or "leave"): nothing was written. Show the screen again.`,
    );
  const now = new Date().toISOString();
  const res = writeIfUnchanged(key, stamp, (flow) => answerFindings(flow, given, now, views));
  if ("error" in res) return refuse(res.error);
  const change = ids.filter((id) => given[id] === "change");
  const leave = ids.filter((id) => given[id] === "leave");
  const words = change.length ? ` His words: ${changeText(reply) || "(none)"}` : "";
  const against = ids.filter((id) => (views[id]?.view === "agree") === (given[id] === "leave"));
  const differ = against.length ? ` Against your view: ${list(against)}.` : "";
  return ok(
    `The owner answered the findings on #${key}. To change: ${list(change)}.${words} Left: ${list(leave)}.${differ} ${readyLine(res.state)}`,
  );
}

const LINES = z
  .object({
    ui: z.string().optional(),
    api: z.string().optional(),
    server: z.string().optional(),
    db: z.string().optional(),
    external: z.string().optional(),
    deploy: z.string().optional(),
    test: z.string().optional().describe("Test and proof"),
    notDelivered: z
      .string()
      .optional()
      .describe('What the contract asked and this Design does not deliver, or "none"'),
  })
  .describe('The eight text lines; each says what changes there, or "no change"');

const DESCRIPTION =
  "Called by the main session, or by the Design agent in the foreground for the design and " +
  "findings screens. Shows the owner an issue's technical Design, or Codex's " +
  "findings on it, on a fixed screen, and BLOCKS until he answers. The issue must have an open " +
  'flow task at the step "design". ' +
  'op "design": the Design has nine lines: eight texts (ui, api, server, db, external, deploy, ' +
  'test, notDelivered), each saying what changes there or "no change" (notDelivered: what the ' +
  'contract asked and this Design does not deliver, or "none"), and the slices. A slice is one ' +
  "behaviour through every layer it needs; never a layer (UI, API) on its own. A slice may " +
  "carry together: the numbers of the other slices it can be built together with (one side is " +
  "enough; the tool adds the other). The owner " +
  'answers "approve" or "change" per slice; when every slice is approved this tool writes the ' +
  "approval. The owner's approval is written by this tool only. " +
  'op "findings": after the Codex design attack is saved, send each saved finding id once with ' +
  "three plain sentences (wrong: what is wrong; happens: what happens because of it; suggests: " +
  'what Codex suggests) and your view of it (view: "agree" or "disagree"; why: one sentence), ' +
  "shown under the finding; a finding without a view or a why is refused. The owner answers " +
  '"change" or "leave" per finding and this tool writes his answers with your views; the reply ' +
  "names the findings he answered against your view. " +
  'op "publish": writes the Design and Plan comments on the issue again from the saved approved ' +
  "Design (they are written on every approval; use it when that write failed). No screen.";

/**
 * @param {WaitFor} waitFor
 * @param {import("../core/connection.js").LiveSession["log"]} log
 * @param {import("../core/session-permissions.js").CallerQueue} callers the label of each allowed
 *   call, stored by canUseTool under its tool_use id (the form tool takes its own the same way)
 * @param {Publisher} [publish] writes the Design and Plan comments; default: the project's repo
 */
export function makeDesignTool(waitFor, log, callers, publish = defaultPublish) {
  return tool(
    "design",
    DESCRIPTION,
    {
      op: z
        .enum(["design", "findings", "publish"])
        .describe('Which screen to show; "publish" shows none'),
      issue: z.union([z.number(), z.string()]).describe("The issue number, e.g. 84"),
      title: z.string().optional().describe("Screen header, a few words"),
      lines: LINES.optional().describe('op "design" only'),
      slices: z
        .array(
          z.object({
            title: z.string(),
            text: z.string(),
            together: z
              .array(z.number())
              .optional()
              .describe(
                "The numbers (1-based, by position) of the other slices this slice can be built together with",
              ),
          }),
        )
        .optional()
        .describe('op "design" only: the slices in order; each one behaviour through its layers'),
      findings: z
        .array(
          z.object({
            id: z.string().describe("A finding id of the saved attack"),
            wrong: z.string().describe("What is wrong, one plain sentence"),
            happens: z.string().describe("What happens because of it, one plain sentence"),
            suggests: z.string().describe("What Codex suggests, one plain sentence"),
            view: z
              .enum(["agree", "disagree"])
              .describe("Your view of the finding: agree (change the Design) or disagree"),
            why: z.string().describe("Why you agree or disagree, one plain sentence"),
          }),
        )
        .optional()
        .describe('op "findings" only: every finding of the saved attack, once'),
    },
    async (args, extra) => {
      // Taken first, before any branch: a publish or a refused call consumes its own label (the
      // one canUseTool stored under this call's tool_use id, read from extra._meta).
      const agent = callers.take(TOOL_NAME, extra);
      if (args.op === "publish") return publishSaved(args.issue, publish);
      const refused = refuseQuestion({
        issue: args.issue,
        toolName: TOOL_NAME,
        agent,
        question: args.title ?? `design ${args.op}`,
        log,
      });
      if (refused) return refused;
      return args.op === "findings"
        ? showFindings(waitFor, agent, args)
        : showDesign(waitFor, publish, agent, args);
    },
  );
}
