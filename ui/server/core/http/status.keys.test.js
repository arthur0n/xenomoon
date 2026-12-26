// #265 slice 4: a card or a board task that names a repo key (`x#3`) carries it as text into the
// status (cardIssue, issueField); a bare number as before.
import { test } from "node:test";
import assert from "node:assert/strict";
const { cardIssue, issueField, pendingText } = await import("./status.js");

test("a form card naming x#3: its issue is the key text, and its line reads x#3: <title>", () => {
  const msg = /** @type {import("../connection.js").PendingEntry["msg"]} */ ({ type: "form", id: 1, input: { title: "Pick one", issue: "x#3" } }); // prettier-ignore
  assert.equal(cardIssue(msg), "x#3");
  assert.equal(pendingText(msg), "x#3: Pick one");
  const bare = /** @type {import("../connection.js").PendingEntry["msg"]} */ ({ type: "form", id: 1, input: { title: "Pick one", issue: 3 } }); // prettier-ignore
  assert.equal(pendingText(bare), "#3: Pick one");
});

test("issueField keeps a key as text and a number as a number", () => {
  assert.deepEqual(issueField({ issue: "x#3" }), { issue: "x#3" });
  assert.deepEqual(issueField({ issue: 3 }), { issue: 3 });
  assert.deepEqual(issueField({ issue: "nope" }), {});
});
