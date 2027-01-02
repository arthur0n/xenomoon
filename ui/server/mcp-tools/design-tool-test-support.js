// Test support for the design tool tests (#113, #111), not a test file itself: result readers,
// a fixed Design, fixed findings, and an issue moved to Design (and attacked) with the real tasks
// tool. Import it with `await import` AFTER setting GAME_DIR to a temp dir.
import assert from "node:assert/strict";
import { readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { makeTaskTool } from "./task-tool.js";
import { writeFlowRecord } from "../features/tasks/tasks-store.js";
import { approve, checkDesign, saveAttack } from "../features/tasks/design-record.js";
import { PROJECT_DIR } from "../core/config.js";
import { writeWaysOfWorking } from "../../lib/ways-of-working.js";

/** First text block of a tool result. @param {unknown} r @returns {string} */
export function textOf(r) {
  return /** @type {{ content: { text?: string }[] }} */ (r).content[0]?.text ?? "";
}
/** @param {unknown} r @returns {boolean} */
export function isError(r) {
  return /** @type {{ isError?: boolean }} */ (r).isError === true;
}

/** Move an issue with the real tasks tool, asserting no refusal.
 * @param {number} issue @param {string} [to] */
export async function moveTo(issue, to) {
  const t = makeTaskTool(() => undefined);
  const r = await t.handler(
    /** @type {any} */ ({ op: "flow", issue, to, why: "The owner must choose.", _by: "main" }),
    {},
  );
  assert.ok(!isError(r), textOf(r));
}

export const LINES = {
  ui: "no change",
  api: "no change",
  server: "one function",
  db: "no change",
  external: "no change",
  deploy: "no change",
  test: "unit test: existing a.test.js. For this change, prove it works with npm test",
  notDelivered: "none",
};
export const SLICES = [
  { title: "First", text: "do one" },
  { title: "Second", text: "do two" },
];

/** The project's default stop recorded (#278: a move into Contract saves the issue's stop, and
 * with no card and no default it is refused). */
export function recordDefaultStop() {
  const ways = { way: "push-to-main", main: "main", goLive: "none", defaultStop: "push" };
  assert.ok(writeWaysOfWorking(PROJECT_DIR, ways), "the default stop could not be recorded");
}

/** An issue at Design. @param {number} issue */
export async function atDesign(issue) {
  await moveTo(issue);
  await moveTo(issue, "triage");
  await moveTo(issue, "direction");
  recordDefaultStop();
  await moveTo(issue, "contract");
  await moveTo(issue, "design");
}

/** An issue at Design with an approved Design and a saved attack.
 * @param {number} issue @param {{ id: string, severity: "P0" | "P1" | "P2" | "P3", text: string }[]} findings */
export async function attacked(issue, findings) {
  await atDesign(issue);
  const checked = checkDesign({ lines: LINES, slices: SLICES });
  assert.ok(checked.design, checked.error);
  const design = checked.design;
  const a = writeFlowRecord(issue, (f) =>
    approve(f, design, { slices: { 1: "approve", 2: "approve" } }, "2026-11-28T10:00:00Z"),
  );
  assert.ok("state" in a, "error" in a ? a.error : "");
  const s = writeFlowRecord(issue, (f) =>
    saveAttack(f, /** @type {any} */ (findings), "2026-11-28T10:05:00Z"),
  );
  assert.ok("state" in s, "error" in s ? s.error : "");
}

export const FINDINGS = [
  { id: "F1", severity: /** @type {const} */ ("P0"), text: "orig one" },
  { id: "F2", severity: /** @type {const} */ ("P1"), text: "orig two" },
  { id: "F3", severity: /** @type {const} */ ("P2"), text: "orig three" },
  { id: "F4", severity: /** @type {const} */ ("P3"), text: "orig four" },
];
/** The MCP request extra the CLI sends with a tools/call: the call's tool_use id under `_meta`
 * (session-permissions.js reads it). @param {string} id */
export const toolUseExtra = (id) => ({ _meta: { "claudecode/toolUseId": id } });

/** What canUseTool does for an allowed form or design call before its handler runs: store the
 * caller's label under the call's tool_use id. Returns the extra to pass to the handler.
 * @param {import("../core/session-permissions.js").CallerQueue} callers @param {string} toolName
 * @param {string} agent @param {string} id */
export function dispatched(callers, toolName, agent, id) {
  callers.push(toolName, agent, id);
  return toolUseExtra(id);
}

/** @param {string} id */
export const say = (id) => ({
  id,
  wrong: `w${id}`,
  happens: `h${id}`,
  suggests: `s${id}`,
  upside: `u${id}`,
  downside: `d${id}`,
  view: /** @type {const} */ ("agree"),
  why: `y${id}`,
});

/** The codex tool's test rig, shared by codex-tool.test.js and codex-tool.design.test.js. The
 * caller sets GAME_DIR, CODEX_ENABLED and CODEX_COMPANION=`stub` BEFORE importing the tool, then
 * passes the tool factory in. `installRecorder` makes the stub record its argv to `argv.json`.
 * @param {{ tmp: string, stub: string, makeCodexTool: typeof import("./codex-tool.js").makeCodexTool, projectDir: string }} o */
export function codexRig({ tmp, stub, makeCodexTool, projectDir }) {
  /** @typedef {import("../../lib/types.js").OutMsg} OutMsg */
  const ARGV_FILE = path.join(tmp, "argv.json");
  return {
    ARGV_FILE,
    TASK_HEAD: ["task", "--cwd", projectDir, "--effort", "high", "--json"],
    /** @returns {{ send: (o: OutMsg) => void, msgs: OutMsg[] }} */
    makeSend() {
      /** @type {OutMsg[]} */
      const msgs = [];
      return { send: (o) => msgs.push(o), msgs };
    },
    /** Call the tool and return its text result. Optional keys are spread in explicitly because
     * the SDK's InferShape keeps them required-as-`| undefined` (same trick as hermes-tool.test.js).
     * @param {{ kind?: "review" | "adversarial-review" | "audit", base?: string, scope?: "auto" | "working-tree" | "branch", focus?: string, cwd?: string, effort?: "low" | "medium" | "high" | "xhigh", only?: string, issue?: string | number, businessRules?: string }} input
     * @param {(o: OutMsg) => void} send @returns {Promise<string>} */
    async run(input, send) {
      const t = makeCodexTool(send);
      const res = await t.handler(
        {
          kind: undefined,
          base: undefined,
          scope: undefined,
          focus: undefined,
          cwd: undefined,
          effort: undefined,
          only: undefined,
          issue: undefined,
          businessRules: undefined,
          ...input,
        },
        {},
      );
      return /** @type {{ content: { text?: string }[] }} */ (res).content[0]?.text ?? "";
    },
    /** The review files the tool parked under the project's .xenomoon/codex/. @returns {string[]} */
    parked() {
      const dir = path.join(tmp, ".xenomoon", "codex");
      try {
        return readdirSync(dir).map((f) => path.join(dir, f));
      } catch {
        return [];
      }
    },
    /** Like a plain stub, but records argv (as a JSON array) to ARGV_FILE. The file's absence
     * after a call is the proof that nothing spawned. @param {unknown} payload */
    installRecorder(payload) {
      rmSync(ARGV_FILE, { force: true });
      writeFileSync(
        stub,
        `import { writeFileSync } from "node:fs";\n` +
          `writeFileSync(${JSON.stringify(ARGV_FILE)}, JSON.stringify(process.argv.slice(2)));\n` +
          `process.stdout.write(${JSON.stringify(JSON.stringify(payload))});\n`,
        "utf8",
      );
    },
    /** The argv the last recorded spawn received. @returns {string[]} */
    recorded() {
      const v = /** @type {unknown} */ (JSON.parse(readFileSync(ARGV_FILE, "utf8")));
      assert.ok(Array.isArray(v), "recorded argv is an array");
      return v.map(String);
    },
  };
}
