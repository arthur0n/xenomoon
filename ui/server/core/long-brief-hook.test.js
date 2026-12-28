// #202 D13: a long dispatch brief gets one line back to the agent that wrote it. The hook only adds
// context: it never decides, so the dispatch goes on exactly as without it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const HOOK = fileURLToPath(new URL("../../../plugin/hooks/long-brief.sh", import.meta.url));
const HOOKS_JSON = fileURLToPath(new URL("../../../plugin/hooks/hooks.json", import.meta.url));

/** @param {unknown} payload @returns {Record<string, unknown> | null} */
function hook(payload) {
  const input = typeof payload === "string" ? payload : JSON.stringify(payload);
  const r = spawnSync("bash", [HOOK], { input, encoding: "utf8", timeout: 5000 });
  assert.equal(r.status, 0, r.stderr);
  if (!r.stdout) return null;
  /** @type {unknown} */
  const parsed = JSON.parse(r.stdout);
  return /** @type {{ hookSpecificOutput: Record<string, unknown> }} */ (parsed).hookSpecificOutput;
}
const brief = (/** @type {number} */ n) => ({
  tool_name: "Agent",
  tool_input: { subagent_type: "xenomoon:developer", prompt: "word \n".repeat(n) },
});

test("a brief over 450 words is let through with one line that names its size", () => {
  const out = hook(brief(451));
  assert.deepEqual(Object.keys(out ?? {}).sort(), ["additionalContext", "hookEventName"]);
  assert.equal(out?.hookEventName, "PreToolUse");
  const line = String(out?.additionalContext);
  assert.match(line, /brief is 451 words/i);
  assert.match(line, /rtk, its return format, its method skill/);
  assert.doesNotMatch(line, /\n/);
});

test("a brief of 450 words or fewer gets nothing", () => {
  assert.equal(hook(brief(450)), null);
  assert.equal(hook(brief(15)), null);
});

test("a missing or odd prompt gets nothing and never fails", () => {
  assert.equal(hook({ tool_name: "Agent", tool_input: {} }), null);
  assert.equal(hook({ tool_name: "Agent" }), null);
  assert.equal(hook({ tool_name: "Agent", tool_input: { prompt: 5 } }), null);
  assert.equal(hook("not json"), null);
  assert.equal(hook(""), null);
});

test("hooks.json runs the hook before every Agent or Task call", () => {
  /** @type {unknown} */
  const parsed = JSON.parse(readFileSync(HOOKS_JSON, "utf8"));
  const cfg =
    /** @type {{ hooks: { PreToolUse: { matcher: string, hooks: { command: string }[] }[] } }} */ (
      parsed
    );
  const entry = cfg.hooks.PreToolUse.find((e) =>
    e.hooks.some((h) => h.command.includes("long-brief.sh")),
  );
  assert.equal(entry?.matcher, "Agent|Task");
});

test("a 200,000-word brief is counted in under 2 seconds, and the hook has a time limit", () => {
  const start = performance.now();
  assert.match(String(hook(brief(200_000))?.additionalContext), /brief is 200000 words/);
  assert.ok(performance.now() - start < 2000);
  assert.match(readFileSync(HOOKS_JSON, "utf8"), /long-brief\.sh\\"",\s*"timeout": 5\b/);
});
