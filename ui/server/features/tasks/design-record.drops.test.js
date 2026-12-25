// Dropped findings (#123): the product-owner drops business findings, the senior-analyst tech
// ones, before the owner answers; the owner answers only the kept findings, and an attack whose
// every finding was dropped waits for the owner's OK of the "0 kept, N dropped" screen.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  checkDesign,
  approve,
  saveAttack,
  answerFindings,
  dropFinding,
  ackNoneKept,
  designReady,
  designStamp,
} from "./design-record.js";

/** @typedef {import("../../../lib/types.js").FlowState} FlowState */
/** @typedef {import("../../../lib/types.js").DesignFinding} DesignFinding */

const LINES = {
  ui: "no change",
  api: "no change",
  server: "one new function",
  db: "no change",
  external: "no change",
  deploy: "no change",
  test: "unit test: existing a.test.js. For this change, prove it works with npm test",
  notDelivered: "none",
};

/** A finding of the given kind (none when undefined: the shape from before kinds).
 * @param {string} id @param {"business" | "tech"} [kind] @returns {DesignFinding} */
function finding(id, kind) {
  /** @type {DesignFinding} */
  const f = { id, severity: "P1", title: id, text: id };
  if (kind) f.kind = kind;
  return f;
}

/** A flow at design, approved at t0, attacked at t1 with `findings`.
 * @param {DesignFinding[]} findings @returns {FlowState} */
function attacked(findings) {
  const checked = checkDesign({ lines: LINES, slices: [{ title: "First", text: "do one" }] });
  assert.ok(checked.design, checked.error);
  const flow = { issue: "123", at: "design", triage: 0, fix: 0 };
  const a = approve(flow, checked.design, { slices: { 1: "approve" } }, "2026-12-01T10:00:00Z");
  assert.ok(a.state, a.error);
  const s = saveAttack(a.state, findings, "2026-12-01T10:05:00Z");
  assert.ok(s.state, s.error);
  return s.state;
}

const NOW = "2026-12-01T10:10:00Z";
const BIZ_TECH = () => attacked([finding("F1", "business"), finding("F2", "tech")]);

/** @typedef {Parameters<typeof dropFinding>[1]} Drop */
/** dropFinding with the finding's title repeated (#214): here every finding's title is its id.
 * @param {FlowState} flow @param {Omit<Drop, "findingTitle">} drop @param {string} now */
const dropT = (flow, drop, now) => dropFinding(flow, { ...drop, findingTitle: drop.id }, now);
/** @param {FlowState} flow @param {Omit<Drop, "findingTitle">} drop @returns {FlowState} */
function dropped(flow, drop) {
  const r = dropT(flow, drop, NOW);
  assert.ok(r.state, r.error);
  return r.state;
}

test("dropFinding saves { by, why, at } under the id and leaves the rest of the attack", () => {
  const flow = BIZ_TECH();
  const next = dropped(flow, { id: "F1", why: "  out of scope  ", by: "product-owner" });
  assert.deepEqual(next.attack?.drops, {
    F1: { by: "product-owner", why: "out of scope", at: NOW },
  });
  assert.deepEqual(next.attack?.findings, flow.attack?.findings);
  assert.equal(flow.attack?.drops, undefined, "the input flow is not changed");
  const both = dropped(next, { id: "F2", why: "covered", by: "senior-analyst" });
  assert.deepEqual(Object.keys(both.attack?.drops ?? {}), ["F1", "F2"]);
});

test("dropFinding refuses with no saved attack, an unknown id and a blank why", () => {
  const flow = BIZ_TECH();
  const noAttack = { ...flow, attack: undefined };
  const r1 = dropT(noAttack, { id: "F1", why: "x", by: "product-owner" }, NOW);
  assert.match(r1.error ?? "", /no saved attack\. Run the Codex design attack first/);
  const r2 = dropT(flow, { id: "F9", why: "x", by: "product-owner" }, NOW);
  assert.match(
    r2.error ?? "",
    /F9 is not a finding of the attack\. Use one of the finding ids: F1, F2/,
  );
  const r3 = dropT(flow, { id: "F1", why: "   ", by: "product-owner" }, NOW);
  assert.match(r3.error ?? "", /no reason given for F1/);
  for (const r of [r1, r2, r3]) assert.equal(r.state, undefined);
});

test("dropFinding refuses a finding already dropped and one the owner already answered", () => {
  const once = dropped(BIZ_TECH(), { id: "F1", why: "x", by: "product-owner" });
  const again = dropT(once, { id: "F1", why: "y", by: "product-owner" }, NOW);
  assert.match(again.error ?? "", /F1 is already dropped/);
  assert.equal(again.state, undefined);
  const a = answerFindings(BIZ_TECH(), { F1: "leave", F2: "leave" }, NOW);
  assert.ok(a.state, a.error);
  const r = dropT(a.state, { id: "F2", why: "x", by: "senior-analyst" }, NOW);
  assert.match(r.error ?? "", /owner already answered F2/);
  assert.equal(r.state, undefined);
});

test("dropFinding: the product-owner drops only business, the senior-analyst only tech, nobody else", () => {
  const flow = BIZ_TECH();
  const po = dropT(flow, { id: "F2", why: "x", by: "product-owner" }, NOW);
  assert.match(
    po.error ?? "",
    /F2 is a tech finding and the product-owner drops only business ones\. Leave it to the senior-analyst/,
  );
  const sa = dropT(flow, { id: "F1", why: "x", by: "senior-analyst" }, NOW);
  assert.match(
    sa.error ?? "",
    /F1 is a business finding and the senior-analyst drops only tech ones\. Leave it to the product-owner/,
  );
  const other = dropT(
    flow,
    { id: "F1", why: "x", by: /** @type {Drop["by"]} */ (/** @type {unknown} */ ("owner")) },
    NOW,
  );
  assert.match(other.error ?? "", /"owner" may not drop a finding/);
  for (const r of [po, sa, other]) assert.equal(r.state, undefined);
});

test("dropFinding: a finding with no kind (saved before kinds) is tech", () => {
  const flow = attacked([finding("F1")]);
  const po = dropT(flow, { id: "F1", why: "x", by: "product-owner" }, NOW);
  assert.match(po.error ?? "", /F1 is a tech finding/);
  dropped(flow, { id: "F1", why: "x", by: "senior-analyst" });
});

test("answerFindings refuses an answer for a dropped finding and needs every kept one", () => {
  const flow = dropped(BIZ_TECH(), { id: "F1", why: "x", by: "product-owner" });
  const r1 = answerFindings(flow, { F1: "leave", F2: "leave" }, NOW);
  assert.match(r1.error ?? "", /finding F1 was dropped\. Answer only the kept findings/);
  assert.equal(r1.state, undefined);
  const r2 = answerFindings(flow, {}, NOW);
  assert.match(r2.error ?? "", /finding F2 has no answer/);
});

test("a mixed attack (one kept, one dropped) is ready once the kept finding is answered", () => {
  const flow = dropped(BIZ_TECH(), { id: "F1", why: "x", by: "product-owner" });
  assert.deepEqual(designReady(flow), {
    ready: false,
    missing: "finding F2 has no answer: show the findings with the design tool.",
  });
  const a = answerFindings(flow, { F2: "leave" }, NOW);
  assert.ok(a.state, a.error);
  assert.deepEqual(Object.keys(a.state.attack?.answers ?? {}), ["F2"]);
  assert.deepEqual(a.state.attack?.drops, flow.attack?.drops, "answering keeps the drops");
  assert.deepEqual(designReady(a.state), { ready: true });
});

test("every finding dropped: designReady refuses until the owner's OK is saved", () => {
  let flow = dropped(BIZ_TECH(), { id: "F1", why: "x", by: "product-owner" });
  flow = dropped(flow, { id: "F2", why: "y", by: "senior-analyst" });
  const before = designReady(flow);
  assert.equal(before.ready, false);
  assert.match(
    before.ready ? "" : before.missing,
    /every finding \(2\) was dropped: show the owner the "0 kept, 2 dropped" screen/,
  );
  const ok = ackNoneKept(flow, NOW);
  assert.ok(ok.state, ok.error);
  assert.equal(ok.state.attack?.noneKeptOkAt, NOW);
  assert.deepEqual(designReady(ok.state), { ready: true });
});

test("ackNoneKept refuses when a finding is kept and when nothing was dropped", () => {
  const some = dropped(BIZ_TECH(), { id: "F1", why: "x", by: "product-owner" });
  const r1 = ackNoneKept(some, NOW);
  assert.match(r1.error ?? "", /finding F2 is kept/);
  const none = attacked([]);
  const r2 = ackNoneKept(none, NOW);
  assert.match(r2.error ?? "", /has no findings and nothing was dropped/);
  const noAttack = ackNoneKept({ ...some, attack: undefined }, NOW);
  assert.match(noAttack.error ?? "", /no saved attack/);
  for (const r of [r1, r2, noAttack]) assert.equal(r.state, undefined);
  assert.deepEqual(designReady(none), { ready: true }, "zero findings still need nothing");
});

test("designStamp changes when a drop or the OK is saved", () => {
  const flow = BIZ_TECH();
  const one = dropped(flow, { id: "F1", why: "x", by: "product-owner" });
  assert.notEqual(designStamp(one), designStamp(flow));
  const both = dropped(one, { id: "F2", why: "y", by: "senior-analyst" });
  assert.notEqual(designStamp(both), designStamp(one));
  const ok = ackNoneKept(both, NOW);
  assert.ok(ok.state, ok.error);
  assert.notEqual(designStamp(ok.state), designStamp(both));
});

test("an attack saved before drops and kinds is all kept, all tech, and ready once answered", () => {
  const old = attacked([finding("F1"), finding("F2")]);
  assert.equal(old.attack?.drops, undefined);
  assert.equal(designReady(old).ready, false);
  const a = answerFindings(old, { F1: "leave", F2: "leave" }, NOW);
  assert.ok(a.state, a.error);
  assert.deepEqual(designReady(a.state), { ready: true });
});

test("a second attack is refused and the refusal says a new one runs only after a return to Design", () => {
  const flow = BIZ_TECH();
  const r = saveAttack(flow, [], NOW);
  assert.match(
    r.error ?? "",
    /already attacked \(2 findings\)\. A new attack runs only after a return to Design\./,
  );
  assert.equal(r.state, undefined);
});

test("dropFinding and ackNoneKept refuse away from the Design step and change nothing", () => {
  const all = dropped(dropped(BIZ_TECH(), { id: "F1", why: "x", by: "product-owner" }), {
    id: "F2",
    why: "y",
    by: "senior-analyst",
  });
  for (const at of ["plan", "build", "waiting-owner"]) {
    const away = { ...BIZ_TECH(), at };
    const d = dropT(away, { id: "F1", why: "x", by: "product-owner" }, NOW);
    assert.match(d.error ?? "", new RegExp(`drop refused: #123 is at "${at}", not "design"`));
    const k = ackNoneKept({ ...all, at }, NOW);
    assert.match(k.error ?? "", new RegExp(`OK refused: #123 is at "${at}", not "design"`));
    assert.equal(d.state, undefined);
    assert.equal(k.state, undefined);
  }
});
