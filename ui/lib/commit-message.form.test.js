// commit-message.js readCommit in each issue form (#140): `(#N)` by default, `(issue N)` in "words".
import { test } from "node:test";
import assert from "node:assert/strict";
import { readCommit } from "./commit-message.js";
import { renderIssueRef } from "./github-context.js";

const BASE = { commits: 1, dirs: [], dir: "", dirWhy: null };
const WORDS = { form: /** @type {const} */ ("words") };

test("words form reads (issue N) from the subject only, quote-aware", () => {
  assert.deepEqual(readCommit(`git commit -m "fix: a; b (issue 56)"`, WORDS), {
    ...BASE,
    state: "issue",
    issue: 56,
  });
  const body = `git commit -m "fix: x" -m "body (issue 9)"`;
  assert.deepEqual(readCommit(body, WORDS), { ...BASE, state: "none" });
  assert.equal(readCommit(`echo "(issue 3)" && git commit -m x`, WORDS).state, "none");
});

test("words form refuses a subject citing only (#N): unreadable, naming the (issue N) form", () => {
  const r = readCommit(`git commit -m "fix: x (#56)"`, WORDS);
  assert.equal(r.state, "unreadable");
  assert.match(r.state === "unreadable" ? r.why : "", /names issues as \(issue N\)/);
});

test("words form keeps the existing refusals (expansion, # subject)", () => {
  assert.equal(readCommit(`git commit -m "$X (issue 5)"`, WORDS).state, "unreadable");
  assert.equal(readCommit(`git commit -m "# x (issue 5)"`, WORDS).state, "unreadable");
});

test("hash form (the default) is unchanged: (issue N) alone is no issue", () => {
  const cmd = `git commit -m "fix: x (issue 56)"`;
  assert.deepEqual(readCommit(cmd), { ...BASE, state: "none" });
  assert.deepEqual(readCommit(cmd, { form: "hash" }), readCommit(cmd));
  assert.deepEqual(readCommit(`git commit -m "x (#4)"`), { ...BASE, state: "issue", issue: 4 });
});

/** What a reading says, short: `issue 56`, `none`, or `unreadable`. @param {string} cmd
 * @param {"hash" | "words"} form */
function say(cmd, form) {
  const r = readCommit(cmd, { form });
  return r.state === "issue" ? `issue ${r.issue}` : r.state;
}
const sub = (/** @type {string} */ s) => `git commit -m "${s}"`;

// [label, command, reading in hash form, reading in words form]. Rows marked "current behaviour"
// are not fixed by the rule: they pin what the reader does today, so a change is seen (#140).
/** @type {[string, string, string, string][]} */
const CROSS = [
  ["(#56) alone", sub("fix: x (#56)"), "issue 56", "unreadable"],
  ["(issue 56) alone", sub("fix: x (issue 56)"), "none", "issue 56"],
  ["body only (issue 56)", `git commit -m "fix: x" -m "see (issue 56)"`, "none", "none"],
  // words form reads the WHOLE message for a reference GitHub links in the code repo (#140 H3).
  ["body only (#56)", `git commit -m "fix: x" -m "see (#56)"`, "none", "unreadable"],
  ["other command quotes (issue 56)", `echo "(issue 56)" && git commit -m x`, "none", "none"],
  // both forms in the subject: hash form reads its (#N) and ignores (issue N); words form refuses
  // any (#N), because GitHub would link it to the code repo's issue N (#140 F6).
  ["(#56) (issue 57)", sub("fix: x (#56) (issue 57)"), "issue 56", "unreadable"],
  ["(issue 56) (#57)", sub("fix: x (issue 56) (#57)"), "issue 57", "unreadable"],
  // current behaviour: near misses are no reference in either form, and in words form they get no hint.
  ["(Issue 56)", sub("fix: x (Issue 56)"), "none", "none"],
  ["(issue56)", sub("fix: x (issue56)"), "none", "none"],
  ["(issue #56)", sub("fix: x (issue #56)"), "none", "unreadable"],
  ["issue 56 unbracketed", sub("fix: x issue 56"), "none", "none"],
  ["(issue 56 and 57)", sub("fix: x (issue 56 and 57)"), "none", "none"],
];

test("the two forms never cross: each reads only its own reference, in the subject only", () => {
  for (const [label, cmd, hash, words] of CROSS) {
    assert.equal(say(cmd, "hash"), hash, `hash form: ${label}`);
    assert.equal(say(cmd, "words"), words, `words form: ${label}`);
  }
});

test("round trip: a subject ending with renderIssueRef(n, form) reads issue n in that form only", () => {
  for (const n of [1, 7, 56, 140, 12345]) {
    for (const form of /** @type {const} */ (["hash", "words"])) {
      const other = form === "hash" ? "words" : "hash";
      const cmd = sub(`fix: x ${renderIssueRef(n, form)}`);
      assert.equal(say(cmd, form), `issue ${n}`, `${form} ${n}`);
      assert.notEqual(say(cmd, other), `issue ${n}`, `${other} must not read ${form} ${n}`);
    }
  }
});

const REPO = { form: /** @type {const} */ ("words"), issuesRepo: "acme-co/acme-issues" };
/** The reading in words form with the issues repo: `issue N`, `none`, or the refusal's reason.
 * @param {string} cmd */
function read(cmd) {
  const r = readCommit(cmd, REPO);
  return r.state === "issue" ? `issue ${r.issue}` : r.state === "unreadable" ? r.why : r.state;
}

test("H3: words form refuses any GitHub reference outside the issues repo, in any -m", () => {
  const ok = `git commit -m 'fix: x (issue 5)'`;
  assert.equal(read(ok), "issue 5", "twin: no code-repo reference");
  for (const [label, cmd, shown, n] of [
    ["bare #N in the subject", `git commit -m 'fix: x #9 (issue 5)'`, "#9", "9"],
    ["closing keyword in a body -m", `git commit -m 'fix: x (issue 5)' -m 'Closes #9'`, "Closes #9", "9"], // prettier-ignore
    ["fixes: with a colon", `git commit -m 'fix: x (issue 5)' -m 'fixes: #9'`, "fixes: #9", "9"],
    ["GH-N", `git commit -m 'fix: x (issue 5)' -m 'see gh-9'`, "gh-9", "9"],
    ["another repo", `git commit -m 'fix: x (issue 5)' -m 'Resolves acme-co/acme-api#9'`, "Resolves acme-co/acme-api#9", "9"], // prettier-ignore
    ["--message= value", `git commit -m 'fix: x (issue 5)' --message='#9'`, "#9", "9"],
  ]) {
    const why = read(String(cmd));
    assert.ok(why.includes(`"${shown}"`), `${label}: ${why}`);
    assert.ok(why.endsWith(`write (issue ${n})`), `${label}: ${why}`);
  }
  const own = `git commit -m 'fix: x (issue 5)' -m 'Closes acme-co/acme-issues#5'`;
  assert.equal(read(own), "issue 5", "the issues repo, qualified, any case");
  assert.equal(read(own.replace("acme-co/acme-issues", "ACME-CO/Acme-Issues")), "issue 5");
  const noRepo = readCommit(own, { form: "words" });
  assert.equal(noRepo.state, "unreadable", "issues repo unknown: a qualified reference is refused");
});

// [body -m text, refused?, what it reads as]: a reference counts only at GitHub's autolink boundaries.
/** @type {[string, boolean, string][]} */
const BOUNDARY = [
  ["colour #1234ff", false, "hex colour: digits run on into letters"],
  ["see https://example.invalid/page#3", false, "URL fragment: # after a letter"],
  ["written in C#7", false, "# after a letter"],
  ["since v1.2#3", false, "# after a digit"],
  ["# 5 things", false, "markdown heading: space after #"],
  ["step#2", false, "# inside a word"],
  ["after 0123456789abcdef0123456789abcdef01234567", false, "a 40-hex SHA"],
  ["Closes acme-co/acme-issues#5", false, "the issues repo, qualified"],
  ["#9", true, "bare #N at the start"],
  ["(#9)", true, "#N in parens"],
  ["Closes #9", true, "closing keyword"],
  ["see #9.", true, "#N before a full stop"],
  ["[#9]", true, "#N in brackets"],
  ["GH-9", true, "GH-N"],
  ["colour #123456", true, "all-digit hex colour: same text as an issue reference"],
  ["step #2", true, "space before #: GitHub links it"],
  ["acme-co/acme-api#5", true, "another repo, qualified"],
];

test("H3: a reference counts only at GitHub's autolink boundaries", () => {
  for (const [text, refused, what] of BOUNDARY) {
    const got = read(`git commit -m 'fix: colour (issue 5)' -m '${text}'`);
    assert.equal(got !== "issue 5", refused, `${what}: ${text} -> ${got}`);
  }
});

test("H3: a message the reader cannot see is unreadable in words form, never read as clean", () => {
  for (const c of [
    "git commit -F msg.txt",
    "git commit --file=msg.txt",
    "git commit -C HEAD",
    "git commit --amend --no-edit",
    "git commit --amend",
  ])
    // prettier-ignore
    assert.equal(readCommit(c, REPO).state, "unreadable", c);
});

test("H3: hash form is untouched by the issues repo option", () => {
  const cmd = `git commit -m 'fix: x (#4)' -m 'Closes #9 gh-3'`;
  assert.deepEqual(readCommit(cmd, { form: "hash", issuesRepo: "acme-co/acme-issues" }), readCommit(cmd)); // prettier-ignore
  assert.deepEqual(readCommit(cmd), { ...BASE, state: "issue", issue: 4 });
});
