// resolveSessionPlugins (#146): a session loads the framework plugin, the project's domain plugin
// when its folder exists, and the Codex plugin only when enabled and vendored, in that order.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { resolveSessionPlugins, resolveSessionRoots } from "./session-plugins.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "session-plugins-test-"));
after(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});
const baseDir = path.join(tmp, "plugin");
const domainDir = path.join(tmp, "domains", "webapp", "plugin");
const codexDir = path.join(tmp, "codex");
for (const d of [baseDir, domainDir, codexDir]) fs.mkdirSync(d, { recursive: true });
const missing = path.join(tmp, "absent");

/** @param {import("@anthropic-ai/claude-agent-sdk").SdkPluginConfig[]} list */
const paths = (list) => list.map((p) => p.path);

test("framework, then domain, then codex when all are present and codex is on", () => {
  const list = resolveSessionPlugins({ baseDir, domainDir, codexEnabled: true, codexDir });
  assert.deepEqual(paths(list), [baseDir, domainDir, codexDir]);
  for (const p of list)
    assert.deepEqual(p, { type: "local", path: p.path, skipMcpDiscovery: true });
});

test("a domain folder that does not exist is left out", () => {
  const list = resolveSessionPlugins({
    baseDir,
    domainDir: missing,
    codexEnabled: false,
    codexDir,
  });
  assert.deepEqual(paths(list), [baseDir]);
});

test("codex is left out when disabled, and when enabled but not vendored", () => {
  assert.deepEqual(
    paths(resolveSessionPlugins({ baseDir, domainDir, codexEnabled: false, codexDir })),
    [baseDir, domainDir],
  );
  assert.deepEqual(
    paths(resolveSessionPlugins({ baseDir, domainDir, codexEnabled: true, codexDir: missing })),
    [baseDir, domainDir],
  );
});

test("the working roots are the framework and the domain folder, the domain only when it exists", () => {
  assert.deepEqual(resolveSessionRoots(baseDir, domainDir), [baseDir, domainDir]);
  assert.deepEqual(resolveSessionRoots(baseDir, missing), [baseDir]);
});
