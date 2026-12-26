// Registration of the Design tool (#113, plan row 5): the "ui" server built by buildUiServer holds a
// tool named "design", served to the model as mcp__ui__design, and DESIGN_TOOL names it. The SDK
// server is read through its registered-tools table; nothing is started and no session exists.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const project = mkdtempSync(path.join(tmpdir(), "xm-uiserver-"));
process.env.GAME_DIR = project;
after(() => {
  rmSync(project, { recursive: true, force: true });
});

const { buildUiServer, LIBRARY_BY } = await import("./ui-server.js");
const { DESIGN_TOOL, LIBRARY_TOOL } = await import("../core/config.js");
const { CALLER_CAP, UNKNOWN_CALLER } = await import("../core/session-permissions.js");
const { toolUseExtra } = await import("./design-tool-test-support.js");

void test("buildUiServer registers a tool named design, served as mcp__ui__design", () => {
  const noop = () => undefined;
  const server = /** @type {{ name: string, instance: object }} */ (
    /** @type {unknown} */ (
      buildUiServer(
        /** @type {any} */ ({
          waitFor: noop,
          formAgentQueue: [],
          send: noop,
          hermesPush: noop,
          disarm: noop,
          log: noop,
        }),
      )
    )
  );
  assert.equal(server.name, "ui");
  const registered = Object.keys(
    /** @type {{ _registeredTools: object }} */ (server.instance)._registeredTools,
  );
  assert.ok(registered.includes("design"), `tools: ${registered.join(", ")}`);
  assert.equal(`mcp__${server.name}__design`, DESIGN_TOOL);
});

// #120: the owner-facing question tools carry the SDK's always-load mark (#173: and the owner pass,
// which a blocked orchestrator must find without a tool search), which tool() in
// @anthropic-ai/claude-agent-sdk 0.3.332 stores as _meta["anthropic/alwaysLoad"] = true and
// registerTool copies onto the registered tool.
/** @returns {Record<string, { _meta?: Record<string, unknown> }>} the server's registered tools */
function registeredTools() {
  const noop = () => undefined;
  const server = /** @type {{ instance: object }} */ (
    /** @type {unknown} */ (
      buildUiServer(
        /** @type {any} */ ({
          waitFor: noop,
          formAgentQueue: [],
          send: noop,
          hermesPush: noop,
          disarm: noop,
          log: noop,
        }),
      )
    )
  );
  return /** @type {{ _registeredTools: Record<string, { _meta?: Record<string, unknown> }> }} */ (
    server.instance
  )._registeredTools;
}

void test("form, ask, tasks, publish and pass are always loaded (never deferred by tool search)", () => {
  const tools = registeredTools();
  for (const name of ["form", "ask", "tasks", "publish", "pass"]) {
    assert.equal(tools[name]?._meta?.["anthropic/alwaysLoad"], true, `${name} is not always-load`);
  }
});

void test("exactly form, ask, tasks, publish and pass carry the always-load mark among all registered tools", () => {
  const tools = registeredTools();
  const names = Object.keys(tools);
  assert.ok(names.length > 3, `tools: ${names.join(", ")}`);
  const marked = names.filter((name) => tools[name]?._meta?.["anthropic/alwaysLoad"] === true);
  assert.deepEqual(marked.sort(), ["ask", "form", "pass", "publish", "tasks"]);
});

void test("DESIGN_TOOL is mcp__ui__design", () => {
  assert.equal(DESIGN_TOOL, "mcp__ui__design");
});

/** The production wiring of #111 row 1b: one caller store given to makeCanUseTool and
 * buildUiServer, with the issue at its design stage. The ids of `analyst` are recorded through the
 * real stream tracker as calls of a senior-analyst the main session started in the foreground.
 * @param {Map<string, string>} agentByTool @param {string[]} analyst */
async function wire(agentByTool, analyst) {
  const { makeCallerQueue, makeCanUseTool } = await import("../core/session-permissions.js");
  const { trackMessage } = await import("../core/session-stream-tracker.js");
  const { makeTaskTool } = await import("./task-tool.js");
  const { recordDefaultStop } = await import("./design-tool-test-support.js");
  recordDefaultStop(); // a move into Contract needs the issue's stop (#278)
  for (const to of [undefined, "triage", "direction", "contract", "design"])
    await makeTaskTool(() => undefined).handler(
      /** @type {any} */ ({ op: "flow", issue: 84, to, _by: "main" }),
      {},
    );
  const noop = () => undefined;
  const msg = (/** @type {string} */ id, /** @type {string | null} */ parent) =>
    /** @type {import("@anthropic-ai/claude-agent-sdk").SDKMessage} */ (
      /** @type {unknown} */ ({
        type: "assistant",
        parent_tool_use_id: parent,
        subagent_type: parent ? "senior-analyst" : undefined,
        message: { content: [{ type: "tool_use", id, name: "Agent", input: {} }] },
      })
    );
  const deps = { agentByTool, bgSpawns: new Set(), bgBoard: new Map(), runningByTask: new Map() };
  trackMessage(msg(`${analyst[0]}-spawn`, null), { ...deps, send: noop });
  for (const id of analyst) trackMessage(msg(id, `${analyst[0]}-spawn`), { ...deps, send: noop });
  const callers = makeCallerQueue();
  /** @type {[string, string][]} */
  const screens = [];
  const waitFor = /** @type {import("../../lib/types.js").WaitFor} */ (
    /** @type {unknown} */ (
      async (/** @type {string} */ kind, /** @type {{ agent: string }} */ p) => {
        screens.push([kind, p.agent]);
        return { cancelled: true };
      }
    )
  );
  const canUse = makeCanUseTool({
    session: /** @type {any} */ ({ policy: "ask", autonomousActive: false }),
    sessionAllowed: new Set(),
    waitFor,
    log: noop,
    agentByTool,
    callers,
  });
  const server = buildUiServer(
    /** @type {any} */ ({
      waitFor,
      callers,
      send: noop,
      hermesPush: noop,
      disarm: noop,
      log: noop,
    }),
  );
  const opts = (/** @type {string} */ toolUseID) =>
    /** @type {Parameters<typeof canUse>[2]} */ ({
      toolUseID,
      signal: new AbortController().signal,
    });
  return { canUse, server, screens, opts };
}

const DESIGN_INPUT = {
  op: "design",
  issue: 84,
  lines: {
    ui: "a",
    api: "a",
    server: "a",
    db: "a",
    external: "a",
    deploy: "a",
    test: "unit test: existing a.test.js. For this change, prove it works with a",
    notDelivered: "none",
  },
  slices: [{ title: "One", text: "do one" }],
};

// A form from the developer, then a design from the senior-analyst, both allowed; each handler
// (registered tool, mcp.js `handler`) shows its screen with its own caller, never the other's.
void test("buildUiServer: the design and form screens carry their own caller's label, never swapped", async () => {
  const labels = new Map([
    ["f1", "developer"],
    ["d1", "senior-analyst"],
  ]);
  const { canUse, server, screens, opts } = await wire(labels, ["d1"]);
  /** @typedef {{ handler: (args: unknown, extra: unknown) => Promise<unknown> }} Registered */
  const tools = /** @type {{ instance: { _registeredTools: Record<string, Registered> } }} */ (
    /** @type {unknown} */ (server)
  ).instance._registeredTools;
  const [designTool, formTool] = [tools.design, tools.form];
  assert.ok(designTool && formTool);
  const form = { title: "Pick", description: "A is needed next.", fields: [{ id: "a", label: "A", type: "text" }] }; // prettier-ignore
  assert.equal((await canUse("mcp__ui__form", form, opts("f1")))?.behavior, "allow");
  assert.equal((await canUse(DESIGN_TOOL, DESIGN_INPUT, opts("d1")))?.behavior, "allow");
  await designTool.handler(DESIGN_INPUT, toolUseExtra("d1"));
  await formTool.handler(form, toolUseExtra("f1"));
  assert.deepEqual(screens, [
    ["design", "senior-analyst"],
    ["form", "developer"],
  ]);
});

// Codex finding 2, through the real MCP dispatch (client → tools/call → mcp.js validateToolInput →
// handler): the analyst's call without issue is allowed by canUseTool, which stores its label, and
// then rejected by schema before the handler runs. The main session's next valid call must still
// show its screen as "main". The CLI names each call's tool_use in `_meta` (claudecode/toolUseId).
void test("buildUiServer: a call rejected by schema leaves no label for the next caller's screen", async () => {
  const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
  const { InMemoryTransport } = await import("@modelcontextprotocol/sdk/inMemory.js");
  const { canUse, server, screens, opts } = await wire(new Map([["s1", "senior-analyst"]]), ["s1"]);
  const bad = { op: "design" };
  assert.equal((await canUse(DESIGN_TOOL, bad, opts("s1")))?.behavior, "allow");
  assert.equal((await canUse(DESIGN_TOOL, DESIGN_INPUT, opts("m1")))?.behavior, "allow");
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const mcp = /** @type {{ instance: { connect: (t: unknown) => Promise<void> } }} */ (
    /** @type {unknown} */ (server)
  ).instance;
  await mcp.connect(serverSide);
  const client = new Client({ name: "test", version: "0" });
  await client.connect(clientSide);
  const meta = (/** @type {string} */ id) => toolUseExtra(id)._meta;
  const rejected = await client.callTool({ name: "design", arguments: bad, _meta: meta("s1") });
  assert.equal(rejected.isError, true);
  assert.match(JSON.stringify(rejected.content), /Input validation error/);
  await client.callTool({ name: "design", arguments: DESIGN_INPUT, _meta: meta("m1") });
  await client.close();
  assert.deepEqual(screens, [["design", "main"]]);
});

// Codex re-check finding 2: a form allowed by canUseTool but not yet handled, then CALLER_CAP more
// allowed forms with other ids; the cap evicts the first label. Its handler must show
// UNKNOWN_CALLER: not "main", and not the label of another call.
void test("buildUiServer: a form whose label the cap evicted shows unknown, never main or another's", async () => {
  const labels = new Map([["f0", "designer"]]);
  for (let i = 0; i < CALLER_CAP; i++) labels.set(`fx${i}`, "developer");
  const { canUse, server, screens, opts } = await wire(labels, ["unused"]);
  const form = { title: "Pick", description: "A is needed next.", fields: [{ id: "a", label: "A", type: "text" }] }; // prettier-ignore
  for (const id of labels.keys())
    assert.equal((await canUse("mcp__ui__form", form, opts(id)))?.behavior, "allow");
  const tools =
    /** @type {{ instance: { _registeredTools: Record<string, { handler: (a: unknown, e: unknown) => Promise<unknown> }> } }} */ (
      /** @type {unknown} */ (server)
    ).instance._registeredTools;
  await tools.form?.handler(form, toolUseExtra("f0"));
  assert.deepEqual(screens, [["form", UNKNOWN_CALLER]]);
});

// #76 b3b: the library tool is in the built server as mcp__ui__library, writes into the session's
// project folder (PROJECT_DIR, here a folder in no git repo, so the internal part is allowed), and
// the `_by` that canUseTool stamps passes the real MCP dispatch and ends in the record as agent:<name>.
void test("buildUiServer: mcp__ui__library writes an internal record in the session's project", async () => {
  const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
  const { InMemoryTransport } = await import("@modelcontextprotocol/sdk/inMemory.js");
  const tools = registeredTools();
  assert.ok(tools.library, `tools: ${Object.keys(tools).join(", ")}`);
  assert.equal(LIBRARY_TOOL, "mcp__ui__library");
  const noop = () => undefined;
  const server = buildUiServer(/** @type {any} */ ({ waitFor: noop, send: noop, log: noop }));
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await /** @type {{ instance: { connect: (t: unknown) => Promise<void> } }} */ (
    /** @type {unknown} */ (server)
  ).instance.connect(serverSide);
  const client = new Client({ name: "test", version: "0" });
  await client.connect(clientSide);
  const args = {
    ...{ action: "new", audience: "internal", kind: "decisions", slug: "one-way" },
    ...{ title: "One way", description: "One way to write.", why: "So it is checked." },
  };
  const r = await client.callTool({ name: "library", arguments: { ...args, _by: "developer" } });
  await client.close();
  assert.equal(r.isError, undefined, JSON.stringify(r.content));
  const file = path.join(project, ".claude", "library", "decisions", "one-way.md");
  assert.match(readFileSync(file, "utf8"), /generated: \{ by: agent:developer,/);
  assert.notEqual(LIBRARY_BY, "agent:developer");
});

// #222: the design tool of each built server reads the owner's switches of ITS session (by the
// session's key), at call time. Two sessions; only the one whose findings switch is on gets no screen.
void test("buildUiServer: the design tool reads the owner's switches of its own session", async () => {
  const { makeCallerQueue } = await import("../core/session-permissions.js");
  const { trackSession, untrackSession } = await import("../core/registry.js");
  const { defaultRules } = await import("../core/owner-rules.js");
  const { attacked, dispatched, say, FINDINGS } = await import("./design-tool-test-support.js");
  await attacked(85, FINDINGS);
  const noop = () => undefined;
  /** @type {string[]} */
  const screens = [];
  /** @param {string} key */
  const tool = (key) => {
    const callers = makeCallerQueue();
    const waitFor = /** @type {import("../../lib/types.js").WaitFor} */ (
      /** @type {unknown} */ (
        async () => {
          screens.push(key);
          return { cancelled: true };
        }
      )
    );
    const server = buildUiServer(
      /** @type {any} */ ({
        waitFor,
        callers,
        send: noop,
        hermesPush: noop,
        disarm: noop,
        log: noop,
        key,
      }),
    );
    const tools =
      /** @type {{ instance: { _registeredTools: Record<string, { handler: (a: unknown, e: unknown) => Promise<unknown> }> } }} */ (
        /** @type {unknown} */ (server)
      ).instance._registeredTools;
    const design = /** @type {NonNullable<(typeof tools)[string]>} */ (tools.design);
    const input = { op: "findings", issue: 85, findings: FINDINGS.map((f) => say(f.id)) };
    return () => design.handler(input, dispatched(callers, DESIGN_TOOL, "main", `${key}-1`));
  };
  const on = { key: "alpha-on", ownerRules: { ...defaultRules(), findings: true }, send: noop };
  const off = { key: "alpha-off", ownerRules: defaultRules(), send: noop };
  for (const ls of [on, off]) trackSession(/** @type {any} */ (ls));
  try {
    await tool("alpha-off")();
    await tool("alpha-on")();
  } finally {
    for (const ls of [on, off]) untrackSession(/** @type {any} */ (ls));
  }
  assert.deepEqual(screens, ["alpha-off"], "only the session with its switch off saw a screen");
  assert.equal(on.ownerRules.lines.length, 1, "the rule answered in the switched-on session");
});
