// #140: Pulse reads issues from the settings' issues repo (`-R`) and PRs from the code repo.
// Every git/gh call goes through the fake runner; nothing is spawned.
import { test, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { asProjectServer } from "../../core/gh-identity-test-support.js";

after(asProjectServer("octo-cat")); // the project server installed the block user (#140)

// config.js fixes PROJECT_DIR at import time from GAME_DIR: point it at a scratch project first.
const dir = mkdtempSync(path.join(tmpdir(), "pulse-issues-repo-"));
mkdirSync(path.join(dir, ".xenomoon"));
process.env.GAME_DIR = dir;
process.env.XENOMOON_DOMAIN ??= "webapp"; // config.js needs a domain; the scratch dir has none
const { runChecks } = await import("./pulse-checks.js");

const SETTINGS = path.join(dir, ".xenomoon", "settings.json");
const MANIFEST = path.join(dir, ".xenomoon", "workspace.json");
const PR_ARGV = [
  ...["pr", "list", "--state", "open", "--limit", "30", "--json"],
  "number,title,mergeable,statusCheckRollup,isDraft,updatedAt",
];
const ISSUE_ARGV = [
  ...["issue", "list", "--state", "open", "--limit", "40", "--json", "number,title,labels"],
];
const WAITING = JSON.stringify([
  { number: 7, title: "Pick a color", labels: [{ name: "needs-input" }] },
]);

/** @param {object | null} github */
const writeSettings = (github) => {
  writeFileSync(SETTINGS, JSON.stringify(github === null ? {} : { github }));
};
const block = { user: "octo-cat", commitEmail: "dev@example.invalid" };

/** A fake runner: `origin` says whether `git remote get-url origin` answers. Records gh argv. */
function fake(origin = true) {
  /** @type {string[][]} */
  const gh = [];
  /** @param {string} bin @param {string[]} args */
  const run = async (bin, args) => {
    if (bin === "gh") {
      gh.push(args);
      if (args[0] === "auth") return { stdout: "" };
      return { stdout: args[0] === "issue" ? WAITING : "[]" };
    }
    if (args[0] === "remote") {
      if (origin) return { stdout: "git@github.com:acme-co/acme-api.git\n" };
      throw Object.assign(new Error("not a git repository"), { code: 128 });
    }
    return { stdout: "" }; // for-each-ref, worktree list: nothing unlanded
  };
  return { run, gh };
}

afterEach(() => {
  rmSync(MANIFEST, { force: true });
});
after(() => {
  rmSync(dir, { recursive: true, force: true });
});

test("no issuesRepo: the issue and PR argv are today's, no -R", async () => {
  writeSettings(block);
  const f = fake();
  const r = await runChecks("project", { run: f.run });
  assert.deepEqual(f.gh, [["auth", "status"], PR_ARGV, ISSUE_ARGV]);
  assert.equal(r.error, null);
  assert.ok(r.items.some((i) => i.id === "issue:7:awaiting-human"));
});

test("issuesRepo: the issue list carries -R, the PR list stays on the code repo", async () => {
  writeSettings({ ...block, issuesRepo: "acme-co/acme-issues" });
  const f = fake();
  await runChecks("project", { run: f.run });
  assert.deepEqual(f.gh, [
    ["auth", "status"],
    PR_ARGV,
    [...ISSUE_ARGV, "-R", "acme-co/acme-issues"],
  ]);
});

test("workspace parent with issuesRepo: issues swept by -R, PRs still not swept", async () => {
  writeSettings({ ...block, issuesRepo: "acme-co/acme-issues" });
  const repos = [
    { name: "acme-api", path: "acme-api", remote: "git@github.com:acme-co/acme-api.git" },
  ];
  writeFileSync(MANIFEST, JSON.stringify({ version: 1, repos }));
  const f = fake(false);
  const r = await runChecks("project", { run: f.run });
  assert.deepEqual(f.gh, [
    ["auth", "status"],
    [...ISSUE_ARGV, "-R", "acme-co/acme-issues"],
  ]);
  assert.ok(r.items.some((i) => i.id === "issue:7:awaiting-human"));
  assert.match(r.error ?? "", /workspace parent \(1 repos\): open-PR checks are not swept/);
});

test("block added after start (no marker): zero runner calls to gh, error names user + restart", async () => {
  writeSettings({ ...block, issuesRepo: "acme-co/acme-issues" });
  const restore = asProjectServer(undefined);
  try {
    const f = fake();
    const r = await runChecks("project", { run: f.run });
    assert.deepEqual(f.gh, []);
    assert.equal(r.degraded, true);
    assert.match(r.error ?? "", /GitHub checks skipped: .*octo-cat.*restart the project server/);
  } finally {
    restore();
  }
});

test("block names another user than the marker: zero gh calls, error names both + restart", async () => {
  writeSettings({ ...block, user: "other-cat" });
  const f = fake();
  const r = await runChecks("project", { run: f.run });
  assert.deepEqual(f.gh, []);
  assert.match(
    r.error ?? "",
    /GitHub checks skipped: .*octo-cat to other-cat.*restart the project server/,
  );
});

test("no block, no marker: the reads run with no -R, as today", async () => {
  writeSettings(null);
  const restore = asProjectServer(undefined);
  try {
    const f = fake();
    const r = await runChecks("project", { run: f.run });
    assert.deepEqual(f.gh, [["auth", "status"], PR_ARGV, ISSUE_ARGV]);
    assert.equal(r.error, null);
  } finally {
    restore();
  }
});

test("unreadable github block: issue check fails naming the settings file, never lists", async () => {
  writeSettings({ ...block, issuesRepo: "not a repo" });
  const f = fake();
  const r = await runChecks("project", { run: f.run });
  assert.deepEqual(f.gh, [["auth", "status"], PR_ARGV]);
  assert.equal(r.degraded, true);
  // The file as its real path (tmpdir may sit behind a symlink, e.g. /var -> /private/var).
  const named = path.join(realpathSync(dir), ".xenomoon", "settings.json");
  assert.ok((r.error ?? "").includes(`issue check: ${named}`), r.error ?? "");
});
