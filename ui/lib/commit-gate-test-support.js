// Test support for the commit gate tests (commit-gate.test.js, commit-gate.dir.test.js), not a test file
// itself: where the hook is, the skip rule, the child environment, a temp repo, the content id, the
// `gh` stand-in, the hook's decision reader and the QA / review pass comments.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseJSON } from "./json.js";

export const HOOKS = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "plugin",
  "hooks",
);
export const HOOK = path.join(HOOKS, "commit-gate.sh");

/** @param {string} bin */
const has = (bin) => spawnSync(bin, ["--version"]).status === 0;
const missing = ["jq", "git", "bash"].filter((b) => !has(b));
/** The `skip` option of every gate test: a reason when a tool the hook needs is missing. */
export const skip = missing.length > 0 && `${missing.join(", ")} not on PATH`;

/** The child environment: a copy of ours without any inherited GIT_* key, `binDir` first on PATH.
 * @param {string} binDir */
export function childEnv(binDir) {
  /** @type {NodeJS.ProcessEnv} */
  const e = { ...process.env };
  for (const k of Object.keys(e)) if (k.startsWith("GIT_")) delete e[k];
  e["PATH"] = `${binDir}${path.delimiter}${process.env["PATH"] ?? ""}`;
  return e;
}

/** A repo at `dir` with one empty commit named `label`. @param {string} dir @param {string} label
 * @param {NodeJS.ProcessEnv} env */
export function initRepo(dir, label, env) {
  for (const args of [
    ["init", "-q", "-b", "main", dir],
    ["-C", dir, "config", "user.name", "t"],
    ["-C", dir, "config", "user.email", "t@example.test"],
    ["-C", dir, "config", "commit.gpgsign", "false"],
    ["-C", dir, "commit", "-q", "--allow-empty", "-m", label],
  ]) {
    const r = spawnSync("git", args, { env, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
  }
}

export const ISSUES_REPO = "acme-co/acme-issues";

/** A repo at `dir` (HEAD subject `label`) whose origin is acme-co/acme-api; with `issuesRepo`, a
 * settings `github` block naming that issues repo (#140).
 * @param {string} dir @param {string} label @param {NodeJS.ProcessEnv} env @param {string} [issuesRepo] */
export function acmeRepo(dir, label, env, issuesRepo = "") {
  initRepo(dir, label, env);
  const origin = ["-C", dir, "remote", "add", "origin", "git@github.com:acme-co/acme-api.git"];
  const r = spawnSync("git", origin, { env, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  if (!issuesRepo) return;
  mkdirSync(path.join(dir, ".xenomoon"));
  const github = { user: "octo-cat", commitEmail: "dev@example.invalid", issuesRepo };
  writeFileSync(path.join(dir, ".xenomoon", "settings.json"), JSON.stringify({ github }));
}

/** A `gh` stand-in that logs its argv to `log` and prints `issuesFixture` when called with
 * `-R acme-co/acme-issues`, else `codeFixture`. @param {string} bin @param {string} log
 * @param {string} codeFixture @param {string} issuesFixture */
export function writeGhByRepo(bin, log, codeFixture, issuesFixture) {
  const pick = `case " $* " in *" -R ${ISSUES_REPO} "*) cat "${issuesFixture}"; exit 0 ;; esac`;
  writeGh(bin, codeFixture, `echo "$*" >> "${log}"\n${pick}`);
}

/** The content id of `dir`, computed by the real tree-fingerprint.sh.
 * @param {string} dir @param {NodeJS.ProcessEnv} env */
export function contentOf(dir, env) {
  const r = spawnSync("bash", [path.join(HOOKS, "tree-fingerprint.sh"), dir], {
    env,
    encoding: "utf8",
  });
  assert.equal(r.status, 0, r.stderr);
  const id = r.stdout.trim();
  assert.match(id, /^[0-9a-f]{40}$/);
  return id;
}

/** The `gh` stand-in: prints the fixture file; `before` is a shell line run first (a marker, a log).
 * @param {string} bin an existing folder @param {string} fixture @param {string} [before] */
export function writeGh(bin, fixture, before = "") {
  const gh = path.join(bin, "gh");
  writeFileSync(gh, `#!/bin/sh\n${before ? `${before}\n` : ""}cat "${fixture}"\n`);
  chmodSync(gh, 0o755);
}

/** The decision of a finished hook run. @param {{ status: number | null, stdout: string, stderr: string }} r */
export function decisionOf(r) {
  assert.equal(r.status, 0, r.stderr);
  const out =
    /** @type {{ hookSpecificOutput: { permissionDecision: string, permissionDecisionReason: string } }} */ (
      parseJSON(r.stdout)
    ).hookSpecificOutput;
  return { decision: out.permissionDecision, reason: out.permissionDecisionReason };
}

/** @param {string} sha @param {string} id the content mark */
export const qaPass = (sha, id) =>
  `## 🧪 QA — PASS\n\nall green\n\nqa-verified: ${sha}\nqa-content: ${id}`;
/** @param {string} sha @param {string} id the content mark */
export const reviewPass = (sha, id) =>
  `## 🔎 REVIEW — pass\n\nlooks right\n\nreview-verified: ${sha}\nreview-content: ${id}`;
export const GREEN = ["qa:pass", "review:pass"];
