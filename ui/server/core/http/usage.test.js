// /api/usage: the cost of each session log and of all of them, on made-up logs in a temp folder.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { testTempDir } from "../../../lib/test-temp-dir.js";
import { installFeatures } from "../../start/install-features.js";
import { computeUsage } from "./usage.js";

installFeatures();

/** @param {string} id @param {number} cost */
const result = (id, cost) => ({
  type: "result",
  session_id: id,
  total_cost_usd: cost,
  usage: { cache_read_input_tokens: 10 },
});
/** @param {string} id @param {number} read @param {string} [agent] */
const call = (id, read, agent) => ({
  type: "assistant",
  ...(agent ? { subagent_type: agent, parent_tool_use_id: "t1" } : {}),
  message: { id, usage: { cache_read_input_tokens: read } },
});

test("computeUsage: a session costs its counter's rise, a resumed one only its own part", () => {
  const dir = testTempDir("usage-");
  const logs = {
    a: [call("m1", 100), call("m2", 300, "tester"), result("s1", 1), result("s1", 5)],
    b: [call("m3", 100), result("s1", 6), result("s1", 8)],
    stub: [{ type: "system" }],
  };
  for (const [tag, messages] of Object.entries(logs))
    writeFileSync(
      path.join(dir, `session-${tag}.ndjson`),
      messages.map((message) => JSON.stringify({ type: "event", message })).join("\n"),
    );
  const u = computeUsage(dir);
  assert.equal(u.totals.cost, 8);
  assert.equal(u.totals.cacheRead, 500, "one per message id, the sub-agent's included");
  assert.deepEqual([u.sessionCount, u.totalCount], [2, 3]);
  assert.deepEqual(
    u.topSessions.map((s) => [s.name, s.cost, s.total, s.estimated]),
    [
      ["a", 5, 400, false],
      ["b", 3, 100, true],
    ],
  );
  assert.equal(u.estimatedCount, 1, "b has no modelUsage that says what it carried in");
});
