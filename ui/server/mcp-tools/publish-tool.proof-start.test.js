// #241: the Publish answer says "start the proof now" only when the issue really reached Waiting
// for the proof, and that exit writes the proof's first start with the session's key. Fake board.
import { test } from "node:test";
import assert from "node:assert/strict";
import { settle, withProofStart } from "./publish-tool.js";

/** A board with the flow task of #7 at `at`. @param {string} at
 * @returns {import("../../lib/types.js").Task[]} */
const board = (at) => [{ id: "t1", title: "#7", owner: "agent", status: "in_progress", kind: "flow", created: "", flow: { issue: "7", at, triage: 0, fix: 0 } }]; // prettier-ignore

/** settle's deps over a fake move that lands at `lands`. @param {string} lands */
const deps = (lands) =>
  /** @type {Parameters<typeof settle>[0]} */ (
    /** @type {unknown} */ ({
      projectDir: "/nowhere",
      readHold: () => null,
      flow: () => ({ list: board(lands) }),
      send: () => {},
    })
  );

const RES = /** @type {Parameters<typeof settle>[3]} */ (
  /** @type {unknown} */ ({ ok: true, steps: [], ctx: {} })
);

test("the Publish answer says start the proof now only at Waiting for the proof", () => {
  const at = settle(deps("waiting-proof"), "7", "h", RES, "waiting-proof", undefined);
  assert.match(at, /start the proof now/i);
  assert.match(at, /to:"proof"/);
  const ready = settle(deps("ready-not-published"), "7", "h", RES, "ready-not-published", undefined); // prettier-ignore
  assert.doesNotMatch(ready, /start the proof now/i);
  // The move was asked for Waiting for the proof, but the board shows the issue somewhere else.
  const elsewhere = settle(deps("waiting-owner"), "7", "h", RES, "waiting-proof", undefined);
  assert.doesNotMatch(elsewhere, /start the proof now/i);
});

test("the exit into Waiting for the proof writes the first start with the session's key; no other move does", () => {
  /** @type {unknown[][]} */
  const calls = [];
  /** @type {Parameters<typeof withProofStart>[4]} */
  const record = (...a) => {
    calls.push(a);
    return { list: board("waiting-proof"), state: /** @type {never} */ ({}) };
  };
  withProofStart({ list: board("waiting-proof") }, { issue: "7", to: "waiting-proof" }, "k1", "T", record); // prettier-ignore
  assert.deepEqual(calls, [["7", "k1", "T"]]);
  withProofStart({ list: board("ready-not-published") }, { issue: "7", to: "ready-not-published" }, "k1", "T", record); // prettier-ignore
  withProofStart({ list: board("publish"), error: "refused" }, { issue: "7", to: "waiting-proof" }, "k1", "T", record); // prettier-ignore
  assert.equal(calls.length, 1);
});
