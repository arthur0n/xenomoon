// push-check on an issue branch with NO open pull request (#180): after the base is merged in, the
// range is the branch's own commits plus the merge commit; an unreadable PR read is a STOP with no
// range; the dev, prod and other branches keep today's base. Real temp git repos and a fake gh.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { issueBranchBase, readOpenPr } from "./issuekit-push.js";

const CLI = fileURLToPath(new URL("./issuekit.js", import.meta.url));
const ROOT = realpathSync(mkdtempSync(path.join(os.tmpdir(), "ik-pushbase-")));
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
// Issue 1 (this branch's) is green; issue 9 (a commit of the base) carries review:changes, so
// judging the base's commits as this push's turns the verdict into a STOP.
const OK = `{"labels":[{"name":"qa:verified"}],"comments":[],"body":"How far: go live"}`;
const BAD = `{"labels":[{"name":"review:changes"}],"comments":[],"body":"How far: go live"}`;
mkdirSync(BIN);
// GH_PR=fail: `gh pr list` exits 1; otherwise it answers "no open pull request".
writeFileSync(
  path.join(BIN, "gh"),
  `#!/bin/sh\ncase "$*" in\n` +
    `  "pr list "*) if [ "$GH_PR" = fail ]; then echo 'gh: HTTP 502' >&2; exit 1; fi; echo '[]' ;;\n` +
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
writeFileSync(
  path.join(CLONE, ".xenomoon", "settings.json"),
  JSON.stringify({
    github: { user: "acme-bot", commitEmail: "dev@example.invalid" },
    waysOfWorking: { way: "pr-into-main", main: "main", goLive: "ci" },
  }),
);
git(CLONE, ["switch", "-q", "-c", BRANCH]);
git(CLONE, ["commit", "-q", "--allow-empty", "-m", "Fix thing (#1)"]);
git(CLONE, ["push", "-q", "-u", "origin", BRANCH]);
git(CLONE, ["commit", "-q", "--allow-empty", "-m", "More of the fix (#1)"]);
// The base moves on with another issue's work; the branch merges it in, with no pull request.
git(ROOT, ["clone", "-q", "remote.git", "other"]);
git(OTHER, ["commit", "-q", "--allow-empty", "-m", "Other issue's work (#9)"]);
git(OTHER, ["push", "-q", "origin", "main"]);
git(CLONE, ["fetch", "-q", "origin", "main"]);
git(CLONE, ["merge", "-q", "--no-ff", "--no-edit", "origin/main"]);

/** push-check in the clone; `out` is stdout and stderr together. @param {string} [mode] */
function pushCheck(mode = "") {
  const env = { ...ENV, GH_PR: mode };
  const r = spawnSync(process.execPath, [CLI, "push-check"], { cwd: CLONE, env, encoding: "utf8" }); // prettier-ignore
  return { status: r.status, out: r.stdout + r.stderr };
}

test("no open PR, base merged in citing an issue with review:changes → no STOP, range = own + merge commit", () => {
  const r = pushCheck();
  assert.match(r.out, /publishes {2}\S+ — 2 commit\(s\):/);
  assert.match(r.out, /More of the fix \(#1\)/);
  assert.match(r.out, /Merge remote-tracking branch 'origin\/main' into fix\/1-thing/);
  assert.doesNotMatch(r.out, /#9/, "the base's commit (#9) is not this push's");
  assert.equal(r.status, 0, r.out);
});

test("gh pr list fails → STOP, and no range is listed", () => {
  const r = pushCheck("fail");
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /cannot list the commits[^\n]*open pull request of fix\/1-thing could not be read[^\n]*HTTP 502/); // prettier-ignore
  assert.match(r.out, /publishes {2}nothing/);
});

/** @param {number} status @param {string} out */
const ghSays = (status, out) => () => ({ status, out, err: status ? "boom" : "" });

test("readOpenPr: open with its number, none, and unreadable on a failed or malformed read", () => {
  assert.deepEqual(readOpenPr("o/r", "b", ghSays(0, '[{"number":7}]')), { state: "open", pr: 7 });
  assert.deepEqual(readOpenPr("o/r", "b", ghSays(0, "[]")), { state: "none" });
  for (const [status, out] of /** @type {const} */ ([
    [1, "[]"],
    [0, ""],
    [0, "{}"],
    [0, "oops"],
    [0, '[{"n":1}]'],
  ]))
    // prettier-ignore
    assert.equal(readOpenPr("o/r", "b", ghSays(status, out)).state, "unreadable", `${status} ${out}`);
});

const DEV = { model: /** @type {const} */ ("pr-into-develop"), prod: "main", dev: "develop", worktrees: true }; // prettier-ignore

test("issueBranchBase: the dev, the prod and any other branch keep today's base", () => {
  const none = /** @type {const} */ ({ state: "none" });
  assert.equal(issueBranchBase(none, "fix/1-thing", DEV), "develop", "control: an issue branch");
  assert.equal(issueBranchBase(none, "develop", DEV), undefined, "dev");
  assert.equal(issueBranchBase(none, "main", DEV), undefined, "prod");
  // dev and prod named like issue branches still keep their base.
  const odd = { ...DEV, dev: "team/2-dev", prod: "team/3-prod" };
  assert.equal(issueBranchBase(none, "team/2-dev", odd), undefined, "dev, issue-shaped");
  assert.equal(issueBranchBase(none, "team/3-prod", odd), undefined, "prod, issue-shaped");
  assert.equal(issueBranchBase(none, "work-x", DEV), undefined, "not an issue branch");
  assert.equal(issueBranchBase(none, "fix/1-thing", null), undefined, "no way of working");
  assert.equal(
    issueBranchBase({ state: "open", pr: 7 }, "fix/1-thing", DEV),
    undefined,
    "an open PR",
  );
  assert.equal(issueBranchBase({ state: "unreadable", reason: "x" }, "fix/1-thing", DEV), undefined); // prettier-ignore
});

// Last: it deletes the remote's main, so the base fetch fails while the stale origin/main stays.
test("base fetch fails → STOP, no range listed (the stale base leaves nothing out)", () => {
  git(path.join(ROOT, "remote.git"), ["update-ref", "-d", "refs/heads/main"]);
  const r = pushCheck();
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /cannot list the commits[^\n]*the base origin\/main of fix\/1-thing could not be fetched/); // prettier-ignore
  assert.match(r.out, /publishes {2}nothing/);
});
