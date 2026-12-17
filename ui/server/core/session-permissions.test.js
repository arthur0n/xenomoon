// Who may call the Design tool (#113 plan row 5, widened by #111 plan row 1a): the main session,
// every op, with no prompt; the foreground senior-analyst, ops design and findings only; every
// other caller (another agent, a background senior-analyst, an untracked worker with the SDK's
// sub-agent id) gets a deny result that says what to do instead. A sub-agent's design attack
// (mcp__ui__codex with design) without issue is refused before it runs. A refusal is observable as
// a deny with no prompt (waited stays empty); the permission path shows as waited ["permission"].
// The approver is called directly with fakes; background state comes from the real stream
// tracker fed fake SDK messages. GAME_DIR is a temp dir.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const project = mkdtempSync(path.join(tmpdir(), "xm-sessperm-"));
process.env.GAME_DIR = project;
after(() => {
  rmSync(project, { recursive: true, force: true });
});

const { CALLER_CAP, RESEARCH_CHECK_TOOL, UNKNOWN_CALLER, makeCallerQueue, makeCanUseTool } =
  await import("./session-permissions.js");
const { toolUseExtra } = await import("../mcp-tools/design-tool-test-support.js");
const { trackMessage } = await import("./session-stream-tracker.js");
const { CODEX_TOOL, DESIGN_TOOL, FORM_TOOL } = await import("./config.js");

/** Build an approver whose waitFor and log record their calls.
 * @param {Map<string, string>} [agentByTool] */
function setup(agentByTool = new Map()) {
  /** @type {unknown[]} */
  const waited = [];
  const callers = makeCallerQueue();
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
    callers,
    pausedNow: () => null, // no pause: the Codex calls below now meet the pause gate (#168)
  });
  /** @param {string} tool @param {Record<string, unknown>} input @param {{ agentID?: string, toolUseID?: string }} [extra] */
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
  return { canUse: call, waited, callers };
}

/** @param {unknown} r */
const message = (r) => /** @type {{ message: string }} */ (r).message;
const ANALYST = new Map([["tu1", "senior-analyst"]]);

/** One fake assistant message with one tool_use, raised under `parent` (null: the main session).
 * @param {string} id @param {string | null} parent @param {string} name @param {Record<string, unknown>} [input] */
const msg = (id, parent, name, input = {}) =>
  /** @type {import("@anthropic-ai/claude-agent-sdk").SDKMessage} */ (
    /** @type {unknown} */ ({
      type: "assistant",
      parent_tool_use_id: parent,
      subagent_type: parent ? "senior-analyst" : undefined,
      message: { content: [{ type: "tool_use", id, name, input }] },
    })
  );
const trackDeps = () => ({
  agentByTool: new Map(),
  bgSpawns: new Set(),
  bgBoard: new Map(),
  runningByTask: new Map(),
  send: () => undefined,
});

// The shared ids of these tests are calls of an agent the main session started in the foreground.
{
  const d = trackDeps();
  trackMessage(msg("main-fg-spawn", null, "Agent"), d);
  for (const id of ["tu1", "d1", "d2", "d3"]) trackMessage(msg(id, "main-fg-spawn", "Bash"), d);
}

/** Feed the tracker the calls of a senior-analyst whose Agent spawn "spawn" was started in the
 * background or not: the analyst's own call is "tu-in" (parent "spawn"), and "tu-deep" is a call
 * of a senior-analyst it spawned in turn (parent "tu-in"). Returns the label map for the approver.
 * @param {boolean} background @param {string} [p] id prefix: the tracker's background record is process-wide */
function trackedAnalyst(background, p = "") {
  const deps = trackDeps();
  const { agentByTool } = deps;
  trackMessage(
    msg(`${p}spawn`, null, "Agent", background ? { run_in_background: true } : {}),
    deps,
  );
  trackMessage(msg(`${p}tu-in`, `${p}spawn`, "Agent"), deps);
  trackMessage(msg(`${p}tu-deep`, `${p}tu-in`, "Agent"), deps);
  return agentByTool;
}
const backgroundAnalyst = () => trackedAnalyst(true);

void test("design tool: the main session is allowed every op and nothing is asked", async () => {
  const { canUse, waited } = setup();
  for (const op of ["design", "findings", "publish"]) {
    const r = await canUse(DESIGN_TOOL, { op, issue: 111 });
    assert.equal(r.behavior, "allow", op);
  }
  assert.deepEqual(waited, []);
});

void test("design tool: the foreground senior-analyst may show design and findings", async () => {
  const { canUse, waited } = setup(ANALYST);
  for (const op of ["design", "findings"]) {
    const r = await canUse(DESIGN_TOOL, { op, issue: 111 });
    assert.equal(r.behavior, "allow", op);
  }
  assert.deepEqual(waited, []);
});

// #111 reopened: the orchestrator dispatches the analyst in the plugin's namespace.
void test("design tool: the foreground analyst as xenomoon:senior-analyst may show design and findings", async () => {
  const { canUse, waited } = setup(new Map([["tu1", "xenomoon:senior-analyst"]]));
  for (const op of ["design", "findings"]) {
    const r = await canUse(DESIGN_TOOL, { op, issue: 111 });
    assert.equal(r.behavior, "allow", op);
  }
  assert.deepEqual(waited, []);
});

void test("design tool: a namespaced analyst in the background or another namespaced agent is refused", async () => {
  const bg = backgroundAnalyst();
  bg.set("tu-in", "xenomoon:senior-analyst");
  const r = await setup(bg).canUse(
    DESIGN_TOOL,
    { op: "design", issue: 111 },
    { toolUseID: "tu-in" },
  );
  assert.equal(r.behavior, "deny");
  assert.match(message(r), /runs in the foreground/);
  const o = await setup(new Map([["tu1", "xenomoon:developer"]])).canUse(DESIGN_TOOL, {
    op: "design",
    issue: 111,
  });
  assert.equal(o.behavior, "deny");
  assert.match(message(o), /this call: xenomoon:developer/);
  const f = await setup(new Map([["tu1", "other:senior-analyst"]])).canUse(DESIGN_TOOL, {
    op: "design",
    issue: 111,
  });
  assert.equal(f.behavior, "deny", "another plugin's namespace is not ours");
});

void test("design tool: publish from the senior-analyst is refused, the main session publishes", async () => {
  const { canUse, waited } = setup(ANALYST);
  const r = await canUse(DESIGN_TOOL, { op: "publish", issue: 111 });
  assert.equal(r.behavior, "deny");
  assert.match(message(r), /the main session runs the Design attack, .* and publishes/);
  assert.deepEqual(waited, []);
});

void test("design tool: another agent is refused and told to return its work", async () => {
  const { canUse, waited } = setup(new Map([["tu1", "developer"]]));
  const r = await canUse(DESIGN_TOOL, { op: "design", issue: 111 });
  assert.equal(r.behavior, "deny");
  assert.match(message(r), /\(this call: developer\).*return your work/s);
  assert.deepEqual(waited, []);
});

void test("design tool: a senior-analyst started in the background is refused", async () => {
  const { canUse, waited } = setup(backgroundAnalyst());
  const r = await canUse(DESIGN_TOOL, { op: "design", issue: 111 }, { toolUseID: "tu-in" });
  assert.equal(r.behavior, "deny");
  assert.match(message(r), /runs in the foreground/);
  assert.deepEqual(waited, []);
});

void test("design tool: label main but the SDK sub-agent id set is an untracked worker, refused", async () => {
  const { canUse } = setup();
  const r = await canUse(DESIGN_TOOL, { op: "design", issue: 111 }, { agentID: "sub-42" });
  assert.equal(r.behavior, "deny");
  assert.match(message(r), /untracked background worker/);
});

void test("codex: a sub-agent's design attack without issue is refused before it runs", async () => {
  for (const [labels, extra] of /** @type {const} */ ([
    [ANALYST, {}],
    [new Map(), { agentID: "sub-42" }],
  ])) {
    const { canUse, waited } = setup(labels);
    const r = await canUse(CODEX_TOOL, { kind: "adversarial-review", design: "x" }, extra);
    assert.equal(r.behavior, "deny");
    assert.match(message(r), /return the Design and its issue number to the main session/);
    assert.match(message(r), /The main session runs the Design attack/);
    assert.deepEqual(waited, [], "no prompt: the refusal comes before the permission path");
  }
});

void test("codex: main without issue, sub-agent with issue or without design pass the guard, allowed with no card (#158)", async () => {
  const cases = /** @type {const} */ ([
    [new Map(), { kind: "adversarial-review", design: "x" }],
    [ANALYST, { kind: "adversarial-review", design: "x", issue: 111 }],
    [ANALYST, { kind: "review" }],
    [ANALYST, { kind: "adversarial-review", design: "  " }],
  ]);
  for (const [labels, input] of cases) {
    const { canUse, waited } = setup(labels);
    const r = await canUse(CODEX_TOOL, { ...input });
    assert.equal(r.behavior, "allow", JSON.stringify(input));
    assert.deepEqual(waited, [], JSON.stringify(input));
  }
});

void test("design rule does not touch another tool: the form tool from a sub-agent is allowed", async () => {
  const { canUse, callers } = setup(new Map([["tu1", "developer"]]));
  const r = await canUse(FORM_TOOL, { title: "x" }, { agentID: "sub-42" });
  assert.equal(r.behavior, "allow");
  assert.deepEqual(callers.pending(FORM_TOOL), ["developer"]);
});

void test("form from a sub-agent the tracker never saw: the label handed over is unknown, never main", async () => {
  const { canUse, callers } = setup();
  const r = await canUse(FORM_TOOL, { title: "x" }, { agentID: "sub-42" });
  assert.equal(r.behavior, "allow");
  assert.deepEqual(callers.pending(FORM_TOOL), [UNKNOWN_CALLER]);
  const main = setup();
  await main.canUse(FORM_TOOL, { title: "x" });
  assert.deepEqual(main.callers.pending(FORM_TOOL), ["main"], "the main session stays main");
});

// #111 row 1b: canUseTool hands each ALLOWED form or design call's label to that tool's own queue;
// a refused design call (another agent, a senior-analyst publish) hands none, so no stale label.
void test("caller labels: allowed calls queue per tool, refused design calls queue nothing", async () => {
  const labels = new Map([
    ["f1", "developer"],
    ["d1", "senior-analyst"],
    ["d2", "senior-analyst"],
    ["d3", "developer"],
  ]);
  const { canUse, callers } = setup(labels);
  const at = (/** @type {string} */ toolUseID) => ({ toolUseID });
  assert.equal((await canUse(FORM_TOOL, { title: "x" }, at("f1"))).behavior, "allow");
  assert.equal((await canUse(DESIGN_TOOL, { op: "design", issue: 1 }, at("d1"))).behavior, "allow");
  assert.equal((await canUse(DESIGN_TOOL, { op: "publish", issue: 1 }, at("d2"))).behavior, "deny");
  assert.equal((await canUse(DESIGN_TOOL, { op: "design", issue: 1 }, at("d3"))).behavior, "deny");
  assert.equal(
    (await canUse(DESIGN_TOOL, { op: "publish", issue: 1 }, at("main"))).behavior,
    "allow",
  );
  assert.deepEqual(callers.pending(DESIGN_TOOL), ["senior-analyst", "main"]);
  assert.deepEqual(callers.pending(FORM_TOOL), ["developer"]);
});

void test("design tool: an analyst call with no op, an unknown op or a non-string op is refused, no prompt", async () => {
  for (const input of [{ issue: 111 }, { op: "show", issue: 111 }, { op: 7, issue: 111 }]) {
    const { canUse, waited, callers } = setup(ANALYST);
    const r = await canUse(DESIGN_TOOL, input);
    assert.equal(r.behavior, "deny", JSON.stringify(input));
    assert.match(
      message(r),
      /shows Stop 1 \(op "design"\) only; the main session runs the Design attack, shows Stop 2 \(op "findings"\) and publishes/,
    );
    assert.deepEqual(waited, []);
    assert.deepEqual(callers.pending(DESIGN_TOOL), [], "a refused call hands no label");
  }
});

void test("design tool: the analyst's rank follows how its agent was started, also when it nests", async () => {
  const fg = trackedAnalyst(false, "fg-");
  const bg = trackedAnalyst(true, "bg-");
  for (const id of ["tu-in", "tu-deep"]) {
    const input = { op: "findings", issue: 111 };
    const fgSetup = setup(fg);
    assert.equal(
      (await fgSetup.canUse(DESIGN_TOOL, input, { toolUseID: `fg-${id}` })).behavior,
      "allow",
      id,
    );
    assert.deepEqual(fgSetup.callers.pending(DESIGN_TOOL), ["senior-analyst"]);
    const r = await setup(bg).canUse(DESIGN_TOOL, input, { toolUseID: `bg-${id}` });
    assert.equal(r.behavior, "deny", `${id} under a background spawn`);
    assert.match(message(r), /runs in the foreground/);
  }
});

void test("codex: a sub-agent's issue 0 counts as given; empty, blank and null do not", async () => {
  // Pinned as the code behaves: only a string that trims to nothing, or null/undefined, is "no issue".
  // Given: allowed with no card (#158); not given: refused by the guard, no card either.
  const cases = /** @type {const} */ ([
    [0, "allow"],
    ["", "deny"],
    ["  ", "deny"],
    [null, "deny"],
  ]);
  for (const [issue, behavior] of cases) {
    const { canUse, waited } = setup(ANALYST);
    const r = await canUse(CODEX_TOOL, { kind: "adversarial-review", design: "x", issue });
    assert.equal(r.behavior, behavior, `issue ${JSON.stringify(issue)}`);
    if (behavior === "deny") assert.match(message(r), /return the Design and its issue number/);
    assert.deepEqual(waited, [], `issue ${JSON.stringify(issue)}`);
  }
});

// Codex finding 1: B, a foreground Agent call raised under background spawn A, starts an analyst;
// 500 of its calls push B out of the per-call cache. Its design call C must still read background.
void test("design tool: the analyst under a background spawn stays refused after 500 calls", async () => {
  const d = trackDeps();
  trackMessage(msg("f1-A", null, "Agent", { run_in_background: true }), d);
  trackMessage(msg("f1-B", "f1-A", "Agent"), d);
  for (let i = 0; i < 500; i++) trackMessage(msg(`f1-child-${i}`, "f1-B", "Bash"), d);
  trackMessage(msg("f1-C", "f1-B", "mcp__ui__design"), d);
  const { canUse, waited, callers } = setup(d.agentByTool);
  const r = await canUse(DESIGN_TOOL, { op: "design", issue: 111 }, { toolUseID: "f1-C" });
  assert.equal(r.behavior, "deny");
  assert.match(message(r), /runs in the foreground/);
  assert.deepEqual([waited, callers.pending(DESIGN_TOOL)], [[], []]);
});

// Fails closed: an analyst whose parent spawn the tracker never saw, or a call it never saw at all.
void test("design tool: an analyst whose start is unknown is refused, told to start it from main", async () => {
  const d = trackDeps();
  trackMessage(msg("unk-C", "unk-never-seen", "mcp__ui__design"), d);
  d.agentByTool.set("unk-untracked", "senior-analyst");
  for (const toolUseID of ["unk-C", "unk-untracked"]) {
    const { canUse, waited, callers } = setup(d.agentByTool);
    const r = await canUse(DESIGN_TOOL, { op: "findings", issue: 111 }, { toolUseID });
    assert.equal(r.behavior, "deny", toolUseID);
    assert.match(message(r), /must be started in the foreground by the main session/);
    assert.deepEqual([waited, callers.pending(DESIGN_TOOL)], [[], []]);
  }
});

// The caller store is bounded per tool: a label whose call never reached its handler is pushed out
// from the old end, and a handler whose id has no label reads UNKNOWN_CALLER.
void test("caller labels: the store keeps CALLER_CAP labels per tool, oldest out first", () => {
  const callers = makeCallerQueue();
  for (let i = 0; i <= CALLER_CAP; i++) callers.push(DESIGN_TOOL, `a${i}`, `id${i}`);
  const pending = callers.pending(DESIGN_TOOL);
  assert.deepEqual([pending.length, pending[0]], [CALLER_CAP, "a1"]);
  assert.deepEqual(
    [
      callers.take(DESIGN_TOOL, toolUseExtra("id0")),
      callers.take(DESIGN_TOOL, toolUseExtra("id7")),
    ],
    [UNKNOWN_CALLER, "a7"],
  );
});

// Codex re-check finding 3: a message that names a sub-agent type but has no parent call is not
// the main session; its analyst's design call is refused as one whose start is unknown.
void test("design tool: an analyst message with no parent call is refused as unknown, not foreground", async () => {
  const d = trackDeps();
  const orphan = msg("orphan-C", null, "mcp__ui__design");
  trackMessage(
    /** @type {typeof orphan} */ (
      /** @type {unknown} */ ({ ...orphan, subagent_type: "senior-analyst" })
    ),
    d,
  );
  const { canUse, waited, callers } = setup(d.agentByTool);
  const r = await canUse(DESIGN_TOOL, { op: "findings", issue: 111 }, { toolUseID: "orphan-C" });
  assert.equal(r.behavior, "deny");
  assert.match(message(r), /must be started in the foreground by the main session/);
  assert.deepEqual([waited, callers.pending(DESIGN_TOOL)], [[], []]);
});

// #119 row A4b: who may call mcp__ui__research_check: the main session and a foreground
// fact-checker (bare or namespaced), with no prompt; every other caller gets a deny, never a prompt.
const CHECK = { file: "/p/f.md", checks: [] };

/** Feed the tracker one call "<p>call" of an agent of `type` whose Agent spawn "<p>spawn" was
 * started by the main session in the background or not. @param {string} p @param {string} type
 * @param {boolean} background @returns {Map<string, string>} */
function trackedChecker(p, type, background) {
  /** @type {Map<string, string>} */
  const agentByTool = new Map();
  const d = { ...trackDeps(), agentByTool };
  trackMessage(msg(`${p}spawn`, null, "Agent", background ? { run_in_background: true } : {}), d);
  const call = msg(`${p}call`, `${p}spawn`, RESEARCH_CHECK_TOOL);
  trackMessage(
    /** @type {typeof call} */ (/** @type {unknown} */ ({ ...call, subagent_type: type })),
    d,
  );
  return agentByTool;
}

/** @param {Map<string, string>} labels @param {string} toolUseID @param {string} [agentID] */
async function checkCall(labels, toolUseID, agentID) {
  const { canUse, waited } = setup(labels);
  const r = await canUse(
    RESEARCH_CHECK_TOOL,
    CHECK,
    agentID ? { toolUseID, agentID } : { toolUseID },
  );
  assert.deepEqual(waited, [], "no prompt to the owner");
  return r;
}

const WHO = /called by the main session or a fact-checker started in the foreground only/;

void test("research_check: the main session is allowed with no prompt", async () => {
  assert.equal((await checkCall(new Map(), "rc-main")).behavior, "allow");
});

void test("research_check: a foreground fact-checker, bare or namespaced, is allowed", async () => {
  for (const type of ["fact-checker", "xenomoon:fact-checker"]) {
    const r = await checkCall(trackedChecker(`rc-fg-${type}-`, type, false), `rc-fg-${type}-call`);
    assert.equal(r.behavior, "allow", type);
  }
});

void test("research_check: another agent or an untracked worker is refused", async () => {
  for (const type of ["developer", "xenomoon:senior-analyst"]) {
    const r = await checkCall(trackedChecker(`rc-o-${type}-`, type, false), `rc-o-${type}-call`);
    assert.equal(r.behavior, "deny", type);
    assert.match(message(r), WHO);
    assert.match(message(r), new RegExp(`this call: ${type}`));
  }
  const r = await checkCall(new Map(), "rc-worker", "sub-42");
  assert.equal(r.behavior, "deny");
  assert.match(message(r), /this call: an untracked background worker/);
});

void test("research_check: a fact-checker started in the background is refused", async () => {
  const r = await checkCall(trackedChecker("rc-bg-", "xenomoon:fact-checker", true), "rc-bg-call");
  assert.equal(r.behavior, "deny");
  assert.match(message(r), WHO);
  assert.match(message(r), /started in the background/);
});

void test("research_check: a fact-checker whose parent Agent call is unknown is refused", async () => {
  /** @type {Map<string, string>} */
  const labels = new Map();
  const d = { ...trackDeps(), agentByTool: labels };
  const call = msg("rc-unk-call", "rc-never-seen", RESEARCH_CHECK_TOOL);
  trackMessage(
    /** @type {typeof call} */ (
      /** @type {unknown} */ ({ ...call, subagent_type: "fact-checker" })
    ),
    d,
  );
  labels.set("rc-untracked", "fact-checker");
  for (const id of ["rc-unk-call", "rc-untracked"]) {
    const r = await checkCall(labels, id);
    assert.equal(r.behavior, "deny", id);
    assert.match(message(r), WHO);
    assert.match(message(r), /cannot be shown to have been started in the foreground/);
  }
});

// #125 line 11: under policy `all` a sub-agent's Edit of a file in the main checkout of a project
// built in worktrees is denied with the shared message, before the policy allow; the main loop is not
// judged by it (its own rules apply).
test("policy all: a sub-agent's edit of the main checkout is denied, the main loop's is not judged by it", async () => {
  const { MAIN_CHECKOUT_EDIT_DENY } = await import("../../lib/main-checkout-edit.js");
  const settings = path.join(project, ".xenomoon", "settings.json");
  mkdirSync(path.dirname(settings), { recursive: true });
  writeFileSync(settings, JSON.stringify({ waysOfWorking: { way: "pr-into-main", main: "main", goLive: "none" } })); // prettier-ignore
  try {
    const canUse = makeCanUseTool({
      session: /** @type {any} */ ({ policy: "all", autonomousActive: false }),
      sessionAllowed: new Set(),
      waitFor: /** @type {any} */ (async () => ({})),
      log: () => undefined,
      agentByTool: new Map(),
      callers: makeCallerQueue(),
    });
    const opts = { toolUseID: "mc1", requestId: "r1", signal: new AbortController().signal };
    const input = {
      file_path: path.join(project, "src", "a.js"),
      old_string: "a",
      new_string: "b",
    };
    const sub = await canUse("Edit", input, { ...opts, agentID: "worker-1" });
    assert.equal(sub?.behavior, "deny");
    assert.equal(message(sub), MAIN_CHECKOUT_EDIT_DENY);
    const main = await canUse("Edit", input, opts);
    assert.notEqual(message(main), MAIN_CHECKOUT_EDIT_DENY); // its own role rule decides it
  } finally {
    rmSync(settings, { force: true });
  }
});
