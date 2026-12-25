// #241: the hub's deploy read before a hub-built proof: `issuekit deploy-check <issue#>` (exit 0 is
// deployed) on a route with a `live` point; no deploy to wait for on any other route. Fake runner.
import { test } from "node:test";
import assert from "node:assert/strict";
import { deployedOf } from "./proof-run.deploy.js";

/** @param {number} code @param {unknown} ways */
function reader(code, ways) {
  /** @type {string[][]} */
  const calls = [];
  const deployed = deployedOf("/p/alpha-app", {
    run: async (_cmd, args) => (calls.push(args), { code, stdout: "", stderr: "" }),
    ways: () => /** @type {never} */ (ways),
  });
  return { deployed, calls };
}

const LIVE = { way: "push-to-main", goLive: "ci" };

test("a route with live: deployed only when deploy-check of the issue answers 0", async () => {
  const yes = reader(0, LIVE);
  assert.equal(await yes.deployed("7"), true);
  assert.deepEqual(yes.calls[0]?.slice(-2), ["deploy-check", "7"]);
  assert.equal(await reader(1, LIVE).deployed("7"), false);
});

test("no live point, or no recorded way: nothing to wait for, gh is not read", async () => {
  for (const ways of [{ way: "push-to-main" }, null]) {
    const r = reader(1, ways);
    assert.equal(await r.deployed("7"), true);
    assert.equal(r.calls.length, 0);
  }
});
