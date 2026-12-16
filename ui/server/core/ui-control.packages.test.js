// #179 on the hub web gate: the shared case table (package-gate-test-support.js). Cases of the plain
// checkout run through classifyConsequential with the hub bound to it; the other fixtures (a hub bound
// to a workspace, an old board, push-to-main) through the same packageGate call ui-control makes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { CASES, P, WORKER_DENY, WT179, hubCommand } from "../../lib/package-gate-test-support.js";

process.env.GAME_DIR = P;
const { classifyConsequential, preToolGate } = await import("./ui-control.js");
const { getActionPolicy } = await import("./config.js");
const { packageGate } = await import("../../lib/package-gate.js");

/** The web gate's answer. @param {{ denials: string[], questions: string[] }} r */
const answer = (r) => (r.denials.length ? "deny" : r.questions.length ? "ask" : "allow");

for (const c of CASES.filter((x) => x.project === P && !x.hookOnly))
  test(`web gate: ${c.name}`, () => {
    const r = classifyConsequential(hubCommand(c), getActionPolicy(), c.agent === "main" ? "main" : "developer"); // prettier-ignore
    assert.equal(answer(r), c.want, JSON.stringify(r));
    const says = c.says ?? (c.want === "deny" && c.agent === "worker" ? WORKER_DENY : undefined);
    if (says) assert.match((c.want === "ask" ? r.questions : r.denials)[0] ?? "", says);
    if (c.want === "ask") assert.deepEqual(r.kinds, ["dependencies"]);
  });

for (const c of CASES.filter((x) => x.project !== P))
  test(`web gate (hub bound to the fixture): ${c.name}`, () => {
    const v = packageGate(hubCommand(c), { installDir: c.project, projectDir: c.project });
    assert.equal(v.allow, c.want === "allow", JSON.stringify(v));
  });

/** The hub's gate on an unnamed package from the main session. @param {boolean} autonomous
 * @param {boolean} yes the owner's click on the permission card */
async function mainAsks(autonomous, yes) {
  /** @type {{ reason?: string }[]} */ const cards = [];
  const res = await preToolGate({
    session: { autonomousActive: autonomous },
    waitFor: async (_k, /** @type {{ reason?: string }} */ card) => (cards.push(card), { allow: yes }), // prettier-ignore
    log: () => {},
    toolName: "Bash",
    input: { command: `cd ${WT179} && npm i -D -E right-pad@1.0.0` },
    agent: "main",
  });
  return { res, cards };
}

test("web gate: the main session's card shows the command, why and the External line; Yes runs, No refuses", async () => {
  const yes = await mainAsks(false, true);
  assert.equal(yes.res?.behavior, "allow");
  assert.equal(yes.cards.length, 1);
  assert.match(yes.cards[0]?.reason ?? "", /Command: cd .* && npm i -D -E right-pad@1\.0\.0\nWhy it does not match: .+\nThe Design's External line: node:fs and git; package: add dev left-pad@1\.3\.0/); // prettier-ignore
  const no = await mainAsks(false, false);
  assert.equal(no.res?.behavior, "deny");
});

test("web gate: an autonomous hub session is refused, no card", async () => {
  const r = await mainAsks(true, true);
  assert.equal(r.res?.behavior, "deny");
  assert.equal(r.cards.length, 0);
  assert.match(r.res && "message" in r.res ? r.res.message : "", /An autonomous run cannot answer this, so it is refused/); // prettier-ignore
});
