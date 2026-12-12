// shell-read.js (#170 slice 5): an `eval` / `-c` re-read skips only the substitution occurrence
// already read, so unquoted `eval $(eval $(…))` no longer grows 2^n; nothing listed is lost.
import { test } from "node:test";
import assert from "node:assert/strict";
import { lexCommands, readShell } from "./shell-read.js";
import { folderAt } from "./shell-read.cmd.js";

/** @param {string[][]} segs @param {string} cmd */
const count = (segs, cmd) => segs.filter((s) => s.join(" ") === cmd).length;

test("a 20-level unquoted eval chain reads in under 1 s with at most 3n segments", () => {
  let cmd = "git push";
  for (let i = 0; i < 20; i++) cmd = `eval $(${cmd})`;
  const t = performance.now();
  const r = readShell(cmd);
  assert.ok(performance.now() - t < 1000, "read under 1 s");
  assert.ok(r.segs.length <= 60, `${r.segs.length} segments`);
  assert.equal(r.unreadable, false);
  assert.ok(count(r.segs, "git push") >= 1);
});

test("the same substitution text twice is listed twice, the later one in its own folder", () => {
  const cmds = lexCommands("eval $(git push o) '; cd sub; $(git push o)'");
  const at = cmds.flatMap((c, k) => (c.argv.join(" ") === "git push o" ? [k] : []));
  assert.equal(at.length, 2);
  assert.equal(folderAt(cmds, /** @type {number} */ (at[0])).dir, "");
  assert.equal(folderAt(cmds, /** @type {number} */ (at[1])).dir, "sub");
});

test("eval $(git push) still lists git push", () => {
  assert.ok(count(readShell("eval $(git push)").segs, "git push") >= 1);
});

test("bash -c $(git push) still lists git push", () => {
  assert.ok(count(readShell("bash -c $(git push)").segs, "git push") >= 1);
});
