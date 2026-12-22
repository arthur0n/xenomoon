// #211 slice 2: a chat card that names its issue says it on the hub row and in its notification.
// The form goes through the real form tool (gate and board in a temp project); the Design, findings
// and pass cards are their wire messages as design-tool.js and pass-tool.js build them. Each card
// sits in a fake session, statusPayload reads it, and the hub notifier turns that status into text.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const scratch = mkdtempSync(path.join(tmpdir(), "xeno-formissue-"));
process.env.GAME_DIR = scratch;
const { makeFormTool } = await import("./form-tool.js");
const { makeTaskTool } = await import("./task-tool.js");
const { PASS_TITLE } = await import("./pass-tool.js");
const { statusPayload } = await import("../core/http/status.js");
const { makeNotifier } = await import("../features/hub/notifier.js");
const { PASS_TOOL } = await import("../../lib/permission-buttons.js");

beforeEach(() => {
  rmSync(path.join(scratch, ".xenomoon"), { recursive: true, force: true });
});

const ENV = { name: "alpha-app", path: scratch, domain: "webapp", port: 1, pid: 1 };

/** @param {Record<string, unknown>} input */
async function tasks(input) {
  await makeTaskTool(() => {}).handler(/** @type {any} */ (input), {});
}

/** The wire message of the form card the real form tool opens. @param {Record<string, unknown>} over */
async function formCard(over) {
  /** @type {Record<string, unknown>[]} */
  const opened = [];
  /** @type {import("../../lib/types.js").WaitFor} */
  const waitFor = async (type, payload) => {
    opened.push({ type, id: 1, ...payload, boot: "b" });
    return { values: {} };
  };
  const tool = makeFormTool(waitFor, /** @type {any} */ ({ take: () => "main" }), () => {});
  const fields = [{ id: "colour", label: "Colour", type: "text" }];
  const why = "The theme is built next and needs its colour.";
  await tool.handler(/** @type {any} */ ({ title: "Pick the colour", description: why, fields, ...over }), {}); // prettier-ignore
  assert.equal(opened.length, 1, "the form opened");
  return /** @type {Record<string, unknown>} */ (opened[0]);
}

/** Hub row line and notification [title, body] of a project whose one session shows `msg`.
 * @param {Record<string, unknown>} msg */
async function shown(msg) {
  const session = { key: "k", pending: new Map([[1, { type: msg.type, resolve: () => {}, msg }]]), busy: { value: false }, lastLine: "", runningAgents: 0, activitySeq: 1 }; // prettier-ignore
  const status = statusPayload(
    [
      /** @type {import("../core/http/status.js").StatusSession} */ (
        /** @type {unknown} */ (session)
      ),
    ],
    0,
    ENV,
  );
  /** @type {NodeJS.ProcessEnv[]} */
  const calls = [];
  const run = async (/** @type {string} */ _f, /** @type {string[]} */ _a, /** @type {{ env: NodeJS.ProcessEnv }} */ { env }) => { calls.push(env); return { status: 0, stdout: "", stderr: "" }; }; // prettier-ignore
  const n = makeNotifier({ platform: "darwin", run, log: () => {} });
  await n.onRowChange("r1", { kind: "stream", status });
  return [status.lastLine, ...calls.map((e) => [e.XM_TITLE, e.XM_BODY])];
}

test("a form naming its issue: the card carries it; row '#N: <title>', title names the issue", async () => {
  await tasks({ op: "flow", issue: 207, to: "design" });
  const msg = await formCard({ issue: "207" });
  assert.equal(/** @type {{ issue?: unknown }} */ (msg.input).issue, 207);
  const line = "#207: Pick the colour";
  assert.deepEqual(await shown(msg), [line, ["alpha-app: #207 waits for you", line]]);
});

test("a form naming no issue carries the one open flow issue", async () => {
  await tasks({ op: "flow", issue: 207, to: "design" });
  const msg = await formCard({});
  assert.equal(/** @type {{ issue?: unknown }} */ (msg.input).issue, 207);
});

test("a form with no issue and none open stays as today", async () => {
  const msg = await formCard({});
  assert.equal("issue" in /** @type {object} */ (msg.input), false);
  const line = "Pick the colour";
  assert.deepEqual(await shown(msg), [line, ["alpha-app needs you", line]]);
});

test("the Design and findings screens say what to do; the body keeps the 200-character cut", async () => {
  const design = { type: "design", id: 1, input: { screen: "design", issue: "207", title: "Design of #207" }, boot: "b" }; // prettier-ignore
  const ask = "#207: Approve or change the Design.";
  assert.deepEqual(await shown(design), [ask, ["alpha-app: #207 waits for you", ask]]);
  const findings = { type: "design", id: 1, input: { screen: "findings", issue: 207, title: "x" }, boot: "b" }; // prettier-ignore
  const answer = "#207: Answer the findings on the Design.";
  assert.deepEqual(await shown(findings), [answer, ["alpha-app: #207 waits for you", answer]]);
  const long = { type: "form", id: 1, input: { title: "y".repeat(300), issue: 207 }, boot: "b" };
  const [, [, body]] = /** @type {[string, string[]]} */ (await shown(long));
  assert.equal(body, `#207: ${"y".repeat(194)}…`);
});

test("the pass card names its issue; any other permission card stays as today", async () => {
  const input = { title: PASS_TITLE, issue: 207, frameworkIssue: 5, command: "ls", cwd: "/" };
  const pass = { type: "permission", id: 1, toolName: PASS_TOOL, input, boot: "b" };
  const line = `#207: ${PASS_TITLE}`;
  assert.deepEqual(await shown(pass), [line, ["alpha-app: #207 waits for you", line]]);
  const other = { type: "permission", id: 1, toolName: "mcp__ui__tasks", input: { issue: 207 }, boot: "b" }; // prettier-ignore
  assert.deepEqual(await shown(other), [
    "mcp__ui__tasks",
    ["alpha-app needs you", "mcp__ui__tasks"],
  ]);
});
