// #272 fold 2: the Claude reviewer's Read, Grep and Glob stay inside the repo under review, on the
// real path (symlinks followed), and never read a secret file. Every fixture is a harmless fake
// made by the test in a temp dir.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { readBoundaryHooks, readRefusal } from "./read-boundary.js";

const TMP = mkdtempSync(path.join(tmpdir(), "xeno-read-boundary-"));
const ROOT = path.join(TMP, "alpha-app");
const OUT = path.join(TMP, "alpha-site");
mkdirSync(path.join(ROOT, "src"), { recursive: true });
mkdirSync(path.join(ROOT, "keys"));
mkdirSync(OUT);
writeFileSync(path.join(ROOT, "src", "a.js"), "one\n");
writeFileSync(path.join(ROOT, ".env"), "FAKE=1\n");
writeFileSync(path.join(ROOT, "keys", "k.pem"), "fake\n");
writeFileSync(path.join(OUT, "b.js"), "two\n");
symlinkSync(OUT, path.join(ROOT, "link-out"));
symlinkSync(path.join(ROOT, ".env"), path.join(ROOT, "src", "env-link"));
const REAL = realpathSync(ROOT);

/** @type {Array<[string, Record<string, unknown>, RegExp | null]>} */
const CASES = [
  ["Read", { file_path: path.join(REAL, "src", "a.js") }, null],
  ["Read", { file_path: "src/a.js" }, null],
  ["Read", { file_path: path.join(OUT, "b.js") }, /outside the repo/],
  ["Read", { file_path: `${REAL}/../alpha-site/b.js` }, /outside the repo/],
  ["Read", { file_path: "link-out/b.js" }, /outside the repo/],
  ["Read", { file_path: ".env" }, /secret file/],
  ["Read", { file_path: "src/env-link" }, /secret file/],
  ["Read", { file_path: "keys/k.pem" }, /secret file/],
  ["Grep", { pattern: "x" }, null],
  ["Grep", { pattern: "x", path: OUT }, /outside the repo/],
  ["Grep", { pattern: "x", path: ".env" }, /secret file/],
  ["Glob", { pattern: "**/*.js" }, null],
  ["Glob", { pattern: `${OUT}/*.js` }, /outside the repo/],
  ["Glob", { pattern: "../**" }, /climb out/],
  ["Glob", { pattern: "*.js", path: "link-out" }, /outside the repo/],
];

void test("each call is checked on its real path: outside the repo and secret files are refused", () => {
  for (const [tool, input, want] of CASES) {
    const why = readRefusal(REAL, tool, input);
    if (want) assert.match(String(why), want, `${tool} ${JSON.stringify(input)}`);
    else assert.equal(why, null, `${tool} ${JSON.stringify(input)}`);
  }
});

/** @typedef {{ continue?: boolean, hookSpecificOutput: { permissionDecision: string, permissionDecisionReason: string, updatedInput: { glob: string } } }} HookOut */

/** Call the hook the way the SDK does. @param {string} tool @param {Record<string, unknown>} input
 * @returns {Promise<HookOut>} */
async function hook(tool, input) {
  const m = readBoundaryHooks(ROOT).PreToolUse?.[0];
  assert.equal(m?.matcher, "Read|Grep|Glob");
  assert.equal(m?.onFailure, "block", "a hook that throws blocks the call");
  const cb = m?.hooks[0];
  assert.ok(cb);
  const input0 = { hook_event_name: "PreToolUse", tool_name: tool, tool_input: input, tool_use_id: "t", session_id: "s", transcript_path: "", cwd: ROOT }; // prettier-ignore
  const out = await cb(/** @type {any} */ (input0), "t", { signal: new AbortController().signal });
  return /** @type {HookOut} */ (/** @type {unknown} */ (out));
}

void test("the hook (root given through a symlinked temp path) denies with the reason and keeps secrets out of a Grep", async () => {
  const denied = await hook("Read", { file_path: path.join(ROOT, ".env") });
  assert.equal(denied.hookSpecificOutput.permissionDecision, "deny");
  assert.match(denied.hookSpecificOutput.permissionDecisionReason, /secret file/);
  assert.deepEqual(await hook("Read", { file_path: path.join(ROOT, "src", "a.js") }), { continue: true }); // prettier-ignore
  const grep = await hook("Grep", { pattern: "x", glob: "*.js" });
  assert.equal(grep.hookSpecificOutput.permissionDecision, "allow");
  assert.match(grep.hookSpecificOutput.updatedInput.glob, /^\*\.js !/);
});

/** One harmless name per kind of secret file, mixed case (names only: no file holds a key). */
const SECRET_FIXTURES = [".env", ".ENV.production", "server.PEM", "tls.key", "cert.p12", "cert.PFX", "release.keystore", "app.jks", "id_rsa", "id_dsa", "id_ECDSA", "id_ed25519", "credentials", "Credentials.json", "auth.json", ".netrc", ".npmrc", ".pypirc", ".git-credentials", "service-account-alpha.json", "secrets.json", "Secret.YAML", "secrets.yml", "secret.toml", ".env\nx", "a\n.pem", "service-account\n.json"]; // prettier-ignore
const PLAIN_FIXTURES = [
  "a.js",
  "env.js",
  "keys.js",
  "service.json",
  "secretary.json",
  "id_rsa.pub",
];

void test("one policy: every secret name is refused as a direct read AND left out of a folder Grep", async () => {
  const grep = await hook("Grep", { pattern: "x" });
  const excluded = grep.hookSpecificOutput.updatedInput.glob.split(" ").map((g) => g.slice(1));
  // rg globs are case-sensitive on every OS, path.matchesGlob is not on macOS: so each letter must
  // be a two-case class, checked on the text.
  for (const g of excluded) assert.doesNotMatch(g.replace(/\[([a-z])([A-Z])\]/g, ""), /[a-zA-Z]/, g); // prettier-ignore
  const left = (/** @type {string} */ name) => excluded.some((g) => path.matchesGlob(name, g));
  for (const name of SECRET_FIXTURES) {
    assert.match(String(readRefusal(REAL, "Read", { file_path: `src/${name}` })), /secret file/, name); // prettier-ignore
    assert.ok(left(name), `${name} is left out of a folder Grep`);
  }
  for (const name of PLAIN_FIXTURES) {
    assert.equal(readRefusal(REAL, "Read", { file_path: `src/${name}` }), null, name);
    assert.ok(!left(name), `${name} stays searchable`);
  }
});
