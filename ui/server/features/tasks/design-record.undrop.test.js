// A drop repeats the finding's title, and an undrop brings a dropped finding back until the owner
// answers (#214 slice 2): the title check is free of case and spaces and its refusal names the
// real title and the finding that owns the given one; undropFinding is refused once the owner
// answered any finding or OK'd the "0 kept" screen.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  checkDesign,
  approve,
  saveAttack,
  answerFindings,
  dropFinding,
  undropFinding,
  ackNoneKept,
  designReady,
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
const NOW = "2026-12-01T10:10:00Z";

/** @type {DesignFinding[]} */
const FINDINGS = [
  { id: "F1", severity: "P1", kind: "business", title: "The screen hides the total", text: "a" },
  { id: "F2", severity: "P2", kind: "tech", title: "The cache never expires", text: "b" },
  { id: "F3", severity: "P2", kind: "tech", title: "The retry loops forever", text: "c" },
];

/** A flow at design, approved, attacked with FINDINGS. @returns {FlowState} */
function attacked() {
  const checked = checkDesign({ lines: LINES, slices: [{ title: "First", text: "do one" }] });
  assert.ok(checked.design, checked.error);
  const flow = { issue: "214", at: "design", triage: 0, fix: 0 };
  const a = approve(flow, checked.design, { slices: { 1: "approve" } }, "2026-12-01T10:00:00Z");
  assert.ok(a.state, a.error);
  const s = saveAttack(a.state, FINDINGS, "2026-12-01T10:05:00Z");
  assert.ok(s.state, s.error);
  return s.state;
}

/** @param {FlowState} flow @param {string} id @param {string} findingTitle */
function drop(flow, id, findingTitle) {
  const by = id === "F1" ? "product-owner" : "senior-analyst";
  return dropFinding(flow, { id, why: "settled", by, findingTitle }, NOW);
}

test("drop: a title that is not the finding's is refused, naming its real title and the id that owns the given one", () => {
  const r = drop(attacked(), "F2", "The retry loops forever");
  assert.equal(r.state, undefined);
  assert.match(r.error ?? "", /drop refused: the title given for F2 is not its title/);
  assert.match(r.error ?? "", /F2 is "The cache never expires"/);
  assert.match(r.error ?? "", /"The retry loops forever" is the title of F3/);
});

test("drop: a title owned by no finding is refused; a blank title is refused", () => {
  const r = drop(attacked(), "F2", "Something else");
  assert.match(r.error ?? "", /F2 is "The cache never expires"[\s\S]*no finding has the title/);
  const blank = drop(attacked(), "F2", "  ");
  assert.match(blank.error ?? "", /no title given for F2/);
  for (const x of [r, blank]) assert.equal(x.state, undefined);
});

test("drop: the title matches without regard to case and spaces", () => {
  const r = drop(attacked(), "F2", "  the CACHE never   expires ");
  assert.ok(r.state, r.error);
  assert.equal(r.state.attack?.drops?.F2?.by, "senior-analyst");
});

test("undrop: before the owner answers, the dropped finding comes back as kept and needs his answer", () => {
  const d = drop(attacked(), "F2", "The cache never expires");
  assert.ok(d.state, d.error);
  const u = undropFinding(d.state, { id: "F2", why: "wrong id dropped", by: "senior-analyst" });
  assert.ok(u.state, u.error);
  assert.equal(Object.hasOwn(u.state.attack?.drops ?? {}, "F2"), false);
  assert.deepEqual(designReady(u.state), {
    ready: false,
    missing: "finding F1, F2, F3 has no answer: show the findings with the design tool.",
  });
  const a = answerFindings(u.state, { F1: "leave", F2: "leave", F3: "leave" }, NOW);
  assert.ok(a.state, a.error);
});

test("undrop: refused once the owner answered any finding, and once he OK'd the 0-kept screen", () => {
  let one = drop(attacked(), "F2", "The cache never expires").state;
  assert.ok(one);
  const answered = answerFindings(one, { F1: "leave", F3: "leave" }, NOW);
  assert.ok(answered.state, answered.error);
  const r1 = undropFinding(answered.state, { id: "F2", why: "x", by: "senior-analyst" });
  assert.match(r1.error ?? "", /undrop refused: the owner already answered the findings of #214/);
  for (const [id, t] of /** @type {const} */ ([
    ["F1", "The screen hides the total"],
    ["F3", "The retry loops forever"],
  ])) {
    const n = drop(one, id, t);
    assert.ok(n.state, n.error);
    one = n.state;
  }
  const ok = ackNoneKept(one, NOW);
  assert.ok(ok.state, ok.error);
  const r2 = undropFinding(ok.state, { id: "F2", why: "x", by: "senior-analyst" });
  assert.match(r2.error ?? "", /undrop refused: the owner already OK'd/);
  for (const r of [r1, r2]) assert.equal(r.state, undefined);
});

test("undrop: a finding not dropped, a blank why, the wrong side and away from Design are refused", () => {
  const flow = attacked();
  const notDropped = undropFinding(flow, { id: "F2", why: "x", by: "senior-analyst" });
  assert.match(notDropped.error ?? "", /F2 is not dropped/);
  const d = drop(flow, "F2", "The cache never expires").state;
  assert.ok(d);
  const blank = undropFinding(d, { id: "F2", why: " ", by: "senior-analyst" });
  assert.match(blank.error ?? "", /no reason given for F2/);
  const side = undropFinding(d, { id: "F2", why: "x", by: "product-owner" });
  assert.match(side.error ?? "", /F2 is a tech finding/);
  const away = undropFinding({ ...d, at: "plan" }, { id: "F2", why: "x", by: "senior-analyst" });
  assert.match(away.error ?? "", /undrop refused: #214 is at "plan", not "design"/);
  for (const r of [notDropped, blank, side, away]) assert.equal(r.state, undefined);
});
