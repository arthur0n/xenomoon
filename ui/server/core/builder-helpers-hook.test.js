// #305: a builder (a developer sub-agent) starts developer helpers with no card, through the
// PreToolUse hook allow-builder-helpers.sh. Any other caller or target falls through silently to
// canUseTool; the owner's pause refuses. The hook runs as the CLI runs it: bash, payload on stdin.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { testTempDir } from "../../lib/test-temp-dir.js";

const HOOK = fileURLToPath(new URL("../../../plugin/hooks/allow-builder-helpers.sh", import.meta.url)); // prettier-ignore
const HOOKS_JSON = fileURLToPath(new URL("../../../plugin/hooks/hooks.json", import.meta.url));

/** @param {string} dir @param {"none" | "file" | "dangling"} pause */
function project(dir, pause) {
  mkdirSync(join(dir, ".xenomoon"), { recursive: true });
  const file = join(dir, ".xenomoon", "pause.json");
  if (pause === "file") writeFileSync(file, '{"since":"2026-12-28"}');
  if (pause === "dangling") symlinkSync(join(dir, "gone.json"), file);
  return dir;
}
const running = project(testTempDir("xm-builder-helpers-run-"), "none");
const paused = project(testTempDir("xm-builder-helpers-pause-"), "file");
const dangling = project(testTempDir("xm-builder-helpers-dangling-"), "dangling");

/** The hook's decision for one payload (an object, or raw stdin text), or null when it says nothing.
 * @param {Record<string, unknown> | string} p @param {{ dir?: string, cwd?: string }} [o] */
function hook(p, o = { dir: running }) {
  /** @type {Record<string, string | undefined>} */
  const env = { PATH: process.env.PATH };
  if (o.dir) env.XENOMOON_PROJECT_DIR = o.dir;
  const input = typeof p === "string" ? p : JSON.stringify(p);
  const r = spawnSync("bash", [HOOK], { input, encoding: "utf8", env, cwd: o.cwd });
  assert.equal(r.status, 0, r.stderr);
  if (!r.stdout) return null;
  /** @type {unknown} */
  const parsed = JSON.parse(r.stdout);
  return /** @type {{ hookSpecificOutput: { permissionDecision: string } }} */ (parsed)
    .hookSpecificOutput.permissionDecision;
}

/** @param {string} caller @param {string} target @param {Record<string, unknown>} [extra] */
const call = (caller, target, extra = {}) => ({
  tool_name: "Agent",
  agent_id: "a1",
  agent_type: caller,
  tool_input: { subagent_type: target, prompt: "Build slice 2", ...extra },
});

test("a developer starting a developer is allowed, also in the background", () => {
  assert.equal(hook(call("developer", "xenomoon:developer")), "allow");
  assert.equal(hook(call("xenomoon:developer", "developer")), "allow");
  assert.equal(hook(call("xenomoon:developer", "xenomoon:developer", { run_in_background: true })), "allow"); // prettier-ignore
});

test("input that is not exactly one JSON object, or a field not a string, gets no decision", () => {
  const valid = JSON.stringify(call("xenomoon:developer", "xenomoon:developer"));
  assert.equal(hook(`${valid} junk`), null, "a valid record followed by junk");
  assert.equal(hook("not json"), null, "not JSON");
  assert.equal(hook(`${valid}${valid}`), null, "two records");
  assert.equal(hook({ ...call("xenomoon:developer", "xenomoon:developer"), agent_id: 5 }), null);
});

test("the main session (no agent_id) gets no decision: canUseTool decides", () => {
  const { agent_id: _drop, ...main } = call("developer", "xenomoon:developer");
  assert.equal(hook(main), null);
  assert.equal(hook({ ...main, agent_id: "" }), null);
});

test("another caller or another target gets no decision", () => {
  assert.equal(hook(call("xenomoon:tester", "xenomoon:developer")), null);
  assert.equal(hook(call("", "xenomoon:developer")), null);
  assert.equal(hook(call("xenomoon:developer", "xenomoon:senior-analyst")), null);
  assert.equal(hook(call("xenomoon:developer", "general-purpose")), null);
  assert.equal(hook(call("xenomoon:developer", "")), null);
});

test("the owner's pause in the session's project refuses, a dangling symlink too", () => {
  const dev = call("xenomoon:developer", "xenomoon:developer");
  assert.equal(hook(dev, { dir: paused }), "deny");
  assert.equal(hook(dev, { dir: dangling }), "deny");
  assert.equal(hook(call("xenomoon:tester", "xenomoon:developer"), { dir: paused }), null);
});

test("with the project folder unset the hook gives no decision, never an allow", () => {
  const dev = call("xenomoon:developer", "xenomoon:developer");
  assert.equal(hook(dev, { cwd: running }), null);
  assert.equal(hook(dev, { dir: "relative/dir" }), null);
});

test("hooks.json runs the hook before every Agent or Task call", () => {
  /** @type {unknown} */
  const parsed = JSON.parse(readFileSync(HOOKS_JSON, "utf8"));
  const cfg =
    /** @type {{ hooks: { PreToolUse: { matcher: string, hooks: { command: string }[] }[] } }} */ (
      parsed
    );
  const entry = cfg.hooks.PreToolUse.find((e) =>
    e.hooks.some((h) => h.command.includes("allow-builder-helpers.sh")),
  );
  assert.equal(entry?.matcher, "Agent|Task");
});
