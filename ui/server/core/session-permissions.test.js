// Who may call the Design tool (#113, plan row 5): the main session is allowed with no prompt; a
// call labelled as a sub-agent, or carrying the SDK's sub-agent id, gets a deny result that says the
// Design is shown by the main session; another tool is not touched by this rule. The approver is
// called directly with fakes, no session and no screen. GAME_DIR is a temp dir.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const project = mkdtempSync(path.join(tmpdir(), "xm-sessperm-"));
process.env.GAME_DIR = project;
after(() => {
  rmSync(project, { recursive: true, force: true });
});

const { makeCanUseTool } = await import("./session-permissions.js");
const { DESIGN_TOOL, FORM_TOOL } = await import("./config.js");

/** Build an approver whose waitFor and log record their calls.
 * @param {Map<string, string>} [agentByTool] */
function setup(agentByTool = new Map()) {
  /** @type {unknown[]} */
  const waited = [];
  /** @type {string[]} */
  const formAgentQueue = [];
  const canUse = makeCanUseTool({
    session: /** @type {any} */ ({ policy: "ask", autonomousActive: false }),
    sessionAllowed: new Set(),
    waitFor: /** @type {any} */ (
      async (/** @type {string} */ kind) => {
        waited.push(kind);
        return {};
      }
    ),
    log: () => undefined,
    agentByTool,
    formAgentQueue,
  });
  /** @param {string} tool @param {Record<string, unknown>} input @param {{ agentID?: string }} [extra] */
  const call = async (tool, input, extra = {}) => {
    const r = await canUse(tool, input, {
      toolUseID: "tu1",
      requestId: "r1",
      signal: new AbortController().signal,
      ...extra,
    });
    assert.ok(r, "the approver returned no decision");
    return r;
  };
  return { canUse: call, waited, formAgentQueue };
}

const opts = (/** @type {{ agentID?: string }} */ extra = {}) => extra;
const INPUT = { op: "design", issue: 113 };

void test("design tool: the main session is allowed and nothing is asked", async () => {
  const { canUse, waited } = setup();
  const r = await canUse(DESIGN_TOOL, INPUT, opts());
  assert.equal(r.behavior, "allow");
  assert.deepEqual(waited, []);
});

void test("design tool: a call labelled as a sub-agent is denied with the main-session message", async () => {
  const { canUse, waited } = setup(new Map([["tu1", "developer"]]));
  const r = await canUse(DESIGN_TOOL, INPUT, opts());
  assert.equal(r.behavior, "deny");
  assert.match(/** @type {{ message: string }} */ (r).message, /shown by the main session/);
  assert.deepEqual(waited, []);
});

void test("design tool: no label but the SDK sub-agent id is set is denied too", async () => {
  const { canUse } = setup();
  const r = await canUse(DESIGN_TOOL, INPUT, opts({ agentID: "sub-42" }));
  assert.equal(r.behavior, "deny");
  assert.match(/** @type {{ message: string }} */ (r).message, /shown by the main session/);
});

void test("design rule does not touch another tool: the form tool from a sub-agent is allowed", async () => {
  const { canUse, formAgentQueue } = setup(new Map([["tu1", "developer"]]));
  const r = await canUse(FORM_TOOL, { title: "x" }, opts({ agentID: "sub-42" }));
  assert.equal(r.behavior, "allow");
  assert.deepEqual(formAgentQueue, ["developer"]);
});
