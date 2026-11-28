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

void test("DESIGN_TOOL is mcp__ui__design", () => {
  assert.equal(DESIGN_TOOL, "mcp__ui__design");
});
