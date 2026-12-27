// #283: Publish reads How far from the repo where the issue lives. In a workspace whose repos x and
// y keep their own issue lists, x#243 is read in acme/x, never in the hub's repo where a #243 also
// exists; a bare 243 names no repo and stops before any gh runs. gh is faked: the reads go through
// the injected runner, and a fake gh on PATH answers a folder's repo by the folder's name.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "../../lib/test-temp-dir.js";
import { readHowFar } from "../cli/how-far.js";
import { resolveCodeRepo } from "../cli/issuekit-lib.js";
import { readIssueHowFar } from "./publish-tool.ctx.js";

const ROOT = realpathSync(testTempDir("publish-ctx-"));
const BIN = path.join(ROOT, "bin");
mkdirSync(BIN);
// The fake gh: `gh repo view` answers acme/<name of the folder it runs in>.
writeFileSync(path.join(BIN, "gh"), `#!/bin/sh\nprintf 'acme/%s\\n' "$(basename "$PWD")"\n`);
chmodSync(path.join(BIN, "gh"), 0o755);
const PATH_BEFORE = process.env.PATH;
process.env.PATH = `${BIN}${path.delimiter}${PATH_BEFORE ?? ""}`;
after(() => {
  process.env.PATH = PATH_BEFORE;
});

/** A workspace of repos x and y, each with its own issue list (no shared `issuesRepo`). */
const WS = path.join(ROOT, "ws");
mkdirSync(path.join(WS, ".xenomoon"), { recursive: true });
const XY = ["x", "y"].map((n) => ({ name: n, path: n, remote: `git@github.com:acme/${n}.git` }));
writeFileSync(path.join(WS, ".xenomoon", "workspace.json"), JSON.stringify({ version: 1, repos: XY })); // prettier-ignore
for (const r of XY) mkdirSync(path.join(WS, r.name));

/** A runner that answers `gh issue view` with How far "merged" in acme/x and "push" anywhere else
 * (the hub's own #243), and logs each argv. */
function fakeRun() {
  /** @type {string[][]} */ const calls = [];
  const run = /** @type {typeof import("../cli/issuekit-lib.js").run} */ (
    /** @type {unknown} */ (
      (/** @type {string} */ _cmd, /** @type {string[]} */ args) => {
        calls.push(args);
        const home = args[args.indexOf("-R") + 1] === "acme/x";
        return { status: 0, out: JSON.stringify({ body: `How far: ${home ? "merged" : "push"}` }), err: "" }; // prettier-ignore
      }
    )
  );
  return { run, calls };
}

test("x#243 reads How far from its home acme/x, not the hub's #243", () => {
  const { run, calls } = fakeRun();
  assert.notEqual(readHowFar("How far: merged"), readHowFar("How far: push"));
  assert.equal(readIssueHowFar("x#243", WS, { run }), readHowFar("How far: merged"));
  assert.deepEqual(calls, [["issue", "view", "243", "-R", "acme/x", "--json", "body"]]);
});

test("a bare 243 where the repos keep their own lists stops, naming the fix; no gh runs", () => {
  const { run, calls } = fakeRun();
  const want = "the home repo of #243 is not known; give it with repo on op flow";
  assert.throws(() => readIssueHowFar("243", WS, { run }), { message: want });
  assert.deepEqual(calls, []);
});

test("one repo: a bare number is read at the project's issues repo, as before", () => {
  const one = path.join(ROOT, "one");
  mkdirSync(one);
  writeFileSync(path.join(one, ".issuekit.json"), JSON.stringify({ repo: "acme/z" }));
  const { run, calls } = fakeRun();
  assert.equal(readIssueHowFar("5", one, { run }), readHowFar("How far: push"));
  assert.deepEqual(calls[0]?.slice(0, 5), ["issue", "view", "5", "-R", "acme/z"]);
});

test("resolveCodeRepo: gh asks in the folder given, never in the process folder", () => {
  const solo = path.join(ROOT, "solo");
  mkdirSync(solo);
  assert.equal(resolveCodeRepo({}, solo), "acme/solo");
});
