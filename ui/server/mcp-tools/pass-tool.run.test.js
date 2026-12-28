// The owner pass's one run (#173), with the real /bin/sh and trivial commands: the folder, the exit
// code and output, the time limit (a tiny one, so no real wait), the output kept bounded while it
// streams, no background child left alive, the guard probe and the run's env.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { FRAMEWORK_CODE_DENY, FRAMEWORK_MARKERS } from "../../lib/framework-code.js";
import { testTempDir } from "../../lib/test-temp-dir.js";
import {
  DESTRUCTIVE_HOOKS,
  boundedOutput,
  frameworkCodeRefusal,
  guardsBroken,
  passEnv,
  runOnce,
} from "./pass-tool.run.js";

test("runs once in the folder and returns the exit code and output", async () => {
  const dir = realpathSync(testTempDir("xm-pass-run-"));
  const ok = await runOnce("printf '%s' \"$(pwd)\"; printf ' err' >&2", dir);
  assert.deepEqual([ok.code, ok.output, ok.timedOut], [0, `${dir} err`, false]);
  const bad = await runOnce("printf 'no'; exit 3", dir);
  assert.deepEqual([bad.code, bad.output], [3, "no"]);
});

test("the time limit kills the process group and says so", async () => {
  const r = await runOnce("sleep 30 & sleep 30; echo never", tmpdir(), { limitMs: 50 });
  assert.equal(r.timedOut, true);
  assert.equal(r.code, null);
  assert.ok(r.ms < 1000, `stopped at once (${r.ms} ms)`);
});

test("output past twice the keep is cut in the middle and the cut is counted", () => {
  const out = boundedOutput();
  for (const chunk of ["a".repeat(3000), "a".repeat(2000) + "b".repeat(1000), "b".repeat(4000)])
    out.add(chunk);
  const text = out.text();
  assert.ok(text.startsWith("a".repeat(4000) + "\n[… 2000 characters cut …]\n"));
  assert.ok(text.endsWith("b".repeat(4000)));
  const short = boundedOutput();
  short.add("sh");
  short.add("ort");
  assert.equal(short.text(), "short");
});

test("a run's output stays bounded while it streams: head, count of the cut, tail", async () => {
  const r = await runOnce(
    "printf START; head -c 200000 /dev/zero | tr '\\0' x; printf END",
    tmpdir(),
  );
  assert.equal(r.code, 0);
  assert.ok(r.output.length < 8100, `bounded (${r.output.length} characters)`);
  assert.ok(r.output.startsWith("START"));
  assert.ok(r.output.endsWith("END"));
  assert.match(r.output, /\[… 192008 characters cut …\]/);
});

test("when the shell exits, a background child of the command is killed", async () => {
  const r = await runOnce("sleep 30 >/dev/null 2>&1 & echo $!", tmpdir());
  const pid = Number(r.output.trim());
  assert.ok(pid > 0, r.output);
  const alive = () => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };
  for (let i = 0; i < 20 && alive(); i++) await new Promise((res) => setTimeout(res, 10));
  const was = alive();
  if (was) process.kill(pid, "SIGKILL");
  assert.equal(was, false, "the background sleep is gone");
});

test("a guard hook that lets its own probe by cannot judge: the pass is refused, the real ones can", () => {
  const dir = testTempDir("xm-pass-hook-");
  const mute = path.join(dir, "mute-hook.sh");
  writeFileSync(mute, "#!/usr/bin/env bash\ncat >/dev/null\nexit 0\n");
  chmodSync(mute, 0o755);
  assert.equal(
    guardsBroken([{ path: mute, probe: "rm -rf /" }]),
    "the destructive-command check cannot run on this machine: mute-hook.sh. Nothing was run.",
  );
  assert.equal(guardsBroken(DESTRUCTIVE_HOOKS), null);
});

test("a guard hook whose probe errors is not counted as a judge, and is asked again once it works", () => {
  const dir = testTempDir("xm-pass-hook-");
  const hook = path.join(dir, "flaky-hook.sh");
  const guard = [{ path: hook, probe: "rm -rf /" }];
  writeFileSync(hook, "#!/usr/bin/env bash\ncat >/dev/null\necho not-json\n");
  chmodSync(hook, 0o755);
  assert.match(guardsBroken(guard) ?? "", /cannot run on this machine: flaky-hook\.sh/);
  const deny =
    '{"hookSpecificOutput":{"permissionDecision":"deny","permissionDecisionReason":"no"}}';
  writeFileSync(hook, `#!/usr/bin/env bash\ncat >/dev/null\necho '${deny}'\n`);
  assert.equal(guardsBroken(guard), null);
});

test("the run's env is the session's (its GitHub identity kept), with prompts and pager off", () => {
  const env = passEnv({ GH_TOKEN: "t", GIT_CONFIG_COUNT: "1", PAGER: "less" });
  assert.equal(env.GH_TOKEN, "t");
  assert.equal(env.GIT_CONFIG_COUNT, "1");
  assert.equal(env.XENOMOON_PROJECT_SESSION, "1", "built by the session's env builder");
  assert.deepEqual([env.GIT_TERMINAL_PROMPT, env.GH_PROMPT_DISABLED, env.PAGER], ["0", "1", "cat"]);
  assert.equal(passEnv({}, "/p/alpha-app").XENOMOON_PROJECT_DIR, "/p/alpha-app");
});

test("#299: a pass never runs a change to framework code; filing and project commands pass", () => {
  const tmp = realpathSync(testTempDir("xm-pass-fw-"));
  const install = path.join(tmp, "install");
  for (const m of FRAMEWORK_MARKERS) {
    mkdirSync(path.dirname(path.join(install, m)), { recursive: true });
    writeFileSync(path.join(install, m), "x\n");
  }
  const project = path.join(tmp, "alpha-app");
  mkdirSync(project);
  const deps = { readRepo: () => "acme/xenomoon" };
  /** @param {string} cmd */
  const ask = (cmd) => frameworkCodeRefusal(cmd, project, project, install, deps);
  for (const cmd of [`git -C ${install} push origin main`, "gh pr merge 3 -R acme/xenomoon", `rm ${install}/ui/a.js`]) // prettier-ignore
    assert.equal(ask(cmd), `A pass never runs a change to framework code. Nothing was run.\n\n${FRAMEWORK_CODE_DENY}`, cmd); // prettier-ignore
  for (const cmd of [
    "gh issue create -R acme/xenomoon --title t",
    "git push origin main",
    "npm test",
  ])
    assert.equal(ask(cmd), null, cmd);
});
