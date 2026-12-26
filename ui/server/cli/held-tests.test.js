// The held-tests rule (#256): with the label run-tests a merge needs a finished run named run-tests
// on the reviewed commit with one job that really succeeded. gh is a fake function; no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { RUN_LIST_LIMIT, addLabelCommand, heldTestsCheck } from "./held-tests.js";

const REPO = "acme-co/alpha-app";
const SHA = "c".repeat(40);
const NOT_FOUND = { status: 1, out: "", err: "gh: Not Found (HTTP 404)" };
const OK = { status: 0, out: "{}", err: "" };

/** A fake gh: the label answer, the run list, and each run's view by id; logs every argv.
 * @param {{ label?: { status: number, out: string, err: string }, list?: object[] | null,
 *   views?: Record<string, object> }} fake */
function fakeGh({ label = OK, list = [], views = {} }) {
  /** @type {string[]} */ const calls = [];
  /** @param {string[]} args */
  const gh = (args) => {
    calls.push(args.join(" "));
    if (args[0] === "api") return label;
    if (args[1] === "list")
      return list === null ? { status: 1, out: "", err: "boom" } : { status: 0, out: JSON.stringify(list), err: "" }; // prettier-ignore
    const view = views[args[2] ?? ""];
    return view ? { status: 0, out: JSON.stringify(view), err: "" } : { status: 1, out: "", err: "no run" }; // prettier-ignore
  };
  return { gh, calls };
}
/** A run of the list. @param {number} id @param {string} [status] @param {string} [title] */
const run = (id, status = "completed", title = "run-tests") => ({ databaseId: id, displayTitle: title, status }); // prettier-ignore
/** A run's view. @param {string} status @param {string[]} conclusions */
const view = (status, ...conclusions) => ({ status, jobs: conclusions.map((c) => ({ status: "completed", conclusion: c })) }); // prettier-ignore
/** @param {Parameters<typeof fakeGh>[0]} fake */
const check = (fake) => {
  const f = fakeGh(fake);
  return { v: heldTestsCheck(REPO, SHA, 7, f.gh), calls: f.calls };
};

test("held tests: a 404 on the label is off: the merge goes on as today and no run is read", () => {
  const { v, calls } = check({ label: NOT_FOUND });
  assert.deepEqual(v, { held: false, ok: true, code: "off", reason: "" });
  assert.deepEqual(calls, [`api repos/${REPO}/labels/run-tests`]);
});

test("held tests: any other failed label read blocks the merge", () => {
  const { v, calls } = check({ label: { status: 1, out: "", err: "gh: Bad credentials (HTTP 401)" } }); // prettier-ignore
  assert.equal(v.ok, false);
  assert.equal(v.code, "label-unreadable");
  assert.match(v.reason, /HTTP 401/);
  assert.equal(calls.length, 1);
});

test("held tests: label on and no run on the reviewed commit → blocked, naming the label command", () => {
  const { v, calls } = check({ list: [run(1, "completed", "Other CI")] });
  assert.equal(v.code, "no-run");
  assert.equal(v.ok, false);
  assert.match(v.reason, /gh pr edit 7 --add-label run-tests/);
  assert.equal(check({ list: [] }).v.code, "no-run");
  assert.match(calls[1] ?? "", new RegExp(`^run list -R ${REPO} --commit ${SHA} --event pull_request -L 100 --json databaseId,displayTitle,status$`)); // prettier-ignore
});

test("held tests: a full page of runs (the list limit) blocks, since a run beyond it is unseen; one row fewer is judged", () => {
  const others = Array.from({ length: RUN_LIST_LIMIT - 1 }, (_, i) =>
    run(i + 2, "completed", "Other CI"),
  );
  const views = { 1: view("completed", "success") };
  const full = check({ list: [run(1), ...others], views });
  assert.equal(full.v.code, "runs-unreadable");
  assert.equal(full.v.ok, false);
  assert.match(full.v.reason, /too many runs/);
  assert.equal(full.calls.length, 2, "no run is viewed on a full page");
  assert.equal(check({ list: [run(1), ...others.slice(1)], views }).v.code, "pass");
});

test("held tests: only the run-name counts: a workflow named run-tests with another run-name is no real run", () => {
  const other = { databaseId: 1, displayTitle: "Other CI", name: "run-tests", status: "completed" };
  const { v } = check({ list: [other], views: { 1: view("completed", "success") } });
  assert.equal(v.code, "no-run");
  assert.equal(v.ok, false);
});

test("held tests: a run not finished → blocked", () => {
  const { v } = check({ list: [run(1, "in_progress")], views: { 1: view("in_progress", "") } });
  assert.equal(v.code, "not-finished");
  assert.equal(v.ok, false);
});

test("held tests: a finished run whose only job was skipped → blocked: a skipped job is not a success", () => {
  const { v } = check({ list: [run(1)], views: { 1: view("completed", "skipped") } });
  assert.equal(v.code, "no-real-job");
  assert.equal(v.ok, false);
});

test("held tests: a finished run with one job that really succeeded → the merge may go on", () => {
  const { v, calls } = check({ list: [run(1)], views: { 1: view("completed", "skipped", "success") } }); // prettier-ignore
  assert.deepEqual(v, { held: true, ok: true, code: "pass", reason: "" });
  assert.equal(calls[2], `run view 1 -R ${REPO} --json status,jobs`);
});

test("held tests: several runs, one of them not finished → blocked, even with a success in another", () => {
  const list = [run(1), run(2, "queued")];
  const { v } = check({ list, views: { 1: view("completed", "success"), 2: view("queued") } });
  assert.equal(v.code, "not-finished");
  assert.match(v.reason, /\(2\)/);
});

test("held tests: an unreadable run list or run view blocks", () => {
  assert.equal(check({ list: null }).v.code, "runs-unreadable");
  assert.equal(check({ list: [run(1)] }).v.code, "runs-unreadable");
});

test("addLabelCommand names the gh command that starts the tests", () => {
  assert.equal(addLabelCommand(12), "gh pr edit 12 --add-label run-tests");
});
