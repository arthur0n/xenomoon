// #345 slice 6: one review per commit. A review that runs Claude holds `<commit>.lock` with its pid
// and start time; a second review of the same commit (a terminal, or Publish) is refused while it
// runs and starts no Claude; a lock whose pid is gone, or whose pid another program now has, is
// taken over; a review that ended meanwhile leaves its result, which is then used. And the review
// says "part N of M" before each part it runs. Throwaway git repos; the Claude runner is a fake.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { gitIn, recordPath } from "./security-review.js";
import { securityReview } from "./security-review.cli.js";
import { takeReviewLock } from "./security-review.lock.js";
import { startOf } from "../core/kill-tree.js";
import { BRANCH, bigChange, commit, deps, repo, stream, write } from "./security-review.fixture.js";

/** A repo with one reviewed-to-be commit on BRANCH; its private file and lock paths. */
function setup() {
  const { dir } = repo();
  write(dir, "app.js", "export const a = 2;\n");
  const sha = commit(dir, "change");
  const file = recordPath(gitIn(dir), sha);
  return { dir, sha, file, lock: path.join(path.dirname(file), `${sha}.lock`) };
}

/** A lock file held by `holder`. @param {string} lock @param {Record<string, unknown>} holder */
const held = (lock, holder) => {
  mkdirSync(path.dirname(lock), { recursive: true, mode: 0o700 });
  writeFileSync(lock, JSON.stringify({ issue: "x", what: "security review", since: "2026-12-31T00:00:00.000Z", ...holder })); // prettier-ignore
};

test("a review of a commit whose review runs is refused and starts no Claude; the lock stays the runner's", async () => {
  const s = setup();
  const first = takeReviewLock(s.file, s.sha);
  assert.ok("release" in first);
  const { d, calls } = deps(s.dir, { code: 0, stdout: stream([]) });
  const out = await securityReview(d, BRANCH);
  assert.equal(out.code, 1);
  assert.match(out.lines.join("\n"), new RegExp(`^STOP — a security review of ${s.sha.slice(0, 7)} runs already \\(pid ${process.pid}, since .*\\)\\. Nothing was started; when it ends, run \`issuekit security-review ${BRANCH}\` again: its saved result is used\\.$`)); // prettier-ignore
  assert.equal(calls.length, 0);
  assert.ok(existsSync(s.lock));
  first.release();
  assert.equal(existsSync(s.lock), false);
});

test("a lock whose pid is gone, or whose pid another program has now, is taken over; the review runs and gives it back", async () => {
  for (const holder of [
    { pid: 2 ** 22 + 12345 },
    { pid: process.pid, start: "Thu Jan  1 00:00:00 1970" },
  ]) {
    const s = setup();
    held(s.lock, holder);
    const { d, calls } = deps(s.dir, { code: 0, stdout: stream([]) });
    const out = await securityReview(d, BRANCH);
    assert.equal(out.code, 0, out.lines.join("\n"));
    assert.equal(calls.length, 1);
    assert.equal(existsSync(s.lock), false);
  }
});

test("a lock of a running holder with its start time refuses; the same pid without a start time counts by its pid", () => {
  const s = setup();
  held(s.lock, { pid: process.pid, start: startOf(process.pid) });
  assert.ok("holder" in takeReviewLock(s.file, s.sha));
  held(s.lock, { pid: process.pid });
  assert.ok("holder" in takeReviewLock(s.file, s.sha));
});

test("a review that ended while this one waited for the lock left its result: it is used, no Claude", async () => {
  const s = setup();
  const { d, calls } = deps(s.dir, { code: 0, stdout: stream([]) });
  assert.equal((await securityReview(d, BRANCH)).code, 0);
  const saved = readFileSync(s.file, "utf8");
  unlinkSync(s.file);
  // The other review's result lands right as this one takes the lock.
  const lock = {
    start: (/** @type {number} */ pid) => (writeFileSync(s.file, saved), startOf(pid)),
  };
  const later = () => new Date("2026-12-26T00:00:00Z"); // a new review would save this time
  const out = await securityReview({ ...d, lock, now: later }, BRANCH);
  assert.equal(out.code, 0, out.lines.join("\n"));
  assert.equal(calls.length, 1);
  assert.equal(readFileSync(s.file, "utf8"), saved, "the other review's result, not a new one");
});

test("the review says part N of M before each part it runs, M the parts to run", async () => {
  const { dir } = repo();
  bigChange(dir);
  const { d, calls } = deps(dir, { code: 0, stdout: stream([]) });
  /** @type {string[]} */ const said = [];
  const out = await securityReview({ ...d, onPart: (n, m) => void said.push(`part ${n} of ${m}`) }, BRANCH); // prettier-ignore
  assert.equal(out.code, 0, out.lines.join("\n"));
  assert.ok(calls.length >= 2);
  assert.deepEqual(
    said,
    calls.map((_, i) => `part ${i + 1} of ${calls.length}`),
  );
});
