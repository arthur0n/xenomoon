// Registration of the Design tool (#113, plan row 5): the "ui" server built by buildUiServer holds a
// tool named "design", served to the model as mcp__ui__design, and DESIGN_TOOL names it. The SDK
// server is read through its registered-tools table; nothing is started and no session exists.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const project = mkdtempSync(path.join(tmpdir(), "xm-uiserver-"));
process.env.GAME_DIR = project;
after(() => {
  rmSync(project, { recursive: true, force: true });
});

const { buildUiServer } = await import("./ui-server.js");
const { DESIGN_TOOL } = await import("../core/config.js");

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

// #120: the owner-facing question tools carry the SDK's always-load mark, which tool() in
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

void test("form, ask and tasks are always loaded (never deferred by tool search)", () => {
  const tools = registeredTools();
  for (const name of ["form", "ask", "tasks"]) {
    assert.equal(tools[name]?._meta?.["anthropic/alwaysLoad"], true, `${name} is not always-load`);
  }
});

void test("exactly form, ask and tasks carry the always-load mark among all registered tools", () => {
  const tools = registeredTools();
  const names = Object.keys(tools);
  assert.ok(names.length > 3, `tools: ${names.join(", ")}`);
  const marked = names.filter((name) => tools[name]?._meta?.["anthropic/alwaysLoad"] === true);
  assert.deepEqual(marked.sort(), ["ask", "form", "tasks"]);
});

void test("DESIGN_TOOL is mcp__ui__design", () => {
  assert.equal(DESIGN_TOOL, "mcp__ui__design");
});
