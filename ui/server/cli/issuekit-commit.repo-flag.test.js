// `--repo` in a two-repo project (#140), for commit, pr, push-check and new: the flag names the
// issues repo, the code repo or a third repo (`flagRepos`). A code verb (commit, pr, push-check)
// accepts only its code repo, keeps the issues repo and the `(issue N)` form, and refuses any other
// value before any git or gh call; `new` takes the flag as its issues repo. Fake gh logs its argv.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"; // prettier-ignore
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const CLI = fileURLToPath(new URL("./issuekit.js", import.meta.url));
const ROOT = realpathSync(mkdtempSync(path.join(os.tmpdir(), "ik-repoflag-")));
const CODE = "acme-co/acme-api";
const ISSUES = "acme-co/acme-issues";
const OTHER = "acme-co/acme-other";
const NAMES = /** @type {Record<string, string>} */ ({ [ISSUES]: "<issues>", [CODE]: "<code>", [OTHER]: "<other>" }); // prettier-ignore
const ENV = {
  ...process.env,
  PATH: `${path.join(ROOT, "bin")}${path.delimiter}${process.env.PATH}`,
  XENOMOON_GH_IDENTITY: "acme-bot", // the project server installed the block user (#140)
  HOME: path.join(ROOT, "home"),
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "Dev",
  GIT_AUTHOR_EMAIL: "dev@example.invalid",
  GIT_COMMITTER_NAME: "Dev",
  GIT_COMMITTER_EMAIL: "dev@example.invalid",
};
after(() => {
  rmSync(ROOT, { recursive: true, force: true });
});

/** Issue 5 exists in every repo, with the repo's own name as its title. @param {string} repo */
const issue = (repo) => JSON.stringify({ number: 5, title: `Title in ${path.basename(repo)}`, state: "OPEN", url: "u", body: "How far: go live", labels: [{ name: "x" }], comments: [] }); // prettier-ignore
mkdirSync(path.join(ROOT, "bin"), { recursive: true });
mkdirSync(path.join(ROOT, "home"));
writeFileSync(
  path.join(ROOT, "bin", "gh"),
  `#!/bin/sh\nprintf '%s\\n' "$*" | tr '\\n' ' ' | sed 's/ $//' >> "$FAKE_GH_LOG"; echo >> "$FAKE_GH_LOG"\ncase "$*" in\n` +
    [ISSUES, CODE, OTHER]
      .map((r) => `  "issue view 5 -R ${r} "*) echo '${issue(r)}' ;;\n`)
      .join("") +
    `  "search issues "*) echo '[]' ;;\n  "issue create "*) echo https://example.invalid/issues/9 ;;\n` +
    `  "pr create "*) echo https://example.invalid/pull/7 ;;\n  "pr list "*) echo '[]' ;;\n` +
    `  "run list "*) echo '[]' ;;\n  "api repos/"*"/compare/"*) echo 3 ;;\n` +
    `  "repo view --json"*) echo ${CODE} ;;\n  *) echo '{}' ;;\nesac\n`,
);
chmodSync(path.join(ROOT, "bin", "gh"), 0o755);

/** @param {string} cwd @param {string[]} args */
const git = (cwd, args) => {
  const r = spawnSync("git", args, { cwd, env: ENV, encoding: "utf8" });
  assert.equal(r.status, 0, `${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
};
git(ROOT, ["init", "-q", "--bare", "-b", "main", "remote.git"]);
git(ROOT, ["clone", "-q", "remote.git", "tpl"]);
const TPL = path.join(ROOT, "tpl");
git(TPL, ["commit", "-q", "--allow-empty", "-m", "first"]);
git(TPL, ["push", "-q", "-u", "origin", "main"]);
mkdirSync(path.join(TPL, ".xenomoon"));
writeFileSync(path.join(TPL, ".git", "info", "exclude"), ".xenomoon\n.issuekit.json\n", {
  flag: "a",
});
writeFileSync(path.join(TPL, ".issuekit.json"), JSON.stringify({ repo: CODE }));
const github = { user: "acme-bot", commitEmail: "dev@example.invalid", issuesRepo: ISSUES };
writeFileSync(path.join(TPL, ".xenomoon", "settings.json"), JSON.stringify({ github, waysOfWorking: { way: "pr-into-main", main: "main", goLive: "none" } })); // prettier-ignore

/** One gh argv line as `<role>: <call>`: the repo it names (`-R x`, `repos/x/…`) is `<issues>`,
 * `<code>` or `<other>`; the call is cut at its first flag. @param {string} line */
function keyOf(line) {
  const words = line.split(" ");
  const head = [];
  let repo = "";
  for (let i = 0; i < words.length; i++) {
    const w = words[i] ?? "";
    if (w === "-R") repo = words[++i] ?? "";
    else if (w.startsWith("-")) break;
    else head.push(w);
  }
  let named = repo;
  const call = head.join(" ").replace(/repos\/([^/\s]+\/[^/\s]+)/, (_m, /** @type {string} */ r) => ((named ||= r), `repos/${NAMES[r]}`)); // prettier-ignore
  return `${NAMES[named] ?? "none"}: ${call}`;
}

/** @typedef {{ status: number | null, out: string, err: string, keys: string[], calls: string[], subject: string, commits: number }} Seen */
/** Run `issuekit <args> --repo <repo>` in a private copy of the project, with a prep step.
 * @param {string} name @param {string[]} args @param {string} repo
 * @param {(dir: string) => void} [prep] @returns {Promise<Seen>} */
function seen(name, args, repo, prep) {
  const dir = path.join(ROOT, "rows", name, "repo");
  cpSync(TPL, dir, { recursive: true });
  prep?.(dir);
  const log = path.join(dir, "..", "gh.log");
  const commits = () => Number(git(dir, ["rev-list", "--count", "HEAD"]));
  const before = commits();
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [CLI, ...args, "--repo", repo], { cwd: dir, env: { ...ENV, FAKE_GH_LOG: log } }); // prettier-ignore
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += String(d)));
    child.stderr.on("data", (d) => (err += String(d)));
    child.on("close", (status) => {
      const calls = (existsSync(log) ? readFileSync(log, "utf8") : "").split("\n").filter((l) => l && !l.startsWith("auth ")); // prettier-ignore
      resolve({ status, out, err, calls, keys: [...new Set(calls.map(keyOf))].sort(), subject: git(dir, ["log", "-1", "--pretty=%s"]), commits: commits() - before }); // prettier-ignore
    });
    child.stdin.end();
  });
}

/** @param {string} dir */
const stage = (dir) => {
  writeFileSync(path.join(dir, "a.txt"), "a\n");
  git(dir, ["add", "a.txt"]);
};
/** @param {string} dir */
const twoCitations = (dir) => {
  git(dir, ["commit", "-q", "--allow-empty", "-m", "Hash thing (#5)"]);
  git(dir, ["commit", "-q", "--allow-empty", "-m", "Words thing (issue 5)"]);
};
const COMMIT = ["commit", "5", "-m", "fix: a thing", "--force", "--reason", "test run"];
const NEW = ["new", "--force", "--title", "A new thing", "--from-file", "in.json"];
/** @param {string} dir */
const intake = (dir) => {
  writeFileSync(path.join(dir, "in.json"), JSON.stringify({ whatHappened: "blank", steps: ["a", "b"] })); // prettier-ignore
};

/** @type {Record<string, Seen>} */
const R = {};
/** @type {Promise<void>} */
const ran = (async () => {
  /** @type {[string, string[], string, ((dir: string) => void)?][]} */
  const jobs = [];
  for (const [label, repo] of /** @type {const} */ ([
    ["issues", ISSUES],
    ["code", CODE],
    ["other", OTHER],
  ])) {
    // prettier-ignore
    jobs.push([`commit-${label}`, COMMIT, repo, stage]);
    jobs.push([`pr-${label}`, ["pr", "5"], repo]);
    jobs.push([`push-${label}`, ["push-check"], repo, twoCitations]);
    jobs.push([`new-${label}`, NEW, repo, intake]);
  }
  const all = await Promise.all(jobs.map(([n, a, r, p]) => seen(n, a, r, p)));
  jobs.forEach(([n], i) => {
    R[n] = /** @type {Seen} */ (all[i]);
  });
})();

/** The one refusal of a code verb's `--repo` (`flagRepos`). @param {string} verb */
const refusal = (verb) => `issuekit: this project keeps issues in ${ISSUES} and code in ${CODE}; --repo cannot move a ${verb}; drop the flag.\n`; // prettier-ignore

test("commit/pr/push-check --repo <issues repo> or <third repo>: refused before any git or gh call, HEAD unchanged", async () => {
  await ran;
  for (const [row, verb] of /** @type {[string, string][]} */ ([
    ["commit", "commit"],
    ["pr", "pr"],
    ["push", "push-check"],
  ]))
    for (const label of ["issues", "other"]) {
      const r = /** @type {Seen} */ (R[`${row}-${label}`]);
      assert.deepEqual([r.status, r.err, r.keys, r.commits], [1, refusal(verb), [], 0], `${row}-${label}`); // prettier-ignore
    }
});

test("commit --repo <code repo>: accepted; `(issue 5)` in the code history, the issues repo's issue 5 judged and labelled", async () => {
  // prettier-ignore
  await ran;
  const r = /** @type {Seen} */ (R["commit-code"]);
  assert.equal(r.status, 0, r.err);
  assert.equal(r.commits, 1);
  assert.equal(r.subject, "fix: a thing (issue 5)");
  assert.deepEqual(r.keys, ["<issues>: issue comment 5", "<issues>: issue edit 5", "<issues>: issue view 5", "<issues>: label list", "none: repo view"]); // prettier-ignore
});

test("pr --repo <code repo>: accepted; the issue is read in the issues repo, the PR opened in the code repo citing `(issue 5)`", async () => {
  // prettier-ignore
  await ran;
  const r = /** @type {Seen} */ (R["pr-code"]);
  assert.equal(r.status, 0, r.err);
  assert.deepEqual(r.keys, ["<code>: api repos/<code>/compare/main...fix/5-title-in-acme-issues", "<code>: pr create", "<issues>: issue view 5"]); // prettier-ignore
  const create = r.calls.find((c) => c.startsWith("pr create ")) ?? "";
  assert.match(create, /\(issue 5\)/);
  assert.doesNotMatch(create, /#5/);
});

test("push-check --repo <code repo>: accepted; only the `(issue 5)` commit is read, in the issues repo; PR and runs in the code repo", async () => {
  // prettier-ignore
  await ran;
  const r = /** @type {Seen} */ (R["push-code"]);
  assert.deepEqual(r.keys, ["<code>: pr list", "<code>: run list", "<issues>: issue view 5"], r.err); // prettier-ignore
});

test("new --repo X: an issues-only verb takes X as its issues repo: the issue is searched and created in X", async () => {
  // prettier-ignore
  await ran;
  for (const [label, name] of [
    ["issues", "<issues>"],
    ["code", "<code>"],
    ["other", "<other>"],
  ]) {
    const r = /** @type {Seen} */ (R[`new-${label}`]);
    assert.equal(r.status, 0, `${label}: ${r.err}`);
    assert.deepEqual(r.keys, [`${name}: issue create`, `${name}: search issues A new thing`], label); // prettier-ignore
  }
});
