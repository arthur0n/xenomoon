// #333: the record command an approved Design names is refused for every agent until the owner's
// Yes on the record card; a trial (more arguments) passes; after the Yes only that exact command in
// that folder runs; after a No it stays refused. The board is injected: no file, no git.
import { test } from "node:test";
import assert from "node:assert/strict";
import { RECORDS_SAID_NO, recordsDeny } from "./records-gate.js";

/** @typedef {import("./types.js").Task} Task */
const P = "/w/alpha-app";
const DB = "records: 29 run: `node scripts/fix.js` trial: `node scripts/fix.js --dry` undo: `node scripts/undo.js`"; // prettier-ignore

/** A board with #84's flow at Proof, its Design approved with `db`, and `more` on the flow.
 * @param {Record<string, unknown>} [more] @param {string} [approvedAt] @returns {Task[]} */
const board = (more = {}, approvedAt = "2026-12-30T00:00:00Z") => [
  /** @type {Task} */ (/** @type {unknown} */ ({ id: "t1", title: "#84", owner: "agent", status: "in_progress", kind: "flow", created: "x", flow: { issue: "84", at: "proof", triage: 0, fix: 0, design: { lines: { db: DB }, slices: [], approvedAt }, ...more } })), // prettier-ignore
];
/** @param {string} cmd @param {Task[]} list @param {string} [cwd] */
const deny = (cmd, list, cwd = P) =>
  recordsDeny(cmd, { cwd, projectDir: P, readBoard: () => list });
const YES = { recordsYes: { command: "node scripts/fix.js", cwd: P } };

test("before the Yes: the Design's command is refused, also with rtk or after a cd; the refusal names the card call", () => {
  const list = board();
  const msg = deny("node scripts/fix.js", list);
  assert.match(msg ?? "", /approved Design of #84 names it on its DB line \(records: 29\)/);
  assert.match(
    msg ?? "",
    /records: \{ count: .*command: "node scripts\/fix\.js", cwd: "\/w\/alpha-app"/,
  );
  assert.ok(deny("rtk node scripts/fix.js", list));
  assert.ok(deny("cd /w/alpha-app && node scripts/fix.js", list, "/elsewhere"));
});

test("a trial with more arguments, another command, an unapproved Design or no board pass", () => {
  assert.equal(deny("node scripts/fix.js --dry", board()), null);
  assert.equal(deny("npm test", board()), null);
  assert.equal(deny("node scripts/fix.js", board({}, "")), null);
  assert.equal(recordsDeny("node scripts/fix.js", { cwd: P, projectDir: P, readBoard: () => null }), null); // prettier-ignore
});

test("after the Yes: only the exact command in that folder runs", () => {
  assert.equal(deny("node scripts/fix.js", board(YES)), null);
  assert.equal(deny("cd /w/alpha-app && node scripts/fix.js", board(YES), "/elsewhere"), null);
  assert.ok(deny("node scripts/fix.js", board(YES), "/w/other"), "another folder");
});

test("after the No: refused with the No text", () => {
  const list = board({ recordsNo: { command: "node scripts/fix.js", cwd: P } });
  assert.equal(deny("node scripts/fix.js", list), RECORDS_SAID_NO);
});
