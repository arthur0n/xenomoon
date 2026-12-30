// #319: a bug-route issue leaves Triage for Direction only when its Triage record says the cause is
// found. gh is injected (publishDeps), never run. GAME_DIR is a temp dir set before the dynamic import.
import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "../../../lib/test-temp-dir.js";
import { asProjectServer, startedOn } from "../../core/gh-identity-test-support.js";
import { checkRecord, renderRecord } from "../../../lib/issue-kinds.js";
import { markOf } from "../../../lib/issue-texts.js";

after(asProjectServer(undefined));

const scratch = realpathSync(testTempDir("xeno-store-cause-"));
process.env.GAME_DIR = scratch;
const store = await import("./tasks-store.js");
const { causeOf } = await import("./tasks-store.cause.js");
const { useOutsideCheck } = await import("./tasks-store.outside.js");
const { skippedOf } = await import("./flow-task.outside.js");

/** @typedef {import("../../../lib/types.js").Task} Task */
const dir = path.join(scratch, ".xenomoon");
const tasksFile = path.join(dir, "tasks.json");
const NOW = "2026-12-29T00:00:00.000Z";
const REPO = "acme/x";

beforeEach(() => {
  rmSync(dir, { recursive: true, force: true });
  startedOn(path.join(dir, "settings.json"));
});

/** #84 at Triage, on the bug route when `route`. @param {boolean} route */
function put(route) {
  mkdirSync(dir, { recursive: true });
  const flow = { issue: "84", at: "triage", triage: 0, fix: 0, prFix: 0, v: 2, ...(route ? { route: "bug", request: "bug: #84 login fails" } : {}) }; // prettier-ignore
  const task = { id: "t1", title: "#84 · Triage", owner: "agent", status: "in_progress", kind: "flow", created: NOW, flow }; // prettier-ignore
  writeFileSync(tasksFile, JSON.stringify([task], null, 2) + "\n");
}
/** @returns {Task[]} */
const board = () => {
  const raw = /** @type {unknown} */ (JSON.parse(readFileSync(tasksFile, "utf8")));
  return /** @type {Task[]} */ (raw);
};

const BASE = { summary: "login fails", severity: "high", area: "login", confidence: "high" };
/** A Triage comment with `fields`. @param {number} id @param {Record<string, string>} fields */
const triage = (id, fields) => ({ id, body: renderRecord("triage", { ...BASE, ...fields }, { issue: 84, repo: REPO }) }); // prettier-ignore

/** Readers of #84 whose thread is `comments`; `fail` makes the comment read throw.
 * @param {object[]} comments @param {boolean} [fail] */
const deps = (comments, fail = false) => ({
  repo: () => REPO,
  /** @param {string[]} args */
  gh: (args) => {
    if (args[0] !== "api") return JSON.stringify({ state: "OPEN" });
    if (fail) throw new Error("HTTP 502");
    return JSON.stringify([comments]);
  },
});

/** @param {object[]} comments @param {boolean} [fail] */
const toDirection = (comments, fail) =>
  store.applyTaskOp(/** @type {any} */ ({ op: "flow", issue: 84, to: "direction", _by: "main" }), NOW, {}, deps(comments, fail)); // prettier-ignore

test("the Triage record takes cause found | not found; found needs the root cause", () => {
  const at = { issue: 84, repo: REPO };
  assert.equal(checkRecord("triage", { ...BASE, cause: "found", rootCause: "a null token" }, at).error, undefined); // prettier-ignore
  assert.match(checkRecord("triage", { ...BASE, cause: "found" }, at).error ?? "", /needs the root cause/); // prettier-ignore
  assert.match(checkRecord("triage", { ...BASE, cause: "maybe" }, at).error ?? "", /not one of found \| not found/); // prettier-ignore
  assert.equal(causeOf(triage(1, { cause: "not found" }).body), "not found");
});

test("bug route, no Triage record: Direction refused, nothing written", () => {
  put(true);
  const before = readFileSync(tasksFile, "utf8");
  const r = toDirection([]);
  assert.match(r.error ?? "", /is a bug, and Direction opens only when its Triage record says the cause is found, and it has no Triage record/); // prettier-ignore
  assert.equal(readFileSync(tasksFile, "utf8"), before);
});

test("bug route, cause not found: refused, and the refusal names the one card to the owner", () => {
  put(true);
  const r = toDirection([triage(10, { cause: "found", rootCause: "old" }), triage(11, { cause: "not found" })]); // prettier-ignore
  assert.match(r.error ?? "", /it says not found\. Give the owner one card: \{op:"flow", issue:84, to:"waiting-owner"/); // prettier-ignore
  assert.equal(board()[0]?.flow?.at, "triage");
});

test("bug route, a record with no cause line, or comments that cannot be read: refused", () => {
  put(true);
  assert.match(toDirection([triage(10, {})]).error ?? "", /it has no cause line/);
  assert.match(toDirection([], true).error ?? "", /comments cannot be read: .*HTTP 502/);
});

test("bug route, cause found: Direction opens and the route stays", () => {
  put(true);
  const r = toDirection([triage(10, { cause: "found", rootCause: "the token is never refreshed" })]); // prettier-ignore
  assert.equal(r.error, undefined);
  const f = board()[0]?.flow;
  assert.equal(f?.at, "direction");
  assert.equal(f?.route, "bug");
  assert.equal(f?.request, "bug: #84 login fails");
});

/** #84 at Contract, on the small route when `small` (#324). @param {boolean} small */
function atContract(small) {
  mkdirSync(dir, { recursive: true });
  const flow = { issue: "84", at: "contract", triage: 0, fix: 0, prFix: 0, v: 2, howFar: "commit", ...(small ? { route: "small", request: "a small fix" } : {}) }; // prettier-ignore
  const task = { id: "t1", title: "#84 · Contract", owner: "agent", status: "in_progress", kind: "flow", created: NOW, flow }; // prettier-ignore
  writeFileSync(tasksFile, JSON.stringify([task], null, 2) + "\n");
}
/** Readers of #84 whose body is `body`; `fail` makes the read throw; `reads` counts the body reads.
 * @param {string} body @param {boolean} [fail] */
const bodyDeps = (body, fail = false) => {
  const seen = { reads: 0 };
  return {
    seen,
    repo: () => REPO,
    /** @param {string[]} args */
    gh: (args) => {
      if (args[0] !== "api") return JSON.stringify({ state: "OPEN" });
      seen.reads += 1;
      if (fail) throw new Error("HTTP 502");
      return JSON.stringify({ body });
    },
  };
};
/** @param {string} to @param {ReturnType<typeof bodyDeps>} d */
const fromContract = (to, d) =>
  store.applyTaskOp(/** @type {any} */ ({ op: "flow", issue: 84, to, _by: "main" }), NOW, {}, d);
const CONTRACT = `What: fix the label\nWhy: it is wrong\n${markOf("contract")}`;

test("small route: Contract → Build is refused with no contract and when the issue cannot be read; with the contract it moves", () => {
  atContract(true);
  const none = fromContract("build", bodyDeps("the original text"));
  assert.match(none.error ?? "", /#84 is a small change, and Build opens only once its contract is the issue body, and it has no contract/); // prettier-ignore
  assert.equal(board()[0]?.flow?.at, "contract");
  const failed = fromContract("build", bodyDeps(CONTRACT, true));
  assert.match(failed.error ?? "", /the issue cannot be read: .*HTTP 502/);
  assert.equal(board()[0]?.flow?.at, "contract");
  const ok = fromContract("build", bodyDeps(CONTRACT));
  assert.equal(ok.error, undefined, ok.error);
  assert.equal(board()[0]?.flow?.at, "build");
});

test("today's path: Contract → Design reads no contract, and Build stays closed", () => {
  atContract(false);
  const d = bodyDeps("", true);
  assert.match(fromContract("build", d).error ?? "", /refused/);
  assert.equal(fromContract("design", d).error, undefined);
  assert.equal(d.seen.reads, 0);
  assert.equal(board()[0]?.flow?.at, "design");
});

/** #84 at `at` in a project built outside the hub when `outside` (#340), with a landing check that
 * finds its commit (`landed`) or none. @param {string} at @param {boolean} outside @param {boolean} landed */
function early(at, outside, landed) {
  atContract(false);
  const flow = { issue: "84", at, triage: 0, fix: 0, prFix: 0, v: 2 };
  writeFileSync(tasksFile, JSON.stringify([{ id: "t1", title: "#84", owner: "agent", status: "in_progress", kind: "flow", created: NOW, flow }]) + "\n"); // prettier-ignore
  writeFileSync(
    path.join(dir, "settings.json"),
    JSON.stringify(outside ? { build: "outside" } : {}),
  );
  useOutsideCheck(
    landed
      ? (_i, s) => ({ ready: true, outside: { repo: scratch, ref: "main", sha: "a".repeat(40) }, skippedSteps: skippedOf(s, NOW) }) // prettier-ignore
      : () => ({ ready: false, missing: "no commit of #84 on main" }),
  );
}

test("#340 outside: Contract and Design → Proof with the contract and the commit on main, the skipped steps stored and named", () => {
  for (const at of ["contract", "design"]) {
    early(at, true, true);
    const r = fromContract("proof", bodyDeps(CONTRACT));
    assert.equal(r.error, undefined, r.error);
    const t = board()[0];
    assert.deepEqual([t?.flow?.at, t?.flow?.skippedSteps], ["proof", ["design", "plan"]], at);
    assert.ok(t?.title.endsWith(" · code skipped Design, Plan"), t?.title);
    assert.match(r.info ?? "", /code skipped Design, Plan/);
  }
});

test("#340 outside: refused with no contract (its contract comes first), and with no commit on main", () => {
  early("design", true, true);
  const none = fromContract("proof", bodyDeps("the original text"));
  assert.match(none.error ?? "", /#84 goes from Design to Proof only once its contract is the issue body \(its contract comes first\), and it has no contract/); // prettier-ignore
  assert.equal(board()[0]?.flow?.at, "design");
  early("contract", true, false);
  assert.match(fromContract("proof", bodyDeps(CONTRACT)).error ?? "", /no commit of #84 on main/);
  assert.equal(board()[0]?.flow?.at, "contract");
});

test("#340 a project built in the hub: Contract → Proof is refused, with no read of the issue", () => {
  early("contract", false, true);
  const d = bodyDeps(CONTRACT);
  assert.match(fromContract("proof", d).error ?? "", /only for a project built outside the hub/);
  assert.equal(d.seen.reads, 0);
  assert.equal(board()[0]?.flow?.at, "contract");
});

test("today's path: an issue with no route goes to Direction with no record read", () => {
  put(false);
  const r = toDirection([], true);
  assert.equal(r.error, undefined);
  assert.equal(board()[0]?.flow?.at, "direction");
});
