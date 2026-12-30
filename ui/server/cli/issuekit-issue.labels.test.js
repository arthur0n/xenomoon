// issuekit new / patch (#332): filing creates a missing label of the framework's list. A fake gh
// answers every call (issuekit-issue.fake.js); no test reaches gh or the network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cmdNew, cmdPatch } from "./issuekit-issue.js";
import { fakeGh, run, NEW, fields } from "./issuekit-issue.fake.js";

/** The gh calls of `fake` as their first words. @param {ReturnType<typeof fakeGh>} fake */
const verbs = (fake) => fake.calls.map((c) => c.args.slice(0, c.args[1] === "create" && c.args[0] === "label" ? 3 : 2).join(" ")); // prettier-ignore

test("new: a missing intake label is created once, before the issue, in the repo it is filed in", () => {
  const fake = fakeGh([], { labels: ["bug"], strict: true });
  const r = run((d) => {
    cmdNew([], { ...NEW, label: "bug,feedback" }, d);
  }, fake);
  assert.equal(r.error, null);
  assert.deepEqual(r.warned, [], "nothing to say when the label is made");
  assert.deepEqual(verbs(fake), ["search issues", "label list", "label create feedback", "issue create"]); // prettier-ignore
  const create = fake.calls.find((c) => c.args[1] === "create" && c.args[0] === "label");
  assert.deepEqual(create?.args.slice(3, 5), ["-R", "octo/app"]);
});

test("new and patch: an existing label is left alone (one read, no create)", () => {
  const fake = fakeGh([], { strict: true });
  run((d) => {
    cmdNew([], { ...NEW, label: "feedback" }, d);
    cmdPatch("7", { "add-label": "design", repo: "octo/app" }, d);
  }, fake);
  assert.deepEqual(verbs(fake), ["search issues", "label list", "issue create", "label list", "issue edit"]); // prettier-ignore
});

test("patch --add-label design on a repo without it: created, then added", () => {
  const fake = fakeGh([], { labels: [], strict: true });
  const r = run((d) => {
    cmdPatch("7", { "add-label": "design", repo: "octo/app" }, d);
  }, fake);
  assert.deepEqual(r.lines, ["patched ✓ #7"]);
  assert.deepEqual(verbs(fake), ["label list", "label create design", "issue edit"]);
});

test("new: an unknown label is not created; GitHub's refusal names it and no issue is made", () => {
  const fake = fakeGh([], { labels: [], strict: true });
  const r = run((d) => {
    cmdNew([], { ...NEW, label: "feedbck" }, d);
  }, fake);
  assert.match(r.error ?? "", /'feedbck' not found/);
  assert.deepEqual(verbs(fake), ["search issues", "issue create"]);
  assert.equal(r.lines.length, 0, "nothing printed as created");
});

test("new and patch: a listed label with an unknown one is refused by name before any label or issue is made", () => {
  const fake = fakeGh([], { labels: [], strict: true });
  const made = run((d) => {
    cmdNew([], { ...NEW, label: "feedback,feedbck" }, d);
  }, fake);
  assert.match(made.error ?? "", /^new: the label 'feedbck' is not on octo\/app.*Nothing was created\.$/); // prettier-ignore
  const edit = run((d) => {
    cmdPatch("7", { "add-label": "design,desgin", repo: "octo/app" }, d);
  }, fake);
  assert.match(edit.error ?? "", /^patch: the label 'desgin' is not on octo\/app.*Nothing was changed\.$/); // prettier-ignore
  assert.deepEqual(verbs(fake), ["search issues", "label list", "label list"]);
});

/** `new --label feedback` then `patch 7 --add-label design` on `fake`; both results.
 * @param {ReturnType<typeof fakeGh>} fake */
function fileAndPatch(fake) {
  const made = run((d) => { cmdNew([], { ...NEW, label: "feedback" }, d); }, fake); // prettier-ignore
  const edit = run((d) => { cmdPatch("7", { "add-label": "design", repo: "octo/app" }, d); }, fake); // prettier-ignore
  return { made, edit };
}

test("new and patch: labels that cannot be read: the reason is printed once and the issue is filed and patched", () => {
  const fake = fakeGh([], { readFails: true, strict: true });
  const { made, edit } = fileAndPatch(fake);
  assert.equal(made.error, null);
  assert.deepEqual(made.lines, ["created: https://github.com/octo/app/issues/9"]);
  assert.equal(made.warned.length, 1);
  assert.match(made.warned[0] ?? "", /^new: cannot read octo\/app's labels \(HTTP 403\).*No label was created; GitHub decides/); // prettier-ignore
  assert.equal(edit.error, null);
  assert.deepEqual(edit.lines, ["patched ✓ #7"]);
  assert.equal(edit.warned.length, 1);
  assert.match(edit.warned[0] ?? "", /^patch: cannot read octo\/app's labels/);
  assert.deepEqual(verbs(fake), ["search issues", "label list", "issue create", "label list", "issue edit"]); // prettier-ignore
});

test("new and patch: a repo with 500 labels or more: the reason is printed once and the issue is filed and patched", () => {
  const labels = ["bug", "feedback", "design", ...Array.from({ length: 497 }, (_, i) => `l${i}`)];
  const fake = fakeGh([], { labels, strict: true });
  const { made, edit } = fileAndPatch(fake);
  for (const [r, verb] of /** @type {const} */ ([
    [made, "new"],
    [edit, "patch"],
  ])) {
    // prettier-ignore
    assert.equal(r.error, null, verb);
    assert.equal(r.warned.length, 1, verb);
    assert.match(r.warned[0] ?? "", new RegExp(`^${verb}: octo/app has at least 500 labels.*pagination\\. No label was created`)); // prettier-ignore
  }
  assert.deepEqual(verbs(fake), ["search issues", "label list", "issue create", "label list", "issue edit"]); // prettier-ignore
});

// Two filings at once: both read the label as missing, one creates it, the other's create answers
// "already exists". A real parallel run is not deterministic; the fake gives the second run's view.
test("new and patch: a create that answers 'already exists' (two filings at once) is printed once; the issue is filed and patched", () => {
  const fake = fakeGh([], { labels: [], strict: true, raced: true });
  const { made, edit } = fileAndPatch(fake);
  for (const [r, verb, name] of /** @type {const} */ ([
    [made, "new", "feedback"],
    [edit, "patch", "design"],
  ])) {
    // prettier-ignore
    assert.equal(r.error, null, verb);
    assert.equal(r.warned.length, 1, verb);
    assert.match(r.warned[0] ?? "", new RegExp(`^${verb}: could not create the label ${name} on octo/app \\(.*already exists.*\\); GitHub decides on it\\.$`)); // prettier-ignore
  }
  assert.deepEqual(made.lines, ["created: https://github.com/octo/app/issues/9"]);
  assert.deepEqual(edit.lines, ["patched ✓ #7"]);
  assert.deepEqual(verbs(fake), ["search issues", "label list", "label create feedback", "issue create", "label list", "label create design", "issue edit"]); // prettier-ignore
});

test("new: an issue the project session refuses creates no label", () => {
  const fake = fakeGh([], { labels: [] });
  const r = run((d) => { cmdNew([], { ...NEW, label: "feedback" }, d); }, fake, JSON.stringify(fields), { XENOMOON_PROJECT_SESSION: "1" }); // prettier-ignore
  assert.match(r.error ?? "", /Nothing was created/);
  assert.equal(fake.calls.length, 0);
});
