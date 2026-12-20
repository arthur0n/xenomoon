import { test } from "node:test";
import assert from "node:assert/strict";
import { issueTitle } from "./issue-title.js";

test("issueTitle: adds '#N: ' to a text that does not start with it", () => {
  assert.equal(issueTitle(207, "Upload the logo"), "#207: Upload the logo");
  assert.equal(issueTitle(207, "#2070: other"), "#207: #2070: other");
  assert.equal(issueTitle(207, "#12: other issue"), "#207: #12: other issue");
});

test("issueTitle: keeps a text that already starts with its own '#N: ' or '#N '", () => {
  assert.equal(issueTitle(207, "#207: Upload the logo"), "#207: Upload the logo");
  assert.equal(issueTitle(207, "#207 Upload the logo"), "#207 Upload the logo");
});

test("issueTitle: no issue leaves the text unchanged", () => {
  assert.equal(issueTitle(0, "Upload the logo"), "Upload the logo");
  assert.equal(issueTitle(undefined, "Upload the logo"), "Upload the logo");
});
