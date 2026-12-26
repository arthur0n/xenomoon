// A test run never writes to the real GitHub (gh-test-guard.js): a gh write through the default
// runners is refused before it starts. Safe even with the guard broken: the issue is 999999999 of
// `acme/none`, which does not exist.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { ghTestRefusal, resolveCmd } from "./gh-test-guard.js";
import { run } from "./issuekit-lib.js";
import { defaultRun } from "../mcp-tools/publish-parts.io.js";

const REOPEN = ["issue", "reopen", "999999999", "-R", "acme/none"];
const PATCH = ["api", "-X", "PATCH", "repos/acme/none/issues/999999999", "-f", "state=open"];
const REFUSED = /a test reached the real gh to write to GitHub \(`gh issue reopen 999999999`, .*inject the fake the code offers/; // prettier-ignore
const realGh = resolveCmd("gh", process.env);
const noRealGh = realGh ? false : "no gh on PATH";

test(
  "a gh write through issuekit-lib run in a test run throws, naming the fake to inject",
  { skip: noRealGh },
  () => {
    assert.throws(() => run("gh", REOPEN), REFUSED);
    assert.throws(() => run("gh", PATCH, { allowFail: true }), /a test reached the real gh/);
  },
);

test(
  "a gh write through run with a replacement env that has no test marker is still refused",
  { skip: noRealGh },
  () => {
    const env = { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "" };
    assert.throws(() => run("gh", REOPEN, { env }), REFUSED);
  },
);

test(
  "a gh write through the Publish parts' defaultRun in a test run is refused",
  { skip: noRealGh },
  async () => {
    await assert.rejects(defaultRun("gh", REOPEN, { cwd: tmpdir() }), REFUSED);
  },
);

test("a gh read, and a write to a fake gh in the temp dir, are not refused", () => {
  assert.equal(ghTestRefusal("gh", ["issue", "view", "999999999", "-R", "acme/none"]), null);
  const bin = mkdtempSync(path.join(tmpdir(), "gh-guard-"));
  try {
    writeFileSync(path.join(bin, "gh"), "#!/bin/sh\nexit 0\n");
    chmodSync(path.join(bin, "gh"), 0o755);
    assert.equal(ghTestRefusal("gh", REOPEN, { ...process.env, PATH: bin }), null);
  } finally {
    rmSync(bin, { recursive: true, force: true });
  }
});
