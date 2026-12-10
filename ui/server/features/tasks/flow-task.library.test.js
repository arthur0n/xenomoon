// The flow's library rule (#76): Build → Review is refused while decisions to keep are not landed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { move } from "./flow-machine.js";
import { flowRules, setFlow } from "./flow-task.js";
import { holdRecord } from "./flow-task.library.js";

/** @type {import("../../../lib/types.js").FlowState} */
const AT_BUILD = { issue: "7", at: "build", triage: 0, fix: 0 };

test("Build → Review is refused with the count while decisions to keep are not landed", () => {
  const r = flowRules(AT_BUILD, move(AT_BUILD, "review"), "7", { unlandedCount: () => 2 });
  assert.equal(r.state, undefined);
  assert.match(
    String(r.error),
    /^op "flow" refused: .* is refused for #7: Run the library tool with action land for issue 7 first: 2 stored record\(s\) \(decisions to keep, held records\) are not in the change folder\.$/,
  );
});

test("Build → Review goes on when every decision is landed, and other moves never ask", () => {
  let asked = 0;
  const count = () => (asked++, 0);
  assert.equal(flowRules(AT_BUILD, move(AT_BUILD, "review"), "7", { unlandedCount: count }).state?.at, "review"); // prettier-ignore
  const toOwner = move(AT_BUILD, "waiting-owner");
  assert.equal(flowRules(AT_BUILD, toOwner, "7", { unlandedCount: () => 3 }).state?.at, "waiting-owner"); // prettier-ignore
  assert.equal(asked, 1);
});

test("setFlow passes the count to the move of an open flow", () => {
  const list = [{ id: "t1", kind: "flow", owner: "agent", status: "in_progress", title: "#7 · Build", flow: AT_BUILD }]; // prettier-ignore
  const r = setFlow(/** @type {any} */ (list), { issue: 7, to: "review" }, "2026-12-10T00:00:00Z", { unlandedCount: () => 1 }); // prettier-ignore
  assert.match(
    String(r.error),
    /1 stored record\(s\) \(decisions to keep, held records\) are not in the change folder/,
  );
  assert.equal(r.list, list);
});

test("holdRecord adds a record, and the same kind/slug again replaces it in its place", () => {
  const a = { kind: /** @type {const} */ ("business-rules"), slug: "a", description: "A.", sections: { why: "W." } }; // prettier-ignore
  const b = { ...a, slug: "b" };
  const one = holdRecord(AT_BUILD, a);
  assert.deepEqual([one.replaced, one.state.held], [false, [a]]);
  assert.equal(AT_BUILD.held, undefined);
  const two = holdRecord(holdRecord(one.state, b).state, { ...a, description: "A, corrected." });
  assert.equal(two.replaced, true);
  assert.deepEqual(two.state.held?.map((h) => [h.slug, h.description]), [["a", "A, corrected."], ["b", "A."]]); // prettier-ignore
  assert.equal(holdRecord(one.state, { ...a, kind: "findings" }).replaced, false);
});
