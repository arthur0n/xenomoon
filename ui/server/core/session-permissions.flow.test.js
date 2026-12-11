// The approvals the owner sees (#158), one table from the project servers' records of real cards:
// each row is a tool call, who ran it and what the approver answers — allowed with no card, one
// card (with the buttons it offers) or refused with no card. The flow's own actions (the main
// session's dispatch of a roster agent, the Codex and Hermes tools) and the push lane's routine push
// ask nothing. The approver is called directly with fakes (push-fixture-test-support.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { CD_PUSH, WT, decide } from "./push-fixture-test-support.js";

const { CODEX_TOOL, HERMES_TOOL } = await import("./config.js");
const { PUSH_AGENT } = await import("../../lib/consequential.js");

/** The kinds of the cards one call opened. @param {Promise<{ cards: { kind?: unknown }[] }>} d */
const kinds = async (d) => (await d).cards.map((c) => c.kind);

const DISPATCH = { subagent_type: "xenomoon:senior-analyst", description: "d", prompt: "p" };
const ONCE = ["once", "deny"];
const ALWAYS = ["once", "always", "deny"];

/** @type {[string, string, Record<string, unknown>, string | undefined, "allow" | "refuse" | string[]][]} */
const ROWS = [
  ["main dispatches a roster agent", "Agent", DISPATCH, undefined, "allow"],
  ["main runs the Codex tool", CODEX_TOOL, { prompt: "p" }, undefined, "allow"],
  ["main runs the Hermes tool", HERMES_TOOL, { prompt: "p" }, undefined, "allow"],
  ["the push lane's cd push of its work branch", "Bash", { command: CD_PUSH }, PUSH_AGENT, "allow"],
  ["the push lane's cd push of the deploy branch", "Bash", { command: `cd ${WT} && rtk git push -u origin main` }, PUSH_AGENT, ONCE], // prettier-ignore
  ["main runs a git push", "Bash", { command: CD_PUSH }, undefined, "refuse"],
  ["an agent not the push lane runs a git push", "Bash", { command: CD_PUSH }, "xenomoon:developer", "refuse"], // prettier-ignore
  ["main reads an image", "Read", { file_path: `${WT}/shot.png` }, undefined, ONCE],
  ["main runs a tool outside the flow", "WebFetch", { url: "https://example.invalid" }, undefined, ALWAYS], // prettier-ignore
];

test("the approver's answer per recorded call: no card, one card with its buttons, or a refusal", async () => {
  process.env.FAKE_HOW_FAR = "push";
  for (const [name, toolName, input, agent, expected] of ROWS) {
    const { behavior, cards } = await decide(toolName, input, agent);
    const seen = cards.map((c) => ({ agent: c.agent, buttons: c.buttons }));
    if (expected === "allow")
      assert.deepEqual({ behavior, cards }, { behavior: "allow", cards: [] }, name); // prettier-ignore
    else if (expected === "refuse")
      assert.deepEqual({ behavior, cards }, { behavior: "deny", cards: [] }, name); // prettier-ignore
    else {
      assert.deepEqual(seen, [{ agent: agent ?? "main", buttons: expected }], name);
      assert.equal(behavior, "deny", `${name}: answered deny`);
      assert.equal((await decide(toolName, input, agent, "ask", true)).behavior, "allow", `${name}: answered allow`); // prettier-ignore
    }
  }
});

test("the flow's own actions are logged as policy flow", async () => {
  for (const tool of ["Agent", CODEX_TOOL, HERMES_TOOL])
    assert.deepEqual((await decide(tool, DISPATCH)).logged, ["flow"], tool);
});

// The main loop's role gate holds for both names of the spawn tool ("Agent" is what the SDK sends):
// a generic agent and an over-long brief are refused with no card, before the flow's allow.
test("the role gate refuses the main session's generic agent and over-long brief by either spawn name", async () => {
  for (const tool of ["Agent", "Task"]) {
    const generic = await decide(tool, { ...DISPATCH, subagent_type: "general-purpose" });
    assert.deepEqual({ b: generic.behavior, c: generic.cards }, { b: "deny", c: [] }, `${tool} generic`); // prettier-ignore
    const long = await decide(tool, { ...DISPATCH, prompt: "x".repeat(2501) });
    assert.deepEqual({ b: long.behavior, c: long.cards }, { b: "deny", c: [] }, `${tool} brief`);
  }
});

test("a sub-agent's nested dispatch, an agent outside the roster and another tool still show the card", async () => {
  assert.deepEqual(await kinds(decide("Agent", DISPATCH, "developer")), ["permission"]);
  assert.deepEqual(await kinds(decide("Agent", { ...DISPATCH, subagent_type: "nobody" })), ["permission"]); // prettier-ignore
  assert.deepEqual(await kinds(decide("Agent", { ...DISPATCH, subagent_type: "other:senior-analyst" })), ["permission"]); // prettier-ignore
  for (const type of ["xenomoon:senior-analyst:unknown", ":senior-analyst", "xenomoon:"])
    assert.deepEqual(await kinds(decide("Agent", { ...DISPATCH, subagent_type: type })), ["permission"], type); // prettier-ignore
});
