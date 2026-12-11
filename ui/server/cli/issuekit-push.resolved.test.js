// push-check on a conflicting pull request (#172), through the real fact gathering on real
// temporary git repositories and a fake gh: the CONFLICTING stop becomes a flag only when the tip
// contains the base as fetched NOW, and the base's own commits are not judged as this push's.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const CLI = fileURLToPath(new URL("./issuekit.js", import.meta.url));
const ROOT = realpathSync(mkdtempSync(path.join(os.tmpdir(), "ik-pushresolved-")));
const CLONE = path.join(ROOT, "clone");
const OTHER = path.join(ROOT, "other");
const BIN = path.join(ROOT, "bin");
const CODE = "acme-co/acme-api";
const BRANCH = "fix/1-thing";
const ENV = {
  ...process.env,
  PATH: `${BIN}${path.delimiter}${process.env.PATH}`,
  XENOMOON_GH_IDENTITY: "acme-bot",
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "acme-bot",
  GIT_AUTHOR_EMAIL: "dev@example.invalid",
  GIT_COMMITTER_NAME: "acme-bot",
  GIT_COMMITTER_EMAIL: "dev@example.invalid",
};
after(() => {
  rmSync(ROOT, { recursive: true, force: true });
});

/** @param {string} cwd @param {string[]} args */
const git = (cwd, args) => {
  const r = spawnSync("git", args, { cwd, env: ENV, encoding: "utf8" });
  assert.equal(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
};
// Issue 1 (this branch's) is green; issue 9 (a commit of the base) is blocked, so judging the
// base's commits as this push's turns the verdict into a STOP.
const OK = `{"labels":[{"name":"qa:verified"}],"comments":[],"body":"How far: go live"}`;
const BAD = `{"labels":[{"name":"qa:blocked"}],"comments":[],"body":"How far: go live"}`;
const PR = `{"state":"OPEN","mergeable":"CONFLICTING","mergeStateStatus":"DIRTY","statusCheckRollup":[],"headRefOid":"","baseRefName":"main"}`; // prettier-ignore
mkdirSync(BIN);
writeFileSync(
  path.join(BIN, "gh"),
  `#!/bin/sh\ncase "$*" in\n` +
    `  "pr list -R ${CODE} --head ${BRANCH} "*) echo '[{"number":7}]' ;;\n` +
    `  "pr view 7 -R ${CODE} "*) echo '${PR}' ;;\n` +
    `  "issue view 1 "*) echo '${OK}' ;;\n  "issue view 9 "*) echo '${BAD}' ;;\n` +
    `  *) echo '[]' ;;\nesac\n`,
);
chmodSync(path.join(BIN, "gh"), 0o755);
git(ROOT, ["init", "-q", "--bare", "-b", "main", "remote.git"]);
git(ROOT, ["clone", "-q", "remote.git", "clone"]);
git(CLONE, ["commit", "-q", "--allow-empty", "-m", "first"]);
git(CLONE, ["push", "-q", "-u", "origin", "main"]);
mkdirSync(path.join(CLONE, ".xenomoon"));
writeFileSync(path.join(CLONE, ".git", "info", "exclude"), ".xenomoon\n.issuekit.json\n", { flag: "a" }); // prettier-ignore
writeFileSync(path.join(CLONE, ".issuekit.json"), JSON.stringify({ repo: CODE }));
writeFileSync(path.join(CLONE, ".xenomoon", "settings.json"), JSON.stringify({ github: { user: "acme-bot", commitEmail: "dev@example.invalid" } })); // prettier-ignore
git(CLONE, ["switch", "-q", "-c", BRANCH]);
git(CLONE, ["commit", "-q", "--allow-empty", "-m", "Fix thing (#1)"]);
git(CLONE, ["push", "-q", "-u", "origin", BRANCH]);
git(CLONE, ["commit", "-q", "--allow-empty", "-m", "More of the fix (#1)"]);
// The base moves on the remote; this clone's origin/main stays at "first" (stale).
git(ROOT, ["clone", "-q", "remote.git", "other"]);
git(OTHER, ["commit", "-q", "--allow-empty", "-m", "Other issue's work (#9)"]);
git(OTHER, ["push", "-q", "origin", "main"]);

/** push-check in the clone; `out` is stdout and stderr together. */
function pushCheck() {
  const r = spawnSync(process.execPath, [CLI, "push-check"], { cwd: CLONE, env: ENV, encoding: "utf8" }); // prettier-ignore
  return { status: r.status, out: r.stdout + r.stderr };
}

test("a stale local base the tip contains, with the remote base moved on → the CONFLICTING STOP stays", () => {
  const r = pushCheck();
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /mergeable=CONFLICTING[^\n]*the developer resolves it in a worktree/);
  assert.doesNotMatch(r.out, /so this push resolves it/);
});

test("the tip contains the freshly fetched base → a FLAG, and the base's own commits are not judged", () => {
  git(CLONE, ["fetch", "-q", "origin", "main"]);
  git(CLONE, ["merge", "-q", "--no-edit", "origin/main"]);
  const r = pushCheck();
  assert.match(r.out, /mergeable=CONFLICTING[^\n]*already contains origin\/main, so this push resolves it/); // prettier-ignore
  assert.doesNotMatch(r.out, /#9/, "the base's commit (#9) is not this push's");
  assert.equal(r.status, 0, r.out);
});
