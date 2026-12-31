// Above 50 parts to run the owner is asked first (#345): counted before the first Claude run, reused
// parts left out; the terminal command stops and names `--owner-yes <commit>`, which holds for that
// commit only. Throwaway git repos and a fake Claude only; the limit is lowered through the deps.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, rmSync } from "node:fs";
import { gitIn, recordPath } from "./security-review.js";
import { securityReview } from "./security-review.cli.js";
import { ASK_ABOVE, mustAsk, readAsk } from "./security-review.ask.js";
import { BRANCH, bigChange, commit, deps, repo, sh, stopOf, stream, write } from "./security-review.fixture.js"; // prettier-ignore

const OK = { code: 0, stdout: stream([]) };

/** @param {import("node:test").TestContext} t */
function repoFor(t) {
  const r = repo();
  t.after(() => {
    rmSync(r.root, { recursive: true, force: true });
  });
  return r;
}

test("50 parts to run go without asking, 51 ask; the owner's yes of exactly that commit lets them run", () => {
  const c = "a".repeat(40);
  assert.equal(ASK_ABOVE, 50);
  assert.equal(mustAsk(50, c, undefined), false);
  assert.equal(mustAsk(51, c, undefined), true);
  assert.equal(mustAsk(51, c, c), false);
  assert.equal(mustAsk(51, c, "b".repeat(40)), true);
});

test("above the limit the command stops before Claude, saves nothing, names --owner-yes <commit>; the push is still refused; a yes for another or a short commit is refused; the full yes runs", async (t) => {
  const { dir } = repoFor(t);
  const sha = bigChange(dir);
  const { d, calls } = deps(dir, OK);
  const low = { ...d, askAbove: 1 };
  const out = await securityReview(low, BRANCH);
  assert.equal(out.code, 1);
  const text = out.lines.join("\n");
  assert.match(text, new RegExp(`has \\d+ parts to run, more than 1: the owner is asked first\\. Claude was not started, nothing was saved`)); // prettier-ignore
  assert.ok(text.includes(`\`issuekit security-review ${BRANCH} --owner-yes ${sha}\``), text);
  const ask = readAsk(text);
  assert.ok(ask && ask.parts >= 2);
  assert.equal(ask.commit, sha);
  assert.equal(calls.length, 0);
  assert.equal(existsSync(recordPath(gitIn(dir), sha)), false);
  assert.match(stopOf(dir), /is not reviewed\. Run `issuekit security-review fix\/1-alpha`/);
  for (const other of [sha.slice(0, 7), "f".repeat(40)]) {
    const no = await securityReview(low, BRANCH, { ownerYes: other });
    assert.equal(no.code, 1);
    assert.match(
      no.lines.join("\n"),
      /not the commit reviewed now .*holds for that one commit only/,
    );
  }
  assert.equal(calls.length, 0);
  const yes = await securityReview(low, BRANCH, { ownerYes: sha });
  assert.equal(yes.code, 0, yes.lines.join("\n"));
  assert.equal(calls.length, ask.parts);
  assert.equal(stopOf(dir), "");
});

test("reused parts are not counted: a new commit that changes one part runs it without asking", async (t) => {
  const { dir } = repoFor(t);
  const sha = bigChange(dir);
  const { d } = deps(dir, OK);
  assert.equal((await securityReview({ ...d, askAbove: 1 }, BRANCH, { ownerYes: sha })).code, 0);
  write(dir, "app.js", `${"export const big = 'made-up padding line';\n".repeat(899)}export const last = 1;\n`); // prettier-ignore
  const next = commit(dir, "the last line");
  assert.notEqual(next, sha);
  const again = deps(dir, OK);
  const out = await securityReview({ ...again.d, askAbove: 1 }, BRANCH);
  assert.equal(out.code, 0, out.lines.join("\n"));
  assert.equal(again.calls.length, 1);
  assert.equal(sh(dir, "rev-parse", BRANCH), next);
});
