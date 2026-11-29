// The one writer of a record comment. A fake gh records every call; no test reaches gh or the
// network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { upsertComment } from "./issuekit-record.js";
import { markOf } from "../../lib/issue-texts.js";

/** @typedef {import("./issuekit-lib.js").RunResult} RunResult */
/** @typedef {{ args: string[], input?: string }} Call */

const REPO = "octo/app";
const BODY = `${markOf("design")}\n## DESIGN — #7`;

/**
 * A fake gh answering each call with the next scripted result.
 * @param {RunResult[]} answers
 */
function fakeGh(answers) {
  /** @type {Call[]} */
  const calls = [];
  /** @param {string[]} args @param {{ input?: string }} [opts] @returns {RunResult} */
  const gh = (args, opts) => {
    calls.push({ args, input: opts?.input });
    return answers.shift() ?? { status: 1, out: "", err: "unexpected call" };
  };
  return { gh, calls };
}

const ok = (/** @type {unknown} */ v) => ({ status: 0, out: JSON.stringify(v), err: "" });
/** @param {Call[]} calls */
const writes = (calls) => calls.filter((c) => c.args.includes("-X"));

/** The GET answer of a saved comment. @param {number} id @param {number} issue @param {string} body */
const saved = (id, issue, body, repo = REPO) =>
  ok({ id, issue_url: `https://api.github.com/repos/${repo}/issues/${issue}`, body });

test("an id given: one GET checks it, then that comment is replaced, the body on stdin as JSON", () => {
  const { gh, calls } = fakeGh([saved(55, 7, BODY), ok({ id: 55 })]);
  const r = upsertComment({ repo: REPO, issue: 7, kind: "design", body: BODY, id: 55 }, gh);
  assert.deepEqual(r, { id: "55", created: false });
  assert.deepEqual(calls[0]?.args, ["api", "repos/octo/app/issues/comments/55"]);
  assert.deepEqual(calls[1]?.args, [
    "api",
    "-X",
    "PATCH",
    "repos/octo/app/issues/comments/55",
    "--input",
    "-",
  ]);
  assert.deepEqual(JSON.parse(calls[1]?.input ?? ""), { body: BODY });
  assert.equal(calls.length, 2);
});

test("a saved id that is not this issue's comment of this kind is never written; the right one is found or created", () => {
  /** @type {[string, RunResult][]} */
  const cases = [
    ["another issue", saved(55, 8, BODY)],
    ["another repo", saved(55, 7, BODY, "other/app")],
    ["the other kind", saved(55, 7, `${markOf("plan")}\nplan`)],
    ["an unmarked comment", saved(55, 7, "a person's words")],
  ];
  for (const [what, get] of cases) {
    const found = fakeGh([get, ok([[{ id: 20, body: BODY }]]), ok({ id: 20 })]);
    const r = upsertComment({ repo: REPO, issue: 7, kind: "design", body: BODY, id: 55 }, found.gh);
    assert.deepEqual(r, { id: "20", created: false }, what);
    assert.ok(!writes(found.calls).some((c) => c.args.some((a) => a.endsWith("/55"))), what);
    assert.equal(writes(found.calls)[0]?.args[3], "repos/octo/app/issues/comments/20");
    const created = fakeGh([get, ok([]), ok({ id: 3 })]);
    const c = upsertComment(
      { repo: REPO, issue: 7, kind: "design", body: BODY, id: 55 },
      created.gh,
    );
    assert.deepEqual(c, { id: "3", created: true }, what);
    assert.deepEqual(
      writes(created.calls).map((x) => [x.args[2], x.args[3]]),
      [["POST", "repos/octo/app/issues/7/comments"]],
    );
  }
});

test("a saved id whose GET fails other than 404 is refused with what to do; nothing is written", () => {
  const { gh, calls } = fakeGh([{ status: 1, out: "", err: "HTTP 502 bad gateway" }]);
  const r = upsertComment({ repo: REPO, issue: 7, kind: "design", body: BODY, id: 55 }, gh);
  assert.match(/** @type {{ error: string }} */ (r).error, /HTTP 502 bad gateway.*run it again/);
  assert.equal(writes(calls).length, 0);
});

test("an id deleted by a person (404): the oldest marked comment is replaced instead", () => {
  const list = [
    [
      { id: 9, body: "plain comment" },
      { id: 30, body: `${markOf("design")}\nnewer` },
    ],
    [
      { id: 20, body: `${markOf("design")}\nolder` },
      { id: 10, body: `${markOf("plan")}\nplan` },
    ],
  ];
  const { gh, calls } = fakeGh([
    { status: 1, out: "", err: "gh: Not Found (HTTP 404)" },
    ok(list),
    ok({ id: 20 }),
  ]);
  const r = upsertComment({ repo: REPO, issue: "7", kind: "design", body: BODY, id: "99" }, gh);
  assert.deepEqual(r, { id: "20", created: false });
  assert.deepEqual(calls[1]?.args, [
    "api",
    "repos/octo/app/issues/7/comments",
    "--paginate",
    "--slurp",
  ]);
  assert.equal(calls[2]?.args[3], "repos/octo/app/issues/comments/20");
});

test("no id and no marked comment: a new comment is created", () => {
  const { gh, calls } = fakeGh([ok([[{ id: 3, body: `${markOf("plan")}\nx` }]]), ok({ id: 77 })]);
  const r = upsertComment({ repo: REPO, issue: 7, kind: "design", body: BODY }, gh);
  assert.deepEqual(r, { id: "77", created: true });
  assert.deepEqual(calls[1]?.args, [
    "api",
    "-X",
    "POST",
    "repos/octo/app/issues/7/comments",
    "--input",
    "-",
  ]);
  assert.deepEqual(JSON.parse(calls[1]?.input ?? ""), { body: BODY });
});

test("refusals: bad input is refused with what to do, and gh is never called", () => {
  const cases = [
    [{ repo: REPO, issue: 7, kind: "design", body: "no mark\n" }, /does not start with the mark/],
    [{ repo: REPO, issue: 7, kind: "design", body: `x${BODY}` }, /does not start with the mark/],
    [{ repo: REPO, issue: 7, kind: "bogus", body: BODY }, /not a record kind/],
    [{ repo: "app", issue: 7, kind: "design", body: BODY }, /not owner\/name: pass/],
    [{ repo: REPO, issue: 0, kind: "design", body: BODY }, /not a positive integer: pass/],
    [{ repo: REPO, issue: "7a", kind: "design", body: BODY }, /not a positive integer/],
  ];
  for (const [input, re] of cases) {
    const { gh, calls } = fakeGh([]);
    const r = upsertComment(/** @type {any} */ (input), gh);
    assert.match(/** @type {{ error: string }} */ (r).error, /** @type {RegExp} */ (re));
    assert.equal(calls.length, 0);
  }
});

test("a gh failure is refused with gh's stderr on one line, and nothing is written after it", () => {
  const { gh, calls } = fakeGh([
    { status: 1, out: "", err: "HTTP 403\nrate limited\n  try later" },
  ]);
  const r = upsertComment({ repo: REPO, issue: 7, kind: "design", body: BODY }, gh);
  const { error } = /** @type {{ error: string }} */ (r);
  assert.match(error, /HTTP 403 rate limited try later/);
  assert.match(error, /gh auth status/);
  assert.equal(calls.length, 1);
  assert.equal(writes(calls).length, 0);
});

test("a PATCH failing other than 404 is refused and no list or POST follows", () => {
  const { gh, calls } = fakeGh([saved(5, 7, BODY), { status: 1, out: "", err: "HTTP 500 boom" }]);
  const r = upsertComment({ repo: REPO, issue: 7, kind: "design", body: BODY, id: 5 }, gh);
  assert.match(/** @type {{ error: string }} */ (r).error, /HTTP 500 boom/);
  assert.equal(calls.length, 2);
});

/** @param {string} kind @param {string} rest */
const marked = (kind, rest) => `${markOf(/** @type {any} */ (kind))}\n${rest}`;
/** @param {unknown} r */
const errOf = (r) => /** @type {{ error: string }} */ (r).error;

test("pages are flattened: the oldest marked comment on a later page wins over a newer one on the first", () => {
  const pages = [
    [{ id: 40, body: marked("design", "n") }],
    [],
    [{ id: 12, body: marked("design", "o") }],
  ];
  const { gh, calls } = fakeGh([ok(pages), ok({ id: 12 })]);
  const r = upsertComment({ repo: REPO, issue: 7, kind: "design", body: BODY }, gh);
  assert.deepEqual(r, { id: "12", created: false });
  assert.equal(calls[1]?.args[3], "repos/octo/app/issues/comments/12");
});

test("two marked comments of one kind: the oldest is replaced, the copy is left alone, one write", () => {
  const list = [
    [
      { id: 31, body: marked("design", "copy") },
      { id: 8, body: marked("design", "o") },
    ],
  ];
  const { gh, calls } = fakeGh([ok(list), ok({ id: 8 })]);
  const r = upsertComment({ repo: REPO, issue: 7, kind: "design", body: BODY }, gh);
  assert.deepEqual(r, { id: "8", created: false });
  assert.equal(writes(calls).length, 1);
  assert.ok(!calls.some((c) => c.args.some((a) => a.endsWith("/31"))));
});

test("a marked comment of another kind is never replaced: the design is created beside the plan", () => {
  const { gh, calls } = fakeGh([ok([[{ id: 2, body: marked("plan", "p") }]]), ok({ id: 3 })]);
  const r = upsertComment({ repo: REPO, issue: 7, kind: "design", body: BODY }, gh);
  assert.deepEqual(r, { id: "3", created: true });
  assert.deepEqual(
    writes(calls).map((c) => c.args[2]),
    ["POST"],
  );
});

test("a comment that only quotes the mark lower in its body is not taken", () => {
  const quoted = `see this:\n${markOf("design")}\nmore`;
  const { gh, calls } = fakeGh([ok([[{ id: 2, body: quoted }]]), ok({ id: 3 })]);
  const r = upsertComment({ repo: REPO, issue: 7, kind: "design", body: BODY }, gh);
  assert.deepEqual(r, { id: "3", created: true });
  assert.equal(writes(calls).length, 1);
});

test("the id is a string even when gh returns a number; created is true only on POST", () => {
  const post = fakeGh([ok([]), ok({ id: 9007199254740 })]);
  assert.deepEqual(upsertComment({ repo: REPO, issue: 7, kind: "design", body: BODY }, post.gh), {
    id: "9007199254740",
    created: true,
  });
  const patched = fakeGh([saved(5, 7, BODY), ok({ id: 5 })]);
  const r = upsertComment(
    { repo: REPO, issue: 7, kind: "design", body: BODY, id: "5" },
    patched.gh,
  );
  assert.deepEqual(r, { id: "5", created: false });
  assert.equal(typeof (/** @type {{ id: string }} */ (r).id), "string");
});

test("the body reaches gh on stdin as JSON and never in argv", () => {
  const nasty = marked("design", 'say "hi" `x` $(rm -rf /) ${y}\nline2\té ✓ 日本');
  const { gh, calls } = fakeGh([ok([]), ok({ id: 1 })]);
  upsertComment({ repo: REPO, issue: 7, kind: "design", body: nasty }, gh);
  const post = calls[1];
  assert.deepEqual(JSON.parse(post?.input ?? ""), { body: nasty });
  for (const c of calls) for (const a of c.args) assert.ok(!a.includes("hi") && !a.includes("$("));
});

test("malformed gh output is refused and no write follows", () => {
  for (const out of ["not json", '{"id":1}', '"str"']) {
    const { gh, calls } = fakeGh([{ status: 0, out, err: "" }]);
    const r = upsertComment({ repo: REPO, issue: 7, kind: "design", body: BODY }, gh);
    assert.match(errOf(r), /no comment list/);
    assert.equal(writes(calls).length, 0);
  }
  const post = fakeGh([ok([]), ok({ nope: 1 })]);
  const r = upsertComment({ repo: REPO, issue: 7, kind: "design", body: BODY }, post.gh);
  assert.match(errOf(r), /returned no id/);
});

test("a marked comment with no id is skipped (not an error): a new comment is created", () => {
  const { gh, calls } = fakeGh([ok([[{ body: marked("design", "x") }]]), ok({ id: 4 })]);
  const r = upsertComment({ repo: REPO, issue: 7, kind: "design", body: BODY }, gh);
  assert.deepEqual(r, { id: "4", created: true });
  assert.equal(writes(calls).length, 1);
});

test("inputs: digit-string issue works; bad issue and repo are refused; a non-numeric id is ignored", () => {
  const good = fakeGh([ok([]), ok({ id: 1 })]);
  assert.deepEqual(
    upsertComment({ repo: REPO, issue: "114", kind: "design", body: BODY }, good.gh),
    {
      id: "1",
      created: true,
    },
  );
  assert.equal(good.calls[0]?.args[1], "repos/octo/app/issues/114/comments");
  const bad = [
    { issue: 0 },
    { issue: -3 },
    { issue: 1.5 },
    { issue: "12abc" },
    { issue: "" },
    { issue: 7, repo: "a/b/c" },
    { issue: 7, repo: "a b/c" },
  ];
  for (const b of bad) {
    const { gh, calls } = fakeGh([]);
    const r = upsertComment(
      /** @type {any} */ ({ repo: REPO, kind: "design", body: BODY, ...b }),
      gh,
    );
    assert.ok("error" in r);
    assert.equal(calls.length, 0);
  }
  const abc = fakeGh([ok([]), ok({ id: 2 })]);
  upsertComment({ repo: REPO, issue: 7, kind: "design", body: BODY, id: "abc" }, abc.gh);
  assert.ok(!abc.calls.some((c) => c.args.some((a) => a.includes("comments/abc"))));
  assert.equal(abc.calls[0]?.args[2], "--paginate");
});
