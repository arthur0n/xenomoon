// push-check with issues in one repo and code in another (#140): the cited issue is read from the
// issues repo, the PR and CI runs from the code repo. The fake gh gives issue 5 a blocking label and
// a red run in the WRONG repo of each pair, so a read from the wrong repo turns PASS into STOP.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"; // prettier-ignore
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const CLI = fileURLToPath(new URL("./issuekit.js", import.meta.url));
const ROOT = realpathSync(mkdtempSync(path.join(os.tmpdir(), "ik-pushtwo-")));
const CLONE = path.join(ROOT, "clone");
const BIN = path.join(ROOT, "bin");
const LOG = path.join(ROOT, "gh.log");
const CODE = "acme-co/acme-api";
const ISSUES = "acme-co/acme-issues";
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
const OK = `{"labels":[{"name":"qa:verified"}],"comments":[],"body":"How far: go live"}`;
const BAD = `{"labels":[{"name":"qa:blocked"}],"comments":[],"body":"How far: pull request opened"}`;
mkdirSync(BIN);
writeFileSync(
  path.join(BIN, "gh"),
  `#!/bin/sh\necho "$*" >> "${LOG}"\ncase "$*" in\n` +
    `  "issue view 5 -R ${ISSUES} "*) echo '${OK}' ;;\n  "issue view 5 -R ${CODE} "*) echo '${BAD}' ;;\n` +
    `  "run list -R ${CODE} "*) echo '[{"status":"completed","conclusion":"success","workflowName":"ci","headSha":""}]' ;;\n` +
    `  "run list -R ${ISSUES} "*) echo '[{"status":"completed","conclusion":"failure","workflowName":"ci","headSha":""}]' ;;\n` +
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

/** push-check in the clone; `issuesRepo` null = no issuesRepo. Returns the run and the gh argv.
 * @param {string | null} issuesRepo */
function pushCheck(issuesRepo) {
  const github = { user: "acme-bot", commitEmail: "dev@example.invalid", ...(issuesRepo ? { issuesRepo } : {}) }; // prettier-ignore
  writeFileSync(path.join(CLONE, ".xenomoon", "settings.json"), JSON.stringify({ github }));
  rmSync(LOG, { force: true });
  const r = spawnSync(process.execPath, [CLI, "push-check"], { cwd: CLONE, env: ENV, encoding: "utf8" }); // prettier-ignore
  const gh = (existsSync(LOG) ? readFileSync(LOG, "utf8") : "").split("\n").filter((l) => l && !l.startsWith("auth ")); // prettier-ignore
  return { ...r, gh };
}

test("two repos: (issue 5) is read from the issues repo, PR and runs from the code repo; PASS", () => {
  git(CLONE, ["commit", "-q", "--allow-empty", "-m", "Add thing (issue 5)"]);
  const r = pushCheck(ISSUES);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.ok(
    r.gh.includes(`issue view 5 -R ${ISSUES} --json labels,comments,body`),
    r.gh.join("\n"),
  );
  assert.ok(r.gh.includes(`pr list -R ${CODE} --head main --state open --json number`), r.gh.join("\n")); // prettier-ignore
  assert.ok(
    r.gh.some((l) => l.startsWith(`run list -R ${CODE} --branch main`)),
    r.gh.join("\n"),
  );
  assert.match(r.stdout, /^# push-check main → origin\/main {2}\(repo acme-co\/acme-api, issues acme-co\/acme-issues\)$/m); // prettier-ignore
  assert.match(r.stdout, /^issue {6}#5: qa:verified/m);
  assert.match(r.stdout, /^PASS ✓/m);
});

test("two repos: a plain (#6) subject names the code repo's issue, so issue 6 is not read", () => {
  git(CLONE, ["commit", "-q", "--allow-empty", "-m", "Other thing (#6)"]);
  try {
    const r = pushCheck(ISSUES);
    assert.ok(!r.gh.some((l) => l.startsWith("issue view 6")), r.gh.join("\n"));
    assert.deepEqual(r.gh.filter((l) => l.startsWith("issue view")), [`issue view 5 -R ${ISSUES} --json labels,comments,body`]); // prettier-ignore
  } finally {
    git(CLONE, ["reset", "-q", "--hard", "HEAD~1"]);
  }
});

test("no issuesRepo: one repo for issue, PR and runs, the receipt names one repo, as before", () => {
  git(CLONE, ["commit", "-q", "--allow-empty", "-m", "Hash thing (#5)"]);
  const r = pushCheck(null);
  assert.deepEqual(r.gh.filter((l) => l.startsWith("issue view")), [`issue view 5 -R ${CODE} --json labels,comments,body`], "(#5) read, (issue 5) not"); // prettier-ignore
  assert.ok(r.gh.includes(`pr list -R ${CODE} --head main --state open --json number`), r.gh.join("\n")); // prettier-ignore
  assert.match(r.stdout, /^# push-check main → origin\/main {2}\(repo acme-co\/acme-api\)$/m);
});
