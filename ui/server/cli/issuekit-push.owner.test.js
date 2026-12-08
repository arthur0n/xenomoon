// push-check with `github.noAgentPush` (#140): it only reads, so it still runs; on a PASS the push
// it found is handed to the owner, not to the agent. A local bare repo is the remote; gh is a fake.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const CLI = fileURLToPath(new URL("./issuekit.js", import.meta.url));
const ROOT = realpathSync(mkdtempSync(path.join(os.tmpdir(), "ik-pushowner-")));
const CLONE = path.join(ROOT, "clone");
const BIN = path.join(ROOT, "bin");
const ENV = {
  ...process.env,
  PATH: `${BIN}${path.delimiter}${process.env.PATH}`,
  XENOMOON_GH_IDENTITY: "acme-bot", // the project server installed the block user (#140)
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
  assert.equal(spawnSync("git", args, { cwd, env: ENV }).status, 0, args.join(" "));
};
mkdirSync(BIN);
writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n");
chmodSync(path.join(BIN, "gh"), 0o755);
git(ROOT, ["init", "-q", "--bare", "-b", "main", "remote.git"]);
git(ROOT, ["clone", "-q", "remote.git", "clone"]);
git(CLONE, ["commit", "-q", "--allow-empty", "-m", "first"]);
git(CLONE, ["push", "-q", "-u", "origin", "main"]);
git(CLONE, ["commit", "-q", "--allow-empty", "-m", "second"]);
mkdirSync(path.join(CLONE, ".xenomoon"));
writeFileSync(path.join(CLONE, ".git", "info", "exclude"), ".xenomoon\n", { flag: "a" });

/** push-check in the clone with `noAgentPush` set to `on`. @param {boolean} on */
function pushCheck(on) {
  const github = { user: "acme-bot", commitEmail: "dev@example.invalid", noAgentPush: on };
  writeFileSync(path.join(CLONE, ".xenomoon", "settings.json"), JSON.stringify({ github }));
  const args = [CLI, "push-check", "--repo", "acme-co/acme-api"];
  return spawnSync(process.execPath, args, { cwd: CLONE, env: ENV, encoding: "utf8" });
}

test("push-check, flag on: still runs, and the push it found is the owner's, not the agent's", () => {
  const r = pushCheck(true);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^PASS ✓ — ready for the owner\. The push writes to the remote and is refused: `github\.noAgentPush` is true in .*settings\.json, so the owner pushes by hand\./m); // prettier-ignore
  assert.match(r.stdout, /^ {2}owner runs: git push origin main$/m);
  assert.doesNotMatch(r.stdout, /publish with exactly this/);
});

test("push-check, flag off: the PASS line hands the agent the push, as before", () => {
  const r = pushCheck(false);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^PASS ✓ — publish with exactly this, nothing chained:\n {2}git push origin main$/m); // prettier-ignore
});

test("push-check, flag on, nothing ahead: the plain PASS line, with no owner text", () => {
  git(CLONE, ["push", "-q", "origin", "main"]); // the owner pushed by hand
  const r = pushCheck(true);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^PASS — nothing to publish; report the receipt\.$/m);
  assert.doesNotMatch(r.stdout, /noAgentPush|owner runs/);
});
