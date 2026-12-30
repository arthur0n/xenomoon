// The library tool's hold (#76): a client `new` for an issue with an open flow and no change folder
// is checked, held on the flow through the flow writer, broadcast; the refusals say what to do.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "../../lib/test-temp-dir.js";
import { makeLibraryTool } from "./library-tool.js";
import { issueChangeDir } from "./library-tool.hold.js";

/** @typedef {import("../../lib/types.js").Task} Task */
/** @typedef {import("../../lib/types.js").FlowState} FlowState */

/** A board with the open flow of issue 9 (no change folder) and a done flow of issue 5; the tool
 * over it with an in-memory flow writer. */
function rig(keys = ["9"], more = {}) {
  const s = {
    board: /** @type {Task[]} */ (
      /** @type {unknown} */ ([
        ...keys.map((issue) => ({ id: `t${issue}`, kind: "flow", status: "in_progress", title: `${issue} · Design`, flow: { issue, at: "design", triage: 0, fix: 0 } })), // prettier-ignore
        { id: "t5", kind: "flow", status: "done", title: "#5 · done", flow: { issue: "5", at: "done", triage: 0, fix: 0 } }, // prettier-ignore
      ])
    ),
  };
  /** @type {Task[][]} */
  const sent = [];
  const t = makeLibraryTool(/** @type {any} */ ({
    projectDir: testTempDir("library-hold-"),
    changeDirFor: () => null,
    by: "agent:session",
    readTasks: () => s.board,
    writeFlow: (/** @type {string} */ issue, /** @type {(f: FlowState) => { state?: FlowState }} */ fn) => {
      const open = s.board.find((t) => t.flow?.issue === issue && t.status !== "done");
      const state = /** @type {FlowState} */ (fn(/** @type {FlowState} */ (open?.flow)).state);
      s.board = s.board.map((t) => (t === open ? { ...t, flow: state } : t));
      return { state, list: s.board };
    },
    broadcast: (/** @type {Task[]} */ list) => sent.push(list),
    ...more,
  })); // prettier-ignore
  /** @param {Record<string, unknown>} input */
  const call = async (input) =>
    /** @type {{ content: { text: string }[], isError?: boolean }} */ (await t.handler(/** @type {any} */ (input), {})); // prettier-ignore
  const held = () => s.board[0]?.flow?.held;
  return { call, held, sent };
}

const RULE = {
  action: "new",
  audience: "client",
  issue: 9,
  kind: "business-rules",
  slug: "refund-within-30-days",
  title: "Refunds within 30 days",
  description: "A refund is accepted within 30 days of delivery.",
  why: "The owner: we refund within 30 days.",
  tags: ["refunds"],
  _by: "product-owner",
};

test("a client rule for an open flow without a change folder is held, complete, and broadcast", async () => {
  const { call, held, sent } = rig();
  const r = await call(RULE);
  assert.equal(r.isError, undefined, r.content[0]?.text);
  assert.equal(r.content[0]?.text, "Held on issue 9: it is written into the change folder when Build runs land."); // prettier-ignore
  assert.deepEqual(held(), [{ kind: "business-rules", slug: "refund-within-30-days", title: "Refunds within 30 days", description: "A refund is accepted within 30 days of delivery.", tags: ["refunds"], sections: { why: "The owner: we refund within 30 days." }, by: "agent:product-owner" }]); // prettier-ignore
  assert.equal(sent.length, 1);
});

test("#294 built outside: a client new is held even with a change folder, its comment posted, no file written", async () => {
  const dir = testTempDir("library-hold-outside-");
  /** @type {string[]} */
  const posted = [];
  const { call, held } = rig(["9"], { changeDirFor: () => dir, buildOutside: () => true, postRecords: (/** @type {string} */ i) => (posted.push(i), "Record comments of #9: posted acme/x docs/library/business-rules/refund-within-30-days.md.") }); // prettier-ignore
  const r = await call(RULE);
  assert.equal(r.content[0]?.text, "Held on issue 9: the outside builder commits it from its issue comment.\nRecord comments of #9: posted acme/x docs/library/business-rules/refund-within-30-days.md."); // prettier-ignore
  assert.deepEqual(posted, ["9"]);
  assert.equal(held()?.[0]?.slug, "refund-within-30-days");
  assert.equal(existsSync(path.join(dir, "docs")), false);
  const hub = rig(["9"], { changeDirFor: () => dir, buildOutside: () => false, postRecords: () => "never" }); // prettier-ignore
  assert.doesNotMatch(String((await hub.call(RULE)).content[0]?.text), /Held|never/);
  assert.equal(existsSync(path.join(dir, "docs/library/business-rules/refund-within-30-days.md")), true); // prettier-ignore
});

test("the same kind/slug held again replaces the first and says so", async () => {
  const { call, held } = rig();
  await call(RULE);
  const r = await call({ ...RULE, description: "A refund is accepted within 14 days." });
  assert.match(String(r.content[0]?.text), /^Held on issue 9, replacing the record held as business-rules\/refund-within-30-days: /); // prettier-ignore
  assert.deepEqual(held()?.map((h) => h.description), ["A refund is accepted within 14 days."]); // prettier-ignore
});

test("a hold runs the direct write's checks first: a bad slug or record text is refused, nothing held", async () => {
  const { call, held, sent } = rig();
  for (const bad of [
    { slug: "Refund Rule" },
    { why: "" },
    { kind: "verdicts" },
    { why: Array.from({ length: 25 }, (_, i) => `line ${i}`).join("\n") },
  ]) {
    // prettier-ignore
    const r = await call({ ...RULE, ...bad });
    assert.equal(r.isError, true, JSON.stringify(bad));
    assert.match(String(r.content[0]?.text), /^library refused: /);
  }
  assert.equal(held(), undefined);
  assert.equal(sent.length, 0);
});

test("#265: new, search and land refuse an issue number two open flows share, and a repo key outside a multi-repo project", async () => {
  const { call, held } = rig(["x#9", "y#9"]);
  const AMBIGUOUS = /^library refused: issue #9 names 2 open flows \(x#9, y#9\)\./;
  const cases = [RULE, { ...RULE, audience: "internal" }, { action: "search", query: "refund", issue: "#9" }, { action: "land", issue: 9 }]; // prettier-ignore
  for (const input of cases) {
    const r = await call(input);
    assert.equal(r.isError, true, JSON.stringify(input));
    assert.match(String(r.content[0]?.text), AMBIGUOUS, JSON.stringify(input));
  }
  const keyed = await call({ ...RULE, issue: "x#9" });
  assert.match(String(keyed.content[0]?.text), /^library refused: issue "x#9" names a repo, and this project is not a multi-repo project\./); // prettier-ignore
  assert.equal(held(), undefined);
});

test("#265: issueChangeDir gives a repo key to the folder reader as it is (x#12, folder <checkout>-x-12), a bare key as its number", () => {
  /** @type {(string | number)[]} */ const asked = [];
  const deps = { readTasks: () => [], repos: () => ["x", "y"], changeDirFor: (/** @type {string | number} */ i) => (asked.push(i), `/w/x-${String(i).replace("#", "-")}`) }; // prettier-ignore
  assert.deepEqual(issueChangeDir("x#12", deps), { changeDir: "/w/x-x-12" });
  assert.deepEqual(issueChangeDir("#12", deps), { changeDir: "/w/x-12" });
  assert.deepEqual(asked, ["x#12", 12]);
});

test("a client new with no issue, or an issue with no open flow, is refused with what to do", async () => {
  const { call, held } = rig();
  for (const issue of [undefined, 5, 8]) {
    const r = await call({ ...RULE, issue });
    assert.equal(r.isError, true);
    assert.match(String(r.content[0]?.text), /give `issue`, the issue the record belongs to \(its flow open\), or give audience `internal`\. /); // prettier-ignore
    // #331: with no real issue open, the entry waits for the next issue on the board.
    assert.match(String(r.content[0]?.text), /With no real issue open, open none for it: the entry waits for the next issue \(the tasks tool, op "add" with `nextIssue`\)$/); // prettier-ignore
  }
  assert.equal(held(), undefined);
});
