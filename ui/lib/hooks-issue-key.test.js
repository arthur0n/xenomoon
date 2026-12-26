// #265 slice 2: the shell hooks read a repo key `x#12` where they read an issue number. The dedup
// hook (issue-dedup.sh) with a fake `gh` on PATH; the commit gate's `--issue-ref` (shell-read.mjs).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HOOKS = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "plugin",
  "hooks",
);
const TMP = mkdtempSync(path.join(tmpdir(), "ik-hook-key-"));
after(() => {
  rmSync(TMP, { recursive: true, force: true });
});
const BIN = path.join(TMP, "bin");
const LOG = path.join(TMP, "gh.log");
const PROJECT = path.join(TMP, "y"); // a folder whose .issuekit.json names repo y
mkdirSync(BIN);
mkdirSync(PROJECT);
writeFileSync(path.join(PROJECT, ".issuekit.json"), JSON.stringify({ repo: "acme/y" }));
writeFileSync(path.join(BIN, "gh"), `#!/bin/sh\necho "$*" >> "${LOG}"\necho 2026-01-01T00:00:00Z\n`, { mode: 0o755 }); // prettier-ignore
const env = { ...process.env, PATH: `${BIN}:${process.env.PATH ?? ""}`, TMPDIR: TMP };

/** The dedup hook's answer to `command` in session `sid`: "deny" or "allow".
 * @param {string} command @param {string} sid */
function dedup(command, sid) {
  const input = JSON.stringify({ tool_name: "Bash", tool_input: { command }, session_id: sid });
  const r = spawnSync("bash", [path.join(HOOKS, "issue-dedup.sh")], { input, env, cwd: PROJECT, encoding: "utf8" }); // prettier-ignore
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.includes('"deny"') ? "deny" : "allow";
}
const ghCalls = () => (existsSync(LOG) ? readFileSync(LOG, "utf8").trim().split("\n") : []);

test("dedup: a bare number is read as before (a repeat is denied, the config's repo asked)", () => {
  const cmd = "issuekit show 12";
  assert.deepEqual([dedup(cmd, "bare"), dedup(cmd, "bare")], ["allow", "deny"]);
  assert.ok(ghCalls().every((c) => c === "issue view 12 -R acme/y --json updatedAt -q .updatedAt"));
});

test("dedup: x#12 while repo keys are off is let through untouched, with or without -R", () => {
  const before = ghCalls().length;
  for (const keyed of ["issuekit show x#12 -R acme/x", "issuekit show x#12"])
    assert.deepEqual([dedup(keyed, "key"), dedup(keyed, "key")], ["allow", "allow"]);
  assert.equal(ghCalls().length, before, "no gh read, no fetch recorded: issuekit refuses the key");
});

test("--issue-ref: x#12 is read and refused while repo keys are off; a bare number is not", () => {
  const ref = (/** @type {string} */ n) =>
    spawnSync(process.execPath, [path.join(HOOKS, "shell-read.mjs"), "--issue-ref", PROJECT, n], { encoding: "utf8" }); // prettier-ignore
  const keyed = ref("x#12");
  assert.equal(keyed.status, 1);
  assert.match(keyed.stdout, /issue "x#12" names a repo, and repo-prefixed issues are not on yet/);
  assert.match(ref("abc").stdout, /needs a folder and an issue number/);
  const bare = ref("12");
  assert.equal(bare.status, 0, bare.stderr);
  assert.match(bare.stdout, /"ref":"\(#12\)"/);
});
