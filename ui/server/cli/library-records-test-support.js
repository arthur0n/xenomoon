// Shared helpers of the records CLI tests (library-records.test.js, library-records.v03.test.js):
// a temp library root, the CLI run as a process against it, and `new` asserting it worked.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const CLI = fileURLToPath(new URL("./library-records.js", import.meta.url));

/** A fresh, empty library root outside any git repo. */
export const lib = () => mkdtempSync(path.join(tmpdir(), "library-records-"));

/**
 * Run the CLI against `root` (null: no --root); returns exit code and output. `unset` drops
 * variables from the env.
 * @param {string | null} root @param {string[]} args
 * @param {{ env?: NodeJS.ProcessEnv, cwd?: string, unset?: (k: string) => boolean }} [o]
 */
export function cli(root, args, o = {}) {
  // A session's domain library never leaks in from the shell running the tests.
  /** @type {NodeJS.ProcessEnv} */
  const env = { ...process.env, XENOMOON_DOMAIN_LIBRARY: "", ...o.env };
  for (const k of Object.keys(env)) if (o.unset?.(k)) delete env[k];
  const r = spawnSync("node", [CLI, ...args, ...(root === null ? [] : ["--root", root])], {
    encoding: "utf8",
    cwd: o.cwd,
    env,
  });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

/** `new` through the CLI itself, asserting it worked. @param {string} root @param {string[]} args */
export function mk(root, args) {
  const r = cli(root, ["new", ...args, "--by", "human:test"]);
  assert.equal(r.code, 0, r.err);
}
