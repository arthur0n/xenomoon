// #179 on the terminal hook: the cases of the shared table (package-gate-test-support.js) that prove
// the wiring, spawned on consequential-gate.mjs with the case's folder as the payload cwd.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { parseJSON } from "./json.js";
import { CASES, WORKER_DENY } from "./package-gate-test-support.js";

const GATE = fileURLToPath(new URL("../../plugin/hooks/consequential-gate.mjs", import.meta.url));

/** The hook's decision ("allow" when it prints nothing) and its reason.
 * @param {import("./package-gate-test-support.js").PackageCase} c */
function hook(c) {
  const env = { ...process.env };
  delete env.XENOMOON_PROJECT_SESSION;
  const payload = { tool_name: "Bash", tool_input: { command: c.cmd }, cwd: c.dir, ...(c.agent === "worker" ? { agent_id: "w-1" } : {}) }; // prettier-ignore
  const r = spawnSync("node", [GATE], { input: JSON.stringify(payload), env, encoding: "utf8", timeout: 20000 }); // prettier-ignore
  assert.equal(r.status, 0, r.stderr);
  if (r.stdout === "") return { decision: "allow", reason: "" };
  const out = /** @type {{ hookSpecificOutput: { permissionDecision: string, permissionDecisionReason: string } }} */ (parseJSON(r.stdout)).hookSpecificOutput; // prettier-ignore
  return { decision: out.permissionDecision, reason: out.permissionDecisionReason };
}

for (const c of CASES.filter((x) => x.hook))
  test(`hook: ${c.name}`, () => {
    const got = hook(c);
    assert.equal(got.decision, c.want, got.reason);
    const says = c.says ?? (c.want === "deny" && c.agent === "worker" ? WORKER_DENY : undefined);
    if (says) assert.match(got.reason, says);
  });
