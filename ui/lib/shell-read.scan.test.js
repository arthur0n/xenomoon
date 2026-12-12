// Tests for the shell reader's scans (#170 slice 4): a substitution inside double quotes is its
// own quoting context for maskShifts, and nothing listed or refused before becomes hidden.
import assert from "node:assert/strict";
import { test } from "node:test";
import { readShell } from "./shell-read.js";
import { maskShifts, quotedSubstitutions } from "./shell-read.scan.js";

/** The commands a read lists, joined. @param {string} cmd */
const listed = (cmd) => {
  const r = readShell(cmd);
  return [...r.segs, ...r.subst].map((s) => s.join(" "));
};

test("#170 nested quotes in a $( ) inside double quotes are read, not refused", () => {
  assert.equal(readShell('echo "$(echo "((cat <<EOF) )")"').unreadable, false);
});

test("#170 nested two levels: quotes restart in each substitution and the outer run resumes", () => {
  assert.equal(readShell('echo "$(a "$(b "((cat <<EOF) )")")"').unreadable, false);
  assert.ok(listed('echo "$(a "$(git push "c")")"').includes("git push c"));
});

test("#170 a backtick inside double quotes with quotes inside is read, not refused", () => {
  assert.equal(readShell('echo "`echo "((cat <<EOF) )"`"').unreadable, false);
});

test("#170 a substitution in double quotes still lists its command", () => {
  assert.ok(listed('echo "$(git push)"').includes("git push"));
  assert.ok(listed('echo "`git push`"').includes("git push"));
});

test("#170 a real shift inside a substitution in double quotes is still masked", () => {
  assert.equal(maskShifts('echo "$(echo "x" $((1 << 2)))"'), 'echo "$(echo "x" $((1 ≪ 2)))"');
  assert.equal(
    maskShifts('echo "$(echo "x"; ((y = 1 << 2)))"'),
    'echo "$(echo "x"; ((y = 1 ≪ 2)))"',
  );
  assert.equal(maskShifts('echo "`echo "x" $((1 << 2))`"'), 'echo "`echo "x" $((1 ≪ 2))`"');
  assert.equal(maskShifts('echo "$((1 << 2))"'), 'echo "$((1 ≪ 2))"');
});

test("#170 a heredoc and unbalanced input inside a substitution stay as before", () => {
  assert.equal(maskShifts('echo "$(cat <<EOF)"'), 'echo "$(cat <<EOF)"');
  assert.equal(readShell('echo "$(echo "x" ; ((cat <<X) )"').unreadable, true);
  assert.ok(listed('echo "$(git push').includes("git push"));
});

test("#170 scanExpanding: a backtick inside double quotes is collected as a body", () => {
  assert.deepEqual(quotedSubstitutions('echo "a `git push` b"'), ["git push"]);
});
