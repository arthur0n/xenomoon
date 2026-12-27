// node:test coverage for checkKimi's version step: the reader and the ACP probe are injected,
// so no real `kimi` command runs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";

// config.js resolves a domain at import time; the trunk has none bound.
process.env.XENOMOON_DOMAIN = "webapp";
process.env.GAME_DIR = process.env.GAME_DIR ?? "/tmp/xeno-kimi-check-test";
const { checkKimi, probeAcp } = await import("./kimi-check.js");
const { parseVersion } = await import("../tool-version.js");

const probe = async () => ({ acpOk: true, authOk: true });

/** A fake ACP starter: no process runs. `answer` handles each request; `exited` settles when
 * kill() is called, so the probe never waits for its 2 s timer.
 * @param {(method: string) => Promise<unknown>} answer */
function fakeStart(answer) {
  const seen = { cwd: "", killed: false };
  /** @type {(v: { code: number | null, signal: string | null }) => void} */
  let end = () => {};
  /** @type {Promise<{ code: number | null, signal: string | null }>} */
  const exited = new Promise((resolve) => {
    end = resolve;
  });
  /** @type {import("../acp/acp-client.js").startAcpClient} */
  const start = (opts) => {
    seen.cwd = opts.cwd;
    return {
      request: (method) => answer(method),
      notify: () => {},
      kill: () => {
        seen.killed = true;
        end({ code: null, signal: "SIGKILL" });
      },
      exited,
    };
  };
  return { start, seen };
}

test("a probe whose initialize fails kills the child and deletes its scratch folder", async () => {
  const { start, seen } = fakeStart(() => Promise.reject(new Error("boom")));
  const r = await probeAcp(1, start);
  assert.equal(r.acpOk, false);
  assert.match(r.error ?? "", /ACP handshake failed: boom/);
  assert.equal(seen.killed, true);
  assert.ok(seen.cwd, "the probe passed its scratch folder");
  assert.equal(existsSync(seen.cwd), false);
});

test("a start that throws gives the failure verdict and deletes the scratch folder", async () => {
  let cwd = "";
  /** @type {import("../acp/acp-client.js").startAcpClient} */
  const start = (opts) => {
    cwd = opts.cwd;
    throw new Error("spawn failed");
  };
  const r = await probeAcp(1, start);
  assert.equal(r.acpOk, false);
  assert.match(r.error ?? "", /ACP handshake failed: spawn failed/);
  assert.ok(cwd, "the probe passed its scratch folder");
  assert.equal(existsSync(cwd), false);
});

test("a probe that succeeds also deletes its scratch folder", async () => {
  const { start, seen } = fakeStart(() => Promise.resolve({}));
  const r = await probeAcp(1, start);
  assert.deepEqual(r, { acpOk: true, authOk: true });
  assert.equal(existsSync(seen.cwd), false);
});

test("a missing command or any nonzero exit means the kimi CLI is not found", async () => {
  for (const status of [null, 1]) {
    const r = await checkKimi(1, { readVersion: () => ({ status, version: "x" }), probe });
    assert.equal(r.cli, false, `status ${status}`);
    assert.equal(r.ok, false);
    assert.equal(r.version, undefined);
    assert.match(r.error ?? "", /`kimi` is not on PATH/);
  }
});

test("the banner `kimi, version 1.49.0` gives version 1.49.0", async () => {
  /** @param {string} cmd */
  const readVersion = (cmd) => {
    assert.equal(cmd, "kimi");
    return { status: 0, version: parseVersion("kimi, version 1.49.0") };
  };
  const r = await checkKimi(1, { readVersion, probe });
  assert.equal(r.cli, true);
  assert.equal(r.ok, true);
  assert.equal(r.version, "1.49.0");
});
