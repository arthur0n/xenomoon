// #138: the commit gate refuses a typed commit whose `$( … )` or backtick sits in the middle of the
// git command (the reader keeps the command whole). The refusal comes before any repo or gh read.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { HOOK, decisionOf, skip } from "./commit-gate-test-support.js";

test(
  "commit-gate #138: git -C $(pwd) commit and its backtick forms are refused as typed commits",
  { skip },
  () => {
    const dir = mkdtempSync(path.join(tmpdir(), "cg-subst-"));
    try {
      for (const command of [
        "git -C $(pwd) commit -m x",
        "git -C `pwd` commit -m 'fix: x (#138)'",
        'git -C "$(pwd)" commit -m x',
        "env A=1 `true` git commit -m x",
      ]) {
        const r = spawnSync("bash", [HOOK], { input: JSON.stringify({ tool_input: { command } }), cwd: dir, encoding: "utf8" }); // prettier-ignore
        const d = decisionOf(r);
        assert.equal(d.decision, "deny", command);
        assert.match(d.reason, /^Typed git commit is refused/, command);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
);
