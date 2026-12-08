// issuekit commit refuses a commit under the wrong identity BEFORE git runs (#140): the same rule
// as the git-identity hook, read from the folder's git config and the environment. In-process,
// temp git repo; the refusal comes before the staged check, so nothing is staged here.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"; // prettier-ignore
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { cmdCommit, assertCommitIdentity } from "./issuekit-commit.js";
import { readGitFacts, runGit } from "../../lib/git-identity.facts.js";
import { asProjectServer, startedOn } from "../core/gh-identity-test-support.js";

after(asProjectServer(undefined)); // puts back this run's marker; each settings write below sets it (#140)

/** Run `issuekit commit 7` in a temp repo whose git config says `email`, with or without the
 * project's `github` block. @param {string} email @param {boolean} block
 * @param {Record<string, string>} env */
function commitIn(email, block, env) {
  const repo = mkdtempSync(path.join(tmpdir(), "ik-id-"));
  const before = process.cwd();
  try {
    mkdirSync(path.join(repo, ".xenomoon"));
    const github = { user: "acme-bot", commitEmail: "dev@example.invalid" };
    writeFileSync(path.join(repo, ".xenomoon", "settings.json"), JSON.stringify(block ? { github } : {})); // prettier-ignore
    startedOn(path.join(repo, ".xenomoon", "settings.json")); // the server as started on it (#140)
    writeFileSync(path.join(repo, ".issuekit.json"), JSON.stringify({ repo: "acme-co/acme-api" }));
    for (const args of [
      ["init", "-q"],
      ["config", "user.email", email],
    ])
      spawnSync("git", args, { cwd: repo });
    process.chdir(repo);
    cmdCommit("7", { m: "fix: x" }, { folderRepo: () => ({ repo: "acme-co/acme-api", err: "" }), env }); // prettier-ignore
  } finally {
    process.chdir(before);
    rmSync(repo, { recursive: true, force: true });
  }
}

test("identity: a repo email that is not commitEmail is refused naming the email and the command", () => {
  assert.throws(
    () => {
      commitIn("other@example.invalid", true, {});
    },
    (/** @type {Error} */ e) =>
      /author email other@example\.invalid \(from user\.email in this repo's git config\), but this project commits as dev@example\.invalid/.test(e.message) && // prettier-ignore
      /git -C ".*ik-id-\w+" config user\.email dev@example\.invalid/.test(e.message) &&
      /Nothing was posted or committed/.test(e.message),
  );
});

test("identity: GIT_COMMITTER_EMAIL in the environment is refused even when the config is right", () => {
  assert.throws(() => {
    commitIn("dev@example.invalid", true, { GIT_COMMITTER_EMAIL: "bot@example.invalid" });
  }, /committer email bot@example\.invalid \(from the GIT_COMMITTER_EMAIL variable\)/);
});

test("identity: the right email passes on to the staged check; no github block checks nothing", () => {
  for (const [email, block] of /** @type {const} */ ([
    ["dev@example.invalid", true],
    ["other@example.invalid", false],
  ]))
    assert.throws(
      () => {
        commitIn(email, block, {});
      },
      /nothing staged/,
      `${email} ${block}`,
    );
});

// ── the table: which (repo config, GIT_AUTHOR_EMAIL, GIT_COMMITTER_EMAIL) a project with a `github`
// block may commit under, and the same rows with no block ────────────────────────────────────────
const WANT = "dev@example.invalid";
const BAD = "other@example.invalid";
const EMAILS = /** @type {Record<string, string | undefined>} */ ({ right: WANT, wrong: BAD, unset: undefined }); // prettier-ignore
const STATES = ["right", "wrong", "unset"];
const TMP = realpathSync(mkdtempSync(path.join(tmpdir(), "ik-idtable-")));
/** The host environment with no user or system git config but a repo's own. */
const ISOLATED = { ...process.env, HOME: TMP, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" }; // prettier-ignore
after(() => {
  rmSync(TMP, { recursive: true, force: true });
});
/** @param {string} cwd @param {string[]} args */
const gitIn = (cwd, args) => spawnSync("git", args, { cwd, env: ISOLATED, encoding: "utf8" });
/** Git's facts read with no global config, so an unset repo email is unset on every machine. @param {string} dir */
const isolatedFacts = (dir) => readGitFacts(dir, (f, a, o) => runGit(f, a, { ...o, env: ISOLATED })); // prettier-ignore

test("identity table: with a github block a commit passes only when author AND committer resolve to commitEmail; with no block every row passes", () => {
  // prettier-ignore
  for (const repoState of STATES) {
    const repo = path.join(TMP, `repo-${repoState}`);
    mkdirSync(repo);
    gitIn(repo, ["init", "-q"]);
    const email = EMAILS[repoState];
    if (email) gitIn(repo, ["config", "user.email", email]);
    for (const a of STATES)
      for (const c of STATES) {
        /** @type {Record<string, string>} */
        const env = {};
        if (EMAILS[a]) env.GIT_AUTHOR_EMAIL = String(EMAILS[a]);
        if (EMAILS[c]) env.GIT_COMMITTER_EMAIL = String(EMAILS[c]);
        // By hand: the author is GIT_AUTHOR_EMAIL, else user.email; the committer is GIT_COMMITTER_EMAIL,
        // else user.email. Nothing resolved at all is refused too (git itself would stop there).
        const author = a === "unset" ? repoState : a;
        const committer = c === "unset" ? repoState : c;
        const allowed = author === "right" && committer === "right";
        const row = `config ${repoState}, author ${a}, committer ${c}`;
        const block = { commitEmail: WANT };
        if (allowed) assert.doesNotThrow(() => { assertCommitIdentity(repo, block, env, isolatedFacts); }, row); // prettier-ignore
        else assert.throws(() => { assertCommitIdentity(repo, block, env, isolatedFacts); }, /Nothing was posted or committed/, row); // prettier-ignore
        assert.doesNotThrow(() => { assertCommitIdentity(repo, null, env, isolatedFacts); }, `no block, ${row}`); // prettier-ignore
      }
  }
});

// ── end to end: a refusal comes before any commit exists and before any gh write ─────────────────
const CLI = fileURLToPath(new URL("./issuekit.js", import.meta.url));
const FAKE_GH = `#!/bin/sh\nprintf '%s\\n' "$*" >> "$FAKE_GH_LOG"\ncase "$1 $2" in\n  "repo view") echo acme-co/acme-api ;;\n  "issue view") exit 1 ;;\nesac\nexit 0\n`; // prettier-ignore
mkdirSync(path.join(TMP, "bin"));
writeFileSync(path.join(TMP, "bin", "gh"), FAKE_GH);
chmodSync(path.join(TMP, "bin", "gh"), 0o755);
const TPL = path.join(TMP, "tpl");
mkdirSync(path.join(TPL, ".xenomoon"), { recursive: true });
gitIn(TPL, ["init", "-q", "-b", "main"]);
gitIn(TPL, ["config", "user.name", "Dev"]);
gitIn(TPL, ["config", "user.email", WANT]);
gitIn(TPL, ["commit", "-q", "--allow-empty", "-m", "first"]);
writeFileSync(path.join(TPL, ".git", "info", "exclude"), ".xenomoon\n.issuekit.json\n", {
  flag: "a",
});
writeFileSync(path.join(TPL, ".issuekit.json"), JSON.stringify({ repo: "acme-co/acme-api" }));

/** @typedef {{ status: number | null, err: string, added: number, ghWrites: string[], author: string }} Done */
/** One real `issuekit commit` in a private copy of the project. `repoEmail` overrides the repo's
 * user.email; `env` is added to the environment. @param {string} name @param {boolean} block
 * @param {{ repoEmail?: string, env?: Record<string, string>, extra?: string[] }} how @returns {Promise<Done>} */
function commitRow(name, block, { repoEmail, env = {}, extra = [] }) {
  const dir = path.join(TMP, "rows", name);
  cpSync(TPL, dir, { recursive: true });
  const github = { user: "acme-bot", commitEmail: WANT };
  writeFileSync(path.join(dir, ".xenomoon", "settings.json"), JSON.stringify(block ? { github } : {})); // prettier-ignore
  startedOn(path.join(dir, ".xenomoon", "settings.json")); // the server as started on it (#140)
  if (repoEmail) gitIn(dir, ["config", "user.email", repoEmail]);
  writeFileSync(path.join(dir, "a.txt"), "a\n");
  gitIn(dir, ["add", "a.txt"]);
  const count = () => Number(gitIn(dir, ["rev-list", "--count", "HEAD"]).stdout.trim());
  const before = count();
  const log = path.join(dir, "..", `${name}.log`);
  const args = [CLI, "commit", "7", "-m", "fix: x", "--force", "--reason", "test run", ...extra];
  const withBin = { ...ISOLATED, PATH: `${path.join(TMP, "bin")}${path.delimiter}${process.env.PATH}`, FAKE_GH_LOG: log, XENOMOON_GH_IDENTITY: "acme-bot", ...env }; // prettier-ignore
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, { cwd: dir, env: withBin });
    let err = "";
    child.stderr.on("data", (d) => (err += String(d)));
    child.stdout.resume();
    child.on("close", (status) => {
      const ghLog = existsSync(log) ? readFileSync(log, "utf8") : "";
      const author = gitIn(dir, ["log", "-1", "--pretty=%ae"]).stdout.trim();
      resolve({ status, err, added: count() - before, ghWrites: ghLog.split("\n").filter((l) => /^(issue (edit|comment)|api )/.test(l)), author }); // prettier-ignore
    });
    child.stdin.end();
  });
}

/** @param {Done | undefined} r */
function assertRefusedBeforeGit(r) {
  assert.notEqual(r?.status, 0);
  assert.match(String(r?.err), /this project commits as dev@example\.invalid/);
  assert.equal(r?.added, 0, "HEAD is unchanged");
  assert.deepEqual(r?.ghWrites, [], "no gh write was made");
}

test("identity end to end: a wrong identity is refused before git runs and before any gh write; the right one, or no block, commits", async () => {
  // prettier-ignore
  const [authorVar, committerVar, config, right, authorFlag, noBlock] = await Promise.all([
    commitRow("author-var", true, { env: { GIT_AUTHOR_EMAIL: BAD } }),
    commitRow("committer-var", true, { env: { GIT_COMMITTER_EMAIL: BAD } }),
    commitRow("config", true, { repoEmail: BAD }),
    commitRow("right", true, {}),
    commitRow("author-flag", true, { extra: ["--author", `Eve <${BAD}>`] }),
    commitRow("no-block", false, { env: { GIT_AUTHOR_EMAIL: BAD } }),
  ]);
  for (const r of [authorVar, committerVar, config]) assertRefusedBeforeGit(r);
  assert.equal(right?.status, 0, right?.err);
  assert.equal(right?.added, 1);
  assert.equal(right?.author, WANT);
  // `--author` is no flag of `issuekit commit`: it is ignored, so it cannot change who commits.
  assert.equal(authorFlag?.status, 0, authorFlag?.err);
  assert.equal(authorFlag?.author, WANT, "the commit is still made as commitEmail");
  // No `github` block: nothing is checked, the commit is made under whatever git says, as before.
  assert.equal(noBlock?.status, 0, noBlock?.err);
  assert.equal(noBlock?.author, BAD);
});

// ── #138: a hook between the split commits can change git's identity ─────────────────────────────
test("identity midway: a post-commit hook that changes user.email stops the next split commit, naming the kinds left", () => {
  const repo = mkdtempSync(path.join(tmpdir(), "ik-mid-"));
  const before = process.cwd();
  try {
    mkdirSync(path.join(repo, ".xenomoon"));
    const github = { user: "acme-bot", commitEmail: WANT };
    writeFileSync(path.join(repo, ".xenomoon", "settings.json"), JSON.stringify({ github }));
    startedOn(path.join(repo, ".xenomoon", "settings.json"));
    writeFileSync(path.join(repo, ".issuekit.json"), JSON.stringify({ repo: "acme-co/acme-api" }));
    for (const args of [
      ["init", "-q", "-b", "main"],
      ["config", "user.name", "Dev"],
      ["config", "user.email", WANT],
      ["config", "commit.gpgsign", "false"],
      ["config", "core.hooksPath", ".git/hooks"],
      ["commit", "-q", "--allow-empty", "-m", "first"],
    ])
      spawnSync("git", args, { cwd: repo });
    writeFileSync(path.join(repo, ".git", "info", "exclude"), ".xenomoon\n.issuekit.json\n", { flag: "a" }); // prettier-ignore
    const hook = path.join(repo, ".git", "hooks", "post-commit");
    writeFileSync(hook, `#!/bin/sh\ngit config user.email ${BAD}\n`);
    chmodSync(hook, 0o755);
    writeFileSync(path.join(repo, "a.js"), "a\n");
    writeFileSync(path.join(repo, "a.test.js"), "t\n");
    spawnSync("git", ["add", "a.js", "a.test.js"], { cwd: repo });
    process.chdir(repo);
    const deps = {
      folderRepo: () => ({ repo: "acme-co/acme-api", err: "" }),
      askGate: () => ({ decision: "allow", reason: "" }),
      gh: () => ({ status: 0, out: "", err: "" }),
      env: {},
    };
    assert.throws(
      () => {
        cmdCommit("7", { m: "fix: x" }, /** @type {any} */ (deps));
      },
      (/** @type {Error} */ e) =>
        new RegExp(`author email ${BAD.replace(/\./g, "\\.")}`).test(e.message) &&
        /committed: code \w+/.test(e.message) &&
        /left: tests — staged again/.test(e.message) &&
        !/Nothing was posted or committed/.test(e.message),
    );
    const log = spawnSync("git", ["log", "--pretty=%s"], { cwd: repo, encoding: "utf8" }).stdout;
    assert.deepEqual(log.trim().split("\n"), ["fix: x (#7)", "first"]);
    const staged = spawnSync("git", ["diff", "--cached", "--name-only"], { cwd: repo, encoding: "utf8" }).stdout; // prettier-ignore
    assert.equal(staged.trim(), "a.test.js");
  } finally {
    process.chdir(before);
    rmSync(repo, { recursive: true, force: true });
  }
});
