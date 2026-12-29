// #319: the owner's typed requests that say bug or outage are kept per chat and survive a resume,
// and routeCheck takes the bug route only for his own words that name this issue.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { testTempDir } from "../../lib/test-temp-dir.js";
import { projectOwnerRequestsFile, protectedStateFile } from "../../lib/project-paths.js";
import {
  KEEP_REQUESTS,
  noteOwnerText,
  readOwnerRequests,
  routeCheck,
  saveRequestsOnId,
  saysBug,
} from "./owner-requests.js";

const AT = "2026-12-29T10:00:00.000Z";

test("saysBug: bug, bugs, outage, outages as words, any case; not inside another word", () => {
  for (const t of ["a bug in login", "BUGS everywhere", "it's an Outage", "two outages"])
    assert.ok(saysBug(t), t);
  for (const t of ["debugger runs", "a new feature", "bugfix branch", ""])
    assert.ok(!saysBug(t), t);
});

test("noteOwnerText keeps only a text with the word; saved under the id; a resume reads it back", () => {
  const dir = testTempDir("xeno-owner-requests-");
  /** @type {import("./owner-requests.js").RequestsHolder} */
  const ls = { id: null };
  noteOwnerText(ls, "please add a dark mode", AT, dir);
  assert.equal(ls.ownerRequests, undefined, "no word: nothing kept");
  noteOwnerText(ls, "the login is down, an outage", AT, dir);
  assert.deepEqual(ls.ownerRequests, [{ at: AT, text: "the login is down, an outage" }]);
  assert.deepEqual(readOwnerRequests("s1", dir), [], "no id yet: nothing saved");
  ls.id = "s1";
  saveRequestsOnId(ls, dir);
  assert.deepEqual(readOwnerRequests("s1", dir), ls.ownerRequests, "the resume reads it back");
  assert.deepEqual(readOwnerRequests("s2", dir), [], "another chat has none");
});

test("noteOwnerText keeps the newest KEEP_REQUESTS per chat", () => {
  const dir = testTempDir("xeno-owner-requests-");
  const ls = { id: "s1" };
  for (let i = 0; i < KEEP_REQUESTS + 3; i++) noteOwnerText(ls, `bug ${i}`, AT, dir);
  const saved = readOwnerRequests("s1", dir);
  assert.equal(saved.length, KEEP_REQUESTS);
  assert.equal(saved[0]?.text, "bug 3");
  const raw = /** @type {unknown} */ (
    JSON.parse(readFileSync(projectOwnerRequestsFile(dir), "utf8"))
  );
  const file = /** @type {{ sessions: Record<string, unknown[]> }} */ (raw);
  assert.equal(file.sessions.s1?.length, KEEP_REQUESTS);
});

test("the owner-requests file is a protected state file: no agent edits it", () => {
  const dir = testTempDir("xeno-owner-requests-");
  assert.equal(protectedStateFile(projectOwnerRequestsFile(dir), dir), "owner-requests.json");
});

const requests = [
  { at: AT, text: "Two bugs: #84 login fails and #85 the list is empty" },
  { at: AT, text: "And add a CSV export" },
];

test("routeCheck: the owner's own words with the word and this issue pass", () => {
  const request = "Two bugs: #84 login fails";
  assert.deepEqual(routeCheck({ request, issue: 84, requests }), { ok: true });
  assert.deepEqual(routeCheck({ request: "two  BUGS: #84", issue: "84", requests }), { ok: true });
});

test("routeCheck refuses: no request, no word, words he did not type, another issue", () => {
  const no = (/** @type {unknown} */ request, /** @type {number} */ issue = 84) => {
    const r = routeCheck({ request, issue, requests });
    return r.ok ? "" : r.why;
  };
  assert.match(no(undefined), /no request/);
  assert.match(no("And add a CSV export"), /does not say bug or outage/);
  assert.match(no("a bug in #84 the owner never typed"), /not words the owner typed/);
  assert.match(no("#85 the list is empty", 85), /does not say bug/);
  assert.match(no("Two bugs: #84 login fails", 86), /the owner's request names #84, #85, not #86/);
});

test("routeCheck reads the whole typed text, not the fragment: a bare 'bug' of a text about #84 is #84's only", () => {
  const typed = [{ at: AT, text: "fix the bug in #84" }];
  const r85 = routeCheck({ request: "bug", issue: 85, requests: typed });
  assert.deepEqual(r85, { ok: false, why: "the owner's request names #84, not #85" });
  assert.deepEqual(routeCheck({ request: "bug", issue: 84, requests: typed }), { ok: true });
  const both = [...typed, { at: AT, text: "there is a bug in checkout" }];
  assert.deepEqual(routeCheck({ request: "bug", issue: 85, requests: both }), { ok: true }, "a text naming no issue holds it too"); // prettier-ignore
});

test("routeCheck reads a link and a repo-qualified reference with their repo; another repo's issue of that number is not this one", () => {
  const home = ["x", "acme/x"];
  /** @param {string} text @param {string | number} issue */
  const check = (text, issue) =>
    routeCheck({ request: "bug", issue, requests: [{ at: AT, text }], home });
  const link = "a bug, see https://github.com/acme/x/issues/84";
  assert.deepEqual(check(link, 84), { ok: true });
  assert.deepEqual(check(link, 85), { ok: false, why: "the owner's request names acme/x#84, not #85" }); // prettier-ignore
  assert.deepEqual(check("bug in https://github.com/acme/x/pull/84", 85).ok, false, "a pull link names its number"); // prettier-ignore
  assert.deepEqual(check("bug in x#84", "x#84"), { ok: true });
  assert.deepEqual(check("bug in acme/x#84", 84), { ok: true });
  assert.deepEqual(check("bug in x#84", 85), { ok: false, why: "the owner's request names x#84, not #85" }); // prettier-ignore
  assert.deepEqual(check("a bug, see https://github.com/acme/y/issues/84", 84), { ok: false, why: "the owner's request names acme/y#84, not #84" }); // prettier-ignore
  assert.deepEqual(check("bug in y#84", "x#84"), { ok: false, why: "the owner's request names y#84, not x#84" }); // prettier-ignore
  const unknown = routeCheck({ request: "bug", issue: 84, requests: [{ at: AT, text: "bug in x#84" }] }); // prettier-ignore
  assert.equal(unknown.ok, false, "a repo it cannot tell is the target's never matches");
});
