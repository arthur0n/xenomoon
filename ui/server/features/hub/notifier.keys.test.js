// #265 slice 4: a status that waits on a repo key (`x#3`) is notified as "x#3"; a number as "#3".
import { test } from "node:test";
import assert from "node:assert/strict";
import { issueTitle, notificationText } from "./notifier.js";

test("the notifier names a repo key as x#3 and a number as #3", () => {
  assert.equal(issueTitle("alpha-app", "x#3"), "alpha-app: x#3 waits for you");
  assert.equal(notificationText({ name: "alpha-app", lastLine: "q", waitingIssue: "x#3" }).title, "alpha-app: x#3 waits for you"); // prettier-ignore
  assert.equal(notificationText({ name: "alpha-app", lastLine: "q", waitingIssue: 3 }).title, "alpha-app: #3 waits for you"); // prettier-ignore
});
