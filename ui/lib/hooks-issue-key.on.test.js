// #265 slice 4: the hooks' keys-on path, in a multi-repo workspace of three repos x, y, z (own
// lists), keys on (MULTI_REPO_KEYS):
// `shell-read.mjs --issue-ref` reads x#12 at its home, the dedup hook dedups `issuekit show x#12`,
// and the commit gate judges a commit in y for x#12 on x's list. A fake `gh`, no network.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { HOOK, HOOKS, childEnv, contentOf, decisionOf, initRepo, qaPass, reviewPass, skip, writeGh } from "./commit-gate-test-support.js"; // prettier-ignore
import { stampCodeRepo } from "./issue-kinds.gate.js";

const TMP = mkdtempSync(path.join(tmpdir(), "ik-hook-key-on-"));
after(() => {
  rmSync(TMP, { recursive: true, force: true });
});
const WS = path.join(TMP, "ws");
const Y = path.join(WS, "y");
const BIN = path.join(TMP, "bin");
const LOG = path.join(TMP, "gh.log");
const FIXTURE = path.join(TMP, "issue.json");
mkdirSync(path.join(WS, ".xenomoon"), { recursive: true });
mkdirSync(BIN);
const XYZ = ["x", "y", "z"].map((n) => ({ name: n, path: n, remote: `git@github.com:acme/${n}.git` })); // prettier-ignore
writeFileSync(path.join(WS, ".xenomoon", "workspace.json"), JSON.stringify({ version: 1, repos: XYZ })); // prettier-ignore
writeGh(BIN, FIXTURE, `echo "$*" >> "${LOG}"`);
const base = { ...childEnv(BIN), TMPDIR: TMP };
const ON = base;
initRepo(Y, "y", base);
writeFileSync(path.join(Y, "a.txt"), "a\n");
assert.equal(spawnSync("git", ["-C", Y, "add", "a.txt"], { env: base }).status, 0);
const ghCalls = () => (existsSync(LOG) ? readFileSync(LOG, "utf8").trim().split("\n") : []);

/** @param {string} n @param {NodeJS.ProcessEnv} env */
const issueRef = (n, env) =>
  spawnSync(process.execPath, [path.join(HOOKS, "shell-read.mjs"), "--issue-ref", Y, n], { env, encoding: "utf8" }); // prettier-ignore

test("--issue-ref: x#12 in y is read at acme/x and cited (x#12)", () => {
  const r = issueRef("x#12", ON);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), { issuesRepo: "acme/x", ref: "(x#12)", codeRepo: "acme/y", repos: 3 }); // prettier-ignore
  assert.match(issueRef("w#12", ON).stdout, /repo "w" is not a GitHub repo of this workspace/);
});

test("dedup: a repeat of `issuekit show x#12 -R acme/x` is denied, gh asked at x for 12", () => {
  writeFileSync(FIXTURE, "2026-01-01T00:00:00Z\n");
  const before = ghCalls().length;
  const dedup = () => {
    const command = "issuekit show x#12 -R acme/x";
    const input = JSON.stringify({ tool_name: "Bash", tool_input: { command }, session_id: "on" });
    const r = spawnSync("bash", [path.join(HOOKS, "issue-dedup.sh")], { input, env: ON, cwd: Y, encoding: "utf8" }); // prettier-ignore
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.includes('"deny"') ? "deny" : "allow";
  };
  assert.deepEqual([dedup(), dedup()], ["allow", "deny"]);
  const calls = ghCalls().slice(before);
  assert.ok(calls.length > 0 && calls.every((c) => c === "issue view 12 -R acme/x --json updatedAt -q .updatedAt"), calls.join("\n")); // prettier-ignore
});

test(
  "commit-gate: a commit in y for x#12 reads x#12 on acme/x and passes on y's own green records",
  { skip },
  () => {
    const sha = spawnSync("git", ["-C", Y, "rev-parse", "HEAD"], { env: base, encoding: "utf8" }).stdout.trim(); // prettier-ignore
    const id = contentOf(Y, base);
    const comments = [qaPass(sha, id), reviewPass(sha, id)].map((t) => ({ body: stampCodeRepo(t, "acme/y") })); // prettier-ignore
    writeFileSync(FIXTURE, JSON.stringify({ labels: [{ name: "qa:pass" }, { name: "review:pass" }], comments })); // prettier-ignore
    const before = ghCalls().length;
    const input = JSON.stringify({ tool_input: { command: "git commit -m x" }, cwd: Y, xenomoon_issue: "x#12" }); // prettier-ignore
    const r = decisionOf(spawnSync("bash", [HOOK], { input, cwd: Y, env: ON, encoding: "utf8" }));
    assert.equal(r.decision, "allow", r.reason);
    const calls = ghCalls().slice(before);
    assert.ok(calls.some((c) => / -R acme\/x /.test(` ${c} `) && c.startsWith("issue view 12")), calls.join("\n")); // prettier-ignore
    assert.ok(
      calls.every((c) => !/-R acme\/y\b/.test(c)),
      calls.join("\n"),
    );
  },
);
