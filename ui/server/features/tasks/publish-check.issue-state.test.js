// issueStateOf (#215, #219): the state read of an issue on its ISSUES repo, and with { body: true }
// the body in the same gh call. gh and the repo are injected: no network, no disk.
import { test } from "node:test";
import assert from "node:assert/strict";
import { issueStateOf } from "./publish-check.js";

test("issueStateOf: { body: true } asks gh for state,body in the same call and returns the body (#219)", () => {
  /** @type {string[][]} */ const calls = [];
  const deps = {
    repo: () => "alpha-site/issues",
    gh: (/** @type {string[]} */ a) => (
      calls.push(a),
      JSON.stringify({ state: "OPEN", body: "Proof: x" })
    ),
  };
  assert.deepEqual(issueStateOf(84, "/p", deps), { repo: "alpha-site/issues", state: "OPEN" });
  assert.deepEqual(issueStateOf(84, "/p", deps, { body: true }), { repo: "alpha-site/issues", state: "OPEN", body: "Proof: x" }); // prettier-ignore
  assert.deepEqual(
    calls.map((a) => a.at(-1)),
    ["state", "state,body"],
  );
});
