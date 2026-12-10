// pushAndOpenPr (#147) with an injected exec: never the real git or gh.
import { test } from "node:test";
import assert from "node:assert/strict";
import { pushAndOpenPr } from "./framework-publish.js";

/** @typedef {import("./framework-publish.js").ExecResult} R */
/** @typedef {{ cmd: string, args: string[], opts: import("./framework-publish.js").ExecOpts }} Call */

/** An exec answering per verb (`push`, `list`, `create`), recording every call.
 * @param {{ push?: R, list?: R, create?: R }} answers */
function fakeExec(answers = {}) {
  /** @type {Call[]} */
  const calls = [];
  const ok = { status: 0, out: "", err: "" };
  /** @type {import("./framework-publish.js").Exec} */
  const exec = (cmd, args, opts = {}) => {
    calls.push({ cmd, args, opts });
    const verb = cmd === "git" ? "push" : /** @type {"list" | "create"} */ (args[1]);
    if (verb === "list") return answers.list ?? { ...ok, out: "[]" };
    return answers[verb] ?? ok;
  };
  return { exec, calls };
}

const URL = "https://github.com/owner/fw.git";
const base = { dir: "/w", repo: "owner/fw", branch: "lesson/a", title: "T", body: "B" };
const made = { status: 0, out: "https://github.com/owner/fw/pull/9", err: "" };

test("no open PR: push to the URL, gh pr create with the label, every child gets env", () => {
  const env = { GH_TOKEN: "t", PATH: "/bin" };
  const before = { ...process.env };
  const { exec, calls } = fakeExec({ create: made });
  const r = pushAndOpenPr({ ...base, destination: URL, label: "lesson", env }, { exec });
  assert.deepEqual(r, { ok: true, url: made.out, pushed: `pushed lesson/a to ${URL}`, existing: false }); // prettier-ignore
  assert.deepEqual(calls[1]?.args, ["push", URL, "lesson/a"]);
  const create = ["pr", "create", "-R", "owner/fw", "--base", "main", "--head", "lesson/a"];
  assert.deepEqual(calls[2]?.args, [...create, "--title", "T", "--body", "B", "--label", "lesson"]);
  assert.equal(calls.length, 3);
  for (const c of calls) assert.equal(c.opts.env, env);
  assert.deepEqual({ ...process.env }, before);
});

test("no label: gh pr create gets no --label; a remote name is pushed with -u", () => {
  const { exec, calls } = fakeExec({ create: made });
  pushAndOpenPr({ ...base, destination: "xenomoon", open: null }, { exec });
  assert.deepEqual(calls[0]?.args, ["push", "-u", "xenomoon", "lesson/a"]);
  assert.equal(calls[1]?.args.includes("--label"), false);
  assert.equal("env" in (calls[0]?.opts ?? {}), false);
});

test("an open PR for the head is reported, and no second one is created", () => {
  const list = { status: 0, out: '[{"number":4,"url":"https://x/pull/4"}]', err: "" };
  const { exec, calls } = fakeExec({ list });
  const r = pushAndOpenPr({ ...base, destination: URL }, { exec });
  assert.deepEqual(r, { ok: true, url: "https://x/pull/4", pushed: `pushed lesson/a to ${URL}`, existing: true }); // prettier-ignore
  assert.equal(calls.filter((c) => c.args[1] === "create").length, 0);
});

test("an unreadable open-PR list refuses before anything is pushed", () => {
  const { exec, calls } = fakeExec({ list: { status: 1, out: "", err: "HTTP 401" } });
  const r = pushAndOpenPr({ ...base, destination: URL }, { exec });
  assert.equal(r.ok, false);
  assert.match("refusal" in r ? r.refusal : "", /HTTP 401.*nothing was pushed/);
  assert.equal(calls.filter((c) => c.cmd === "git").length, 0);
});

test("a refused push refuses with the push output and opens no PR", () => {
  const { exec, calls } = fakeExec({ push: { status: 1, out: "", err: "denied" } });
  const r = pushAndOpenPr({ ...base, destination: URL, open: null }, { exec });
  assert.deepEqual(r, {
    ok: false,
    refusal: `git push ${URL} lesson/a was refused; nothing was published:\ndenied`,
  });
  assert.equal(calls.length, 1);
});

test("a failed gh pr create says the push happened; retry is added only when given", () => {
  const create = { status: 1, out: "", err: "no label" };
  const req = { ...base, destination: "o", open: null };
  const without = pushAndOpenPr(req, fakeExec({ create }));
  assert.deepEqual(without, { ok: false, refusal: "pushed lesson/a to o, but gh pr create failed:\nno label" }); // prettier-ignore
  const withRetry = pushAndOpenPr({ ...req, retry: "again" }, fakeExec({ create }));
  assert.match("refusal" in withRetry ? withRetry.refusal : "", /no label\nretry: again$/);
});
