// #265 slice 1: the design, codex and review tools name an issue through resolveIssue. A bare
// number that two open flows share, and a repo key (`x#5`) outside a multi-repo project (keys on since slice 4), are refused
// by each tool with the resolver's reason, before anything runs.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const TMP = mkdtempSync(path.join(tmpdir(), "xeno-issue-ref-tools-"));
process.env.XENOMOON_DOMAIN = "webapp";
process.env.GAME_DIR = TMP;
const store = await import("../features/tasks/tasks-store.js");
const { makeDesignTool } = await import("./design-tool.js");
const { makeCallerQueue } = await import("../core/session-permissions.js");
const { attackStart, attackEnd } = await import("./design-attack.js");
const { prRefusal } = await import("./codex-tool.pr-review.js");
const { prComments } = await import("./pr-comments-tool.js");
const { rejectFinding } = await import("./reject-finding-tool.js");

/** An open flow task at Design for `key`. @param {string} key */
const flowTask = (key) => ({
  id: `t-${key}`,
  kind: "flow",
  status: "todo",
  title: `${key} · Design`,
  flow: { issue: key, at: "design" },
});

beforeEach(() => {
  store.writeTasks(/** @type {any} */ ([flowTask("x#5"), flowTask("y#5")]));
});

/** A dependency the refusal returns before using. @type {unknown} */
const unused = {};
const TWO = /issue #5 names 2 open flows \(x#5, y#5\)/;
const OFF = /names a repo, and this project is not a multi-repo project/;

test("design tool: two open flows with the number, or a repo key outside a multi-repo project, are refused", async () => {
  const never = /** @type {import("../../lib/types.js").WaitFor} */ (unused);
  const t = makeDesignTool(never, () => undefined, makeCallerQueue());
  for (const [issue, why] of /** @type {const} */ ([
    ["5", TWO],
    ["x#5", OFF],
  ])) {
    const res = /** @type {{ content: { text: string }[], isError?: true }} */ (
      await t.handler(/** @type {any} */ ({ op: "publish", issue }), {})
    );
    assert.equal(res.isError, true);
    assert.match(res.content[0]?.text ?? "", /^publish refused: /);
    assert.match(res.content[0]?.text ?? "", why);
  }
});

test("design attack: refused before anything runs", () => {
  for (const [issue, why] of /** @type {const} */ ([
    ["#5", TWO],
    ["x#5", OFF],
  ])) {
    const pin = attackStart("adversarial-review", { issue });
    attackEnd(pin);
    assert.equal(typeof pin, "string");
    assert.match(/** @type {string} */ (pin), /^design attack refused: /);
    assert.match(/** @type {string} */ (pin), why);
  }
});

test("pr-review and audit: refused before anything runs", () => {
  for (const kind of ["pr-review", "audit"]) {
    assert.match(String(prRefusal(kind, { issue: 5 })), TWO);
    assert.match(String(prRefusal(kind, { issue: "x#5" })), OFF);
  }
  assert.equal(prRefusal("audit", {}), null);
});

test("pr_comments: refused before anything runs", async () => {
  const d = /** @type {Required<import("./pr-comments-tool.js").PrCommentsDeps>} */ (unused);
  assert.match(await prComments({ issue: "5" }, d), TWO);
  assert.match(await prComments({ issue: "x#5" }, d), OFF);
});

test("reject_finding: refused before anything runs", () => {
  const input = { head: "a", id: "F1", kind: "not-caused", reason: "r", evidence: "a.js:1" };
  const d = /** @type {import("./reject-finding-tool.js").RejectDeps} */ (unused);
  assert.match(rejectFinding({ ...input, issue: 5 }, "senior-analyst", d), TWO);
  assert.match(rejectFinding({ ...input, issue: "x#5" }, "senior-analyst", d), OFF);
});
