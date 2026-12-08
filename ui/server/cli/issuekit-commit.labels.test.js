// issuekit commit sets only the deploy-gate labels the issues repo has (#142): gh refuses the whole
// `issue edit` when one named label is missing, so the repo's labels are read once first. gh is a
// fake that answers `label list` and records every argv; nothing leaves the machine.
import { test } from "node:test";
import assert from "node:assert/strict";
import { stampLabels } from "./issuekit-commit.js";

/** @typedef {import("./issuekit-lib.js").RunResult} RunResult */

const LIST = ["label", "list", "-R", "o/r", "--limit", "500", "--json", "name,color,description"];
const EDIT = ["issue", "edit", "5", "-R", "o/r"];

/**
 * A gh that answers `label list` with `list` and `issue edit` with `edit`, recording each argv.
 * @param {RunResult} list @param {RunResult} [edit]
 */
function fakeGh(list, edit = { status: 0, out: "", err: "" }) {
  /** @type {string[][]} */
  const calls = [];
  /** @param {string[]} args @returns {RunResult} */
  const gh = (args) => {
    calls.push(args);
    return args[0] === "label" ? list : edit;
  };
  return { gh, calls };
}

/** @param {string[]} names @returns {RunResult} */
const labels = (names) => ({ status: 0, out: JSON.stringify(names.map((name) => ({ name }))), err: "" }); // prettier-ignore

test("commit labels: the repo has all three → one read, then the edit with all three flags", () => {
  const f = fakeGh(labels(["bug", "committed", "fixed-pending-deploy", "needs-deploy"]));
  const line = stampLabels("o/r", "5", "#5", f.gh);
  assert.deepEqual(f.calls, [
    LIST,
    [...EDIT, "--add-label", "committed", "--add-label", "fixed-pending-deploy", "--remove-label", "needs-deploy"], // prettier-ignore
  ]);
  assert.equal(line, "  #5: committed + fixed-pending-deploy");
});

test("commit labels: no needs-deploy on the repo → the edit adds the two and removes nothing; the line says so", () => {
  const f = fakeGh(labels(["committed", "fixed-pending-deploy"]));
  const line = stampLabels("o/r", "5", "#5", f.gh);
  assert.deepEqual(f.calls, [LIST, [...EDIT, "--add-label", "committed", "--add-label", "fixed-pending-deploy"]]); // prettier-ignore
  assert.equal(line, "  #5: committed + fixed-pending-deploy (o/r has no needs-deploy label)");
});

test("commit labels: no fixed-pending-deploy → only committed is added, and the line says the deploy workflow will not close it", () => {
  const f = fakeGh(labels(["committed", "needs-deploy"]));
  const line = stampLabels("o/r", "5", "issue 5", f.gh);
  assert.deepEqual(f.calls, [LIST, [...EDIT, "--add-label", "committed", "--remove-label", "needs-deploy"]]); // prettier-ignore
  assert.equal(
    line,
    "  issue 5: committed (o/r has no fixed-pending-deploy label) — without fixed-pending-deploy the deploy workflow does not close this issue; close it by hand once it ships", // prettier-ignore
  );
});

test("commit labels: neither add-label on the repo → no edit at all; one line names what the repo lacks", () => {
  const f = fakeGh(labels(["needs-deploy"]));
  const line = stampLabels("o/r", "5", "#5", f.gh);
  assert.deepEqual(f.calls, [LIST]);
  assert.equal(line.split("\n").length, 1);
  assert.match(line, /^ {2}#5: no label set \(o\/r has no committed, fixed-pending-deploy label\) — without fixed-pending-deploy/); // prettier-ignore
});

test("commit labels: the list cannot be read (gh fails, not a list, not JSON, 500 rows) → today's edit with all three", () => {
  const full = [...EDIT, "--add-label", "committed", "--add-label", "fixed-pending-deploy", "--remove-label", "needs-deploy"]; // prettier-ignore
  const unread = [
    { status: 1, out: "", err: "HTTP 502" },
    { status: 0, out: "{}", err: "" },
    { status: 0, out: "not json", err: "" },
    labels(Array.from({ length: 500 }, (_, i) => `l${i}`)),
  ];
  for (const list of unread) {
    const f = fakeGh(list);
    assert.equal(stampLabels("o/r", "5", "#5", f.gh), "  #5: committed + fixed-pending-deploy", list.out.slice(0, 20)); // prettier-ignore
    assert.deepEqual(f.calls, [LIST, full], list.out.slice(0, 20));
  }
});

test("commit labels: the list cannot be read and the edit fails → the LABELS NOT SET message, as before", () => {
  const f = fakeGh({ status: 1, out: "", err: "HTTP 502" }, { status: 1, out: "", err: "'needs-deploy' not found" }); // prettier-ignore
  const line = stampLabels("o/r", "5", "#5", f.gh);
  assert.equal(f.calls.length, 2);
  assert.equal(
    line,
    "  #5: LABELS NOT SET ('needs-deploy' not found) — the deploy workflow closes on\n" +
      "  fixed-pending-deploy, so set it by hand or this fix stays open after it ships.",
  );
});
