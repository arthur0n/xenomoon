// node:test coverage for checkKimi's version step: the reader and the ACP probe are injected,
// so no real `kimi` command runs.
import { test } from "node:test";
import assert from "node:assert/strict";

// config.js resolves a domain at import time; the trunk has none bound.
process.env.XENOMOON_DOMAIN = "webapp";
process.env.GAME_DIR = process.env.GAME_DIR ?? "/tmp/xeno-kimi-check-test";
const { checkKimi } = await import("./kimi-check.js");
const { parseVersion } = await import("../tool-version.js");

const probe = async () => ({ acpOk: true, authOk: true });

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
