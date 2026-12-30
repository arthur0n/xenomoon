// The label decision, tested against label sets two REAL projects actually had. The drift in
// these fixtures is not invented: it is what `gh label list` returned on each, anonymised.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  diffLabels,
  printLabelReport,
  PIPELINE_LABELS,
  ISSUEKIT_LABELS,
  FRAMEWORK_LABELS,
  listLabels,
  ensureLabels,
} from "./issuekit-labels.js";

/** A fake gh over a repo holding `names` (null: the read fails). @param {string[] | null} names */
function labelRepo(names) {
  /** @type {string[][]} */
  const calls = [];
  /** @param {string[]} args */
  const gh = (args) => {
    calls.push(args);
    if (args[1] === "list")
      return names === null
        ? { status: 1, out: "", err: "boom" }
        : { status: 0, out: JSON.stringify(names.map((name) => ({ name }))), err: "" };
    return { status: 0, out: "", err: "" };
  };
  return { gh, calls };
}

test("the one full list holds the intake's bug, feedback and design once, with every other set", () => {
  const names = FRAMEWORK_LABELS.map((s) => s.name);
  for (const n of ["bug", "feedback", "design"]) assert.ok(names.includes(n), n);
  for (const s of [...PIPELINE_LABELS, ...ISSUEKIT_LABELS]) assert.ok(names.includes(s.name));
  assert.equal(new Set(names).size, names.length, "no duplicate names");
});

test("ensureLabels: creates only the missing listed labels, in that repo; existing ones untouched", () => {
  const repo = labelRepo(["bug", "Design", "area:x"]);
  assert.deepEqual(ensureLabels("o/r", ["bug", "feedback", "design", "area:x"], repo.gh), ["feedback"]); // prettier-ignore
  assert.deepEqual(
    repo.calls.map((c) => c.slice(0, 5).join(" ")),
    ["label list -R o/r --limit", "label create feedback -R o/r"],
  );
});

test("ensureLabels: no listed name, no gh call; an unreadable inventory is said once, nothing created, no throw", () => {
  const quiet = labelRepo([]);
  assert.deepEqual(ensureLabels("o/r", ["feedbck", "area:x"], quiet.gh), []);
  assert.equal(quiet.calls.length, 0);
  const broken = labelRepo(null);
  /** @type {string[]} */
  const warned = [];
  assert.deepEqual(
    ensureLabels("o/r", ["feedback"], broken.gh, (l) => warned.push(l)),
    [],
  );
  assert.equal(warned.length, 1);
  assert.match(warned[0] ?? "", /^cannot read o\/r's labels \(boom\).*No label was created; GitHub decides/); // prettier-ignore
  assert.equal(broken.calls.length, 1, "nothing created after a failed read");
});

test("ensureLabels: a create that fails is said per label and the rest go on; no throw", () => {
  /** @type {string[]} */
  const warned = [];
  /** @param {string[]} args */
  const gh = (args) =>
    args[1] === "list"
      ? { status: 0, out: "[]", err: "" }
      : args[2] === "feedback"
        ? { status: 1, out: "", err: "already exists" }
        : { status: 0, out: "", err: "" };
  assert.deepEqual(ensureLabels("o/r", ["feedback", "design"], gh, (l) => warned.push(l)), ["design"]); // prettier-ignore
  assert.deepEqual(warned, ["could not create the label feedback on o/r (already exists); GitHub decides on it."]); // prettier-ignore
});

test("ensureLabels: a listed name with an unknown one is refused by name, in the one read, before any create", () => {
  const repo = labelRepo([]);
  assert.throws(() => ensureLabels("o/r", ["feedback", "feedbck"], repo.gh), /'feedbck' is not on o\/r/); // prettier-ignore
  assert.deepEqual(repo.calls.map((c) => c[1]), ["list"], "one read, nothing created"); // prettier-ignore
});

/** @param {[string, string, string][]} rows */
const repo = (rows) =>
  new Map(rows.map(([name, color, description]) => [name, { name, color, description }]));

// A project that ran the full pipeline — and still carries `analyzed` from the stage that was
// split into triage + solution.
const FULL_PIPELINE = repo([
  ["triaged", "0E8A16", "Investigated by bug-triage"],
  ["needs-info", "5319E7", "Needs more from reporter"],
  ["solution-ready", "1D76DB", "Senior-dev handoff posted"],
  ["implemented", "0075ca", "Fix implemented, pending QA/commit"],
  ["qa:pass", "0e8a16", "QA gate passed"],
  ["qa:blocked", "D93F0B", "QA gate: blocked, needs fix before commit"],
  ["review:pass", "0E8A16", "Adversarial review passed"],
  ["review:changes", "D93F0B", "Adversarial review found a concrete hole; loop back to /implement"],
  ["committed", "5319E7", "Fix committed, pending push/deploy"],
  ["fixed-pending-deploy", "C2E0C6", "Fixed; auto-closes on deploy"],
  ["sev:critical", "B60205", ""],
  ["sev:high", "D93F0B", ""],
  ["sev:medium", "FBCA04", ""],
  ["sev:low", "C5DEF5", ""],
  ["analyzed", "0E8A16", "Analyst ANALYSIS posted"],
]);

// A project whose pack shipped no review or commit stage: those labels never existed, and it
// grew its own `codex:*-pass` pair instead — an external review used as if it were a verdict.
const NO_REVIEW_STAGE = repo([
  ["triaged", "0E8A16", "Bug-triage agent has investigated this issue"],
  ["needs-info", "FBCA04", "Can't reproduce from the report; waiting on the reporter"],
  ["solution-ready", "0E8A16", "Senior-dev review done; fix is designed and handed off"],
  ["qa:pass", "2DA44E", "QA verified — deploy allowed"],
  ["qa:blocked", "CF222E", "QA failed or regression coverage missing — deploy blocked"],
  ["fixed-pending-deploy", "C2E0C6", ""],
  ["sev:critical", "B60205", "Crash on launch, data loss, auth broken — blocks everyone"],
  ["sev:high", "D93F0B", "Core flow broken with no workaround (sign-in, upload)"],
  ["sev:medium", "FBCA04", "Broken with a workaround, or affects a subset of users"],
  ["sev:low", "C2E0C6", "Cosmetic, minor, or rare edge case"],
  ["codex:solution-pass", "8250DF", "Codex adversarial review passed at the /solution stage"],
  [
    "codex:implementation-pass",
    "8250DF",
    "Codex adversarial review passed at the /implement stage",
  ],
]);

test("a repo missing half the pipeline gets exactly those labels created", () => {
  const { missing, present } = diffLabels(NO_REVIEW_STAGE, PIPELINE_LABELS);
  const names = missing.map((s) => s.name);
  // this project never ran a review, commit or acceptance stage, so those labels do not exist there
  assert.deepEqual(names, [
    "implemented",
    "review:pass",
    "review:changes",
    "committed",
    "uat:pass",
    "uat:fail",
    "uat:blocked",
  ]);
  assert.ok(
    present.includes("qa:pass"),
    "labels it already has are reported present, not recreated",
  );
});

test("an existing label is never rewritten — its wording is the project's", () => {
  const { missing, drift } = diffLabels(NO_REVIEW_STAGE, PIPELINE_LABELS);
  assert.ok(!missing.some((s) => s.name === "qa:pass"), "present label is not queued for creation");
  const qa = drift.filter((d) => d.name === "qa:pass");
  // its qa:pass is a different colour AND a different description — both reported, neither fixed
  assert.equal(qa.length, 2);
  assert.ok(qa.some((d) => d.have === "#2DA44E" && d.want === "#0E8A16"));
  assert.ok(qa.some((d) => d.have.startsWith("QA verified")));
});

test("colour comparison ignores hex case", () => {
  // one repo writes qa:pass lowercase and review:pass uppercase — same colour, no drift either way
  const { drift } = diffLabels(FULL_PIPELINE, PIPELINE_LABELS);
  assert.ok(!drift.some((d) => d.name === "qa:pass" && d.have.startsWith("#0e8a16")));
});

test("an empty description is not drift — GitHub returns '' for a label created without one", () => {
  const { drift } = diffLabels(FULL_PIPELINE, PIPELINE_LABELS);
  assert.ok(!drift.some((d) => d.name === "sev:critical" && d.have === ""));
});

test("retired labels are reported per repo, and never queued for deletion", () => {
  const lex = diffLabels(FULL_PIPELINE, PIPELINE_LABELS);
  assert.deepEqual(
    lex.retired.map((r) => r.name),
    ["analyzed"],
  );
  const mag = diffLabels(NO_REVIEW_STAGE, PIPELINE_LABELS);
  assert.deepEqual(
    mag.retired.map((r) => r.name),
    ["codex:solution-pass", "codex:implementation-pass"],
  );
  assert.ok(
    mag.retired.every((r) => r.why),
    "each retired label says WHY, so the migration is decidable",
  );
});

test("a fresh repo gets the whole vocabulary, once", () => {
  const { missing, present, drift, retired } = diffLabels(new Map(), [
    ...PIPELINE_LABELS,
    ...ISSUEKIT_LABELS,
  ]);
  assert.equal(missing.length, PIPELINE_LABELS.length + ISSUEKIT_LABELS.length);
  assert.deepEqual([present, drift, retired], [[], [], []]);
  assert.deepEqual(diffLabels(new Map(), PIPELINE_LABELS).collisions, []);
  assert.equal(new Set(missing.map((s) => s.name)).size, missing.length, "no duplicate names");
});

test("every canonical label has a colour GitHub will accept and a description", () => {
  for (const spec of FRAMEWORK_LABELS) {
    assert.match(spec.color, /^[0-9A-Fa-f]{6}$/, `${spec.name} colour must be a bare 6-digit hex`);
    assert.ok(spec.description.length > 10, `${spec.name} needs a description worth reading`);
  }
});

test("a label differing only by CASE is blocking, never 'missing'", () => {
  // The worst state: `gh label create qa:pass` fails (GitHub compares case-insensitively) while
  // every gate matching the exact string `qa:pass` sees nothing at all.
  const shouty = repo([["QA:Pass", "0E8A16", "QA gate passed"]]);
  const { missing, collisions } = diffLabels(shouty, PIPELINE_LABELS);
  assert.ok(
    !missing.some((s) => s.name === "qa:pass"),
    "must not be queued for a create that cannot succeed",
  );
  assert.deepEqual(collisions, [{ name: "qa:pass", existing: "QA:Pass" }]);
});

test("printLabelReport says NOT ok when anything blocking is present", () => {
  const base = { created: [], present: [], drift: [], retired: [], collisions: [], failed: [] };
  const log = console.log;
  console.log = () => {};
  try {
    assert.equal(printLabelReport({ ...base }), true, "clean report is ok");
    assert.equal(
      printLabelReport({ ...base, drift: [{ name: "qa:pass", have: "#1", want: "#2" }] }),
      true,
      "colour drift is reported but does not block — the name is what gates match",
    );
    assert.equal(
      printLabelReport({ ...base, retired: [{ name: "analyzed", why: "…" }] }),
      true,
      "a retired label is a migration to decide, not a broken install",
    );
    assert.equal(
      printLabelReport({ ...base, collisions: [{ name: "qa:pass", existing: "QA:Pass" }] }),
      false,
    );
    assert.equal(printLabelReport({ ...base, failed: [{ name: "committed", err: "403" }] }), false);
  } finally {
    console.log = log;
  }
});

test("listLabels: one gh call; a read is a map by name, an unread inventory is null with the reason, never a throw", () => {
  /** @type {string[][]} */
  const calls = [];
  /** @param {{ status: number, out: string, err: string }} answer */
  const ghOf = (answer) => (/** @type {string[]} */ args) => (calls.push(args), answer);
  const ok = listLabels("o/r", ghOf({ status: 0, out: '[{"name":"a","color":"c","description":"d"}]', err: "" })); // prettier-ignore
  assert.deepEqual(calls, [["label", "list", "-R", "o/r", "--limit", "500", "--json", "name,color,description"]]); // prettier-ignore
  assert.deepEqual([...(ok.labels ?? new Map()).keys()], ["a"]);
  assert.equal(ok.err, "");
  const failed = listLabels("o/r", ghOf({ status: 1, out: "", err: "boom" }));
  assert.deepEqual(failed, { labels: null, err: "cannot read o/r's labels (boom) — check `gh auth status`" }); // prettier-ignore
  const many = listLabels("o/r", ghOf({ status: 0, out: JSON.stringify(Array.from({ length: 500 }, (_, i) => ({ name: `l${i}` }))), err: "" })); // prettier-ignore
  assert.equal(many.labels, null);
  assert.match(many.err, /^o\/r has at least 500 labels/);
  const bad = listLabels("o/r", ghOf({ status: 0, out: "{", err: "" }));
  assert.equal(bad.labels, null);
  assert.ok(bad.cause instanceof SyntaxError);
});
