// The security review's Claude starter (#276) with a fake `claude` shell script on a temp PATH:
// never the real CLI.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnClaude } from "./security-review.spawn.js";

/** A temp folder holding a fake `claude` running `body`. @param {import("node:test").TestContext} t
 * @param {string} body */
function fakeClaude(t, body) {
  const bin = mkdtempSync(path.join(os.tmpdir(), "secrev-fake-claude-"));
  t.after(() => {
    rmSync(bin, { recursive: true, force: true });
  });
  writeFileSync(path.join(bin, "claude"), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  return { bin, env: { PATH: `${bin}:/usr/bin:/bin` } };
}

test("spawnClaude keeps Claude's error output beside its normal output", async (t) => {
  const { bin, env } = fakeClaude(t, `echo '{"type":"result"}'\necho 'made-up usage limit' >&2\nexit 3`); // prettier-ignore
  const r = await spawnClaude({ args: [], env, cwd: bin, ms: 10_000 });
  assert.deepEqual(r, { code: 3, stdout: '{"type":"result"}\n', stderr: "made-up usage limit\n" });
});

/** Whether process `pid` is still there. @param {number} pid */
function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

test("at the time limit Claude is killed, and the answer comes within the grace time even when a child of Claude still holds its output", async (t) => {
  // The fake writes its own pid and its background child's pid beside itself.
  const { bin, env } = fakeClaude(t, 'echo $$ > "$0.pid"\nsleep 6 &\necho $! > "$0.bg"\necho started\nsleep 6'); // prettier-ignore
  /** @param {string} ext */
  const pidOf = (ext) => Number(readFileSync(path.join(bin, `claude.${ext}`), "utf8").trim());
  t.after(() => {
    for (const ext of ["pid", "bg"])
      try {
        process.kill(pidOf(ext), "SIGKILL");
      } catch {
        /* gone already, or never written */
      }
  });
  const start = Date.now();
  const r = await spawnClaude({ args: [], env, cwd: bin, ms: 300 }, 300);
  assert.ok(Date.now() - start < 3000, `answered after ${Date.now() - start} ms`);
  assert.equal(r.stdout, "started\n");
  assert.match(r.error ?? "", /^stopped after/);
  assert.equal(alive(pidOf("pid")), false, "the fake Claude was killed");
});
