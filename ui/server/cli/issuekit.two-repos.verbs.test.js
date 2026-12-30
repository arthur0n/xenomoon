// Every issuekit verb in a two-repo project (#140): which repo each gh call names. One fixture, a
// fake gh on PATH that logs its argv and answers issue 5 in BOTH repos with a different title,
// state and labels. Each row states, by hand, the set of calls its verb may make and the repo
// each belongs to: issue reads, writes, labels and comments go to the issues repo; branches, pull
// requests, checks, merges and repo settings go to the code repo.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs"; // prettier-ignore
import path from "node:path";
import { fileURLToPath } from "node:url";
import { testTempDir } from "../../lib/test-temp-dir.js";
import { formatReviewReceipt } from "../../lib/merge-decision.js";

const CLI = fileURLToPath(new URL("./issuekit.js", import.meta.url));
const ROOT = realpathSync(testTempDir("ik-verbs-"));
const CODE = "acme-co/acme-api";
const ISSUES = "acme-co/acme-issues";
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

const ISSUE = (/** @type {string} */ t, /** @type {string} */ s, /** @type {string} */ l) =>
  JSON.stringify({ number: 5, title: t, state: s, url: "https://example.invalid/5", body: "How far: go live", labels: [{ name: l }], comments: [] }); // prettier-ignore
/** The PR's head commit and the Codex review receipt for it, which `pr merge` needs (merge-decision). */
const HEAD = "e".repeat(40);
const RECEIPT = formatReviewReceipt({ sha: HEAD, verdict: "pass", counts: { p0: 0, p1: 0, p2: 0, p3: 0 } }); // prettier-ignore
const PR = JSON.stringify({ title: "Add thing (issue 5)", body: "Refs (issue 5) — deploy-gated", baseRefName: "main", state: "OPEN", mergeable: "MERGEABLE", statusCheckRollup: [], headRefOid: HEAD, comments: [{ body: RECEIPT }] }); // prettier-ignore
/** The tip commit of main the fake answers; the deploy run row carries it (deploy-check reads
 * the tip, then the runs of that commit). */
const TIP = "d".repeat(40);
const COMMITS = JSON.stringify({ total_commits: 1, commits: [{ commit: { message: "Add thing (issue 5)" } }] }); // prettier-ignore
mkdirSync(path.join(ROOT, "bin"), { recursive: true });
mkdirSync(path.join(ROOT, "home"));
writeFileSync(
  path.join(ROOT, "bin", "gh"),
  `#!/bin/sh\nprintf '%s\\n' "$*" | tr '\\n' ' ' | sed 's/ $//' >> "$FAKE_GH_LOG"; echo >> "$FAKE_GH_LOG"\ncase "$*" in\n` +
    `  "label list "*) echo '[{"name":"committed"},{"name":"fixed-pending-deploy"},{"name":"needs-deploy"}]' ;;\n` +
    `  "search issues "*) echo '[{"number":5,"title":"hit","state":"OPEN","url":"u","labels":[]}]' ;;\n` +
    `  "issue view 5 -R ${ISSUES} "*) echo '${ISSUE("Tracker title", "OPEN", "tracker-label")}' ;;\n` +
    `  "issue view 5 -R ${CODE} "*) echo '${ISSUE("Code title", "CLOSED", "code-label")}' ;;\n` +
    `  "issue create "*) echo https://example.invalid/issues/9 ;;\n` +
    `  "pr view 7 "*) printf '%s\\n' '${PR}' ;;\n  "pr create "*) echo https://example.invalid/pull/7 ;;\n` +
    `  "pr list "*) echo '[]' ;;\n  "run list "*) echo '[{"status":"completed","conclusion":"success","headSha":"${TIP}","workflowName":"ci","displayTitle":"d","updatedAt":"t"}]' ;;\n` +
    `  "api repos/"*"/commits/"*) echo ${TIP} ;;\n` +
    `  "api repos/"*"/pulls/"*"/commits "*) ;;\n` + // #236: a PR with no base commits
    `  "api repos/"*"/labels/run-tests") echo 'gh: Not Found (HTTP 404)' >&2; exit 1 ;;\n` + // #256: tests not held
    `  "api -X POST repos/"*"/comments "*) echo '{"id":123}' ;;\n` +
    `  "api repos/"*"/git/ref/heads/"*) echo abcdef1234567 ;;\n` +
    `  "api repos/"*"/compare/main...develop") echo '${COMMITS}' ;;\n` +
    `  "api repos/"*"/compare/"*) echo 3 ;;\n  "api repos/"*"/merges "*) echo '{"sha":"1234567890"}' ;;\n` +
    `  "api repos/${CODE} "*) echo true ;;\n  "repo view --json"*) echo ${CODE} ;;\n  "repo view "*) echo main ;;\n` +
    `  *) echo '{}' ;;\nesac\n`,
);
chmodSync(path.join(ROOT, "bin", "gh"), 0o755);

/** @param {string} cwd @param {string[]} args */
const git = (cwd, args) => {
  const r = spawnSync("git", args, { cwd, env: ENV, encoding: "utf8" });
  assert.equal(r.status, 0, `${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
};

/** The template project: a clone of a local bare "origin" with one commit on main, the
 * settings' `github` block with `issuesRepo`, and `.issuekit.json` naming the code repo. */
function template() {
  git(ROOT, ["init", "-q", "--bare", "-b", "main", "remote.git"]);
  const dir = path.join(ROOT, "tpl");
  git(ROOT, ["clone", "-q", "remote.git", "tpl"]);
  // origin reads as the code repo (promote checks it, #236), git reaches the bare repo.
  git(dir, ["config", `url.${path.join(ROOT, "remote.git")}.insteadOf`, `https://github.com/${CODE}.git`]); // prettier-ignore
  git(dir, ["remote", "set-url", "origin", `https://github.com/${CODE}.git`]);
  git(dir, ["commit", "-q", "--allow-empty", "-m", "first"]);
  git(dir, ["push", "-q", "-u", "origin", "main"]);
  mkdirSync(path.join(dir, ".xenomoon"));
  writeFileSync(path.join(dir, ".git", "info", "exclude"), ".xenomoon\n.issuekit.json\n", { flag: "a" }); // prettier-ignore
  writeFileSync(path.join(dir, ".issuekit.json"), JSON.stringify({ repo: CODE }));
  return dir;
}
const TPL = template();

/** A private copy of the template project (rows run in parallel and write into their folder);
 * `develop` makes it a pr-into-develop project. @param {string} name @param {boolean} [develop] */
function copyProject(name, develop = false) {
  const dir = path.join(ROOT, "rows", name, "repo");
  cpSync(TPL, dir, { recursive: true });
  const github = { user: "acme-bot", commitEmail: "dev@example.invalid", issuesRepo: ISSUES };
  const ways = develop ? { way: "pr-into-develop", main: "main", develop: "develop", goLive: "none" } : { way: "pr-into-main", main: "main", goLive: "none" }; // prettier-ignore
  writeFileSync(path.join(dir, ".xenomoon", "settings.json"), JSON.stringify({ github, waysOfWorking: ways })); // prettier-ignore
  return dir;
}

/** `<role>: <call>` for one gh argv line: the repo the call names (`-R x`, `repos/x/…`) becomes
 * `<issues>` / `<code>` / `<other>`, and the call is cut at its first flag. @param {string} line */
function keyOf(line) {
  const words = line.split(" ");
  const head = [];
  let repo = "";
  for (let i = 0; i < words.length; i++) {
    const w = words[i] ?? "";
    if (w === "-R") repo = words[++i] ?? "";
    else if (w === "-X") head.push(`-X ${words[++i] ?? ""}`);
    else if (w.startsWith("-")) break;
    else head.push(w);
  }
  const call = head.join(" ").replace(/^(label create) \S+$/, "$1");
  const named = repo || (/repos\/([^/\s]+\/[^/\s]+)/.exec(call)?.[1] ?? "");
  const nameOf = (/** @type {string} */ r) => (r === ISSUES ? "<issues>" : r === CODE ? "<code>" : "<other>"); // prettier-ignore
  const where = call.includes(ISSUES) || repo === ISSUES ? "issues" : call.includes(CODE) || repo === CODE ? "code" : "none"; // prettier-ignore
  return `${where}: ${call.replace(/repos\/[^/\s]+\/[^/\s]+/, `repos/${nameOf(named)}`)}`;
}

/** @typedef {{ status: number | null, out: string, err: string, calls: string[] }} Ran */
/** @param {string} cwd @param {string[]} args @param {string} log @returns {Promise<Ran>} */
function runIssuekit(cwd, args, log) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [CLI, ...args], {
      cwd,
      env: { ...ENV, FAKE_GH_LOG: log },
    });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += String(d)));
    child.stderr.on("data", (d) => (err += String(d)));
    child.on("close", (status) => {
      const calls = (existsSync(log) ? readFileSync(log, "utf8") : "").split("\n").filter((l) => l && !l.startsWith("auth ")); // prettier-ignore
      resolve({ status, out, err, calls });
    });
    child.stdin.end();
  });
}

/** @typedef {{ name: string, args: string[], expect: string[], stdin?: string, develop?: boolean,
 *   prep?: (dir: string) => string[], out?: RegExp }} Row */
const FIELDS = JSON.stringify({ hypothesis: "h", approach: "a", conclusion: "c" });
/** Prep: branch `name` on the local clone and on origin, one commit `subject` on it, HEAD back on
 * main. @param {string} name @param {string} [subject] */
const topic =
  (name, subject = "topic work") =>
  (/** @type {string} */ dir) => {
    git(dir, ["switch", "-q", "-c", name]);
    git(dir, ["commit", "-q", "--allow-empty", "-m", subject]);
    git(dir, ["push", "-q", "origin", name]);
    git(dir, ["switch", "-q", "main"]);
    return [];
  };
/** @param {string} dir @returns {string[]} */
function cited(dir) {
  git(dir, ["commit", "-q", "--allow-empty", "-m", "Add thing (issue 5)"]);
  return [];
}
/** @param {string} dir @returns {string[]} */
function staged(dir) {
  writeFileSync(path.join(dir, "a.txt"), "a\n");
  git(dir, ["add", "a.txt"]);
  return [];
}
const VIEW = "issues: issue view 5";
const COMMENT = "issues: api -X POST repos/<issues>/issues/5/comments";
const LABELS = ["issues: label list", "issues: label create"];
const PR_VIEW = "code: pr view 7";
const API = "code: api repos/<code>";
/** The verbs the dispatch holds, each with the calls it may make: issue reads, writes, labels and
 * comments on the ISSUES repo; branches, pull requests, checks, merges and settings on the CODE repo.
 * @type {Row[]} */
const ROWS = [
  { name: "init", args: ["init"], expect: LABELS },
  { name: "labels-init", args: ["labels-init"], expect: LABELS },
  { name: "search", args: ["search", "boom"], expect: [VIEW, "issues: search issues boom"], out: /#5 \[OPEN\] Tracker title/ }, // prettier-ignore
  { name: "show", args: ["show", "5"], expect: [VIEW], out: /#5 \[OPEN\] Tracker title/ },
  { name: "show digest", args: ["show", "5", "--digest"], expect: [VIEW], out: /Tracker title|tracker-label/ }, // prettier-ignore
  { name: "attempt", args: ["attempt", "5", "--result", "failed", "--from-file", "in.json"], stdin: FIELDS, expect: [VIEW, COMMENT, "issues: issue edit 5"] }, // prettier-ignore
  { name: "resolve", args: ["resolve", "5", "--cause", "c", "--fix", "f", "--close"], expect: [VIEW, COMMENT, "issues: issue edit 5", "issues: issue close 5"] }, // prettier-ignore
  { name: "record", args: ["record", "5", "--kind", "waiting", "--from-file", "in.json"], stdin: JSON.stringify({ state: "waiting for the owner", decision: "A or B" }), expect: [COMMENT] }, // prettier-ignore
  // #332: the missing intake label is ensured where the issue is filed, the issues repo.
  { name: "new", args: ["new", "--force", "--title", "A new thing", "--from-file", "in.json", "--label", "feedback"], stdin: JSON.stringify({ whatHappened: "blank", steps: ["a", "b"] }), expect: ["issues: search issues A new thing", ...LABELS, "issues: issue create"] }, // prettier-ignore
  { name: "patch", args: ["patch", "5", "--add-label", "x"], expect: ["issues: issue edit 5"] },
  { name: "patch design", args: ["patch", "5", "--add-label", "design"], expect: [...LABELS, "issues: issue edit 5"] }, // prettier-ignore
  { name: "close", args: ["close", "5"], expect: ["issues: issue close 5"] },
  { name: "branch", args: ["branch", "5"], expect: [VIEW, `${API}/git/ref/heads/main`, `${API}/git/refs`], out: /fix\/5-tracker-title/ }, // prettier-ignore
  { name: "branch sync", args: ["branch", "sync", "topic-sync"], prep: topic("topic-sync"), expect: [] }, // prettier-ignore
  { name: "branch contained", args: ["branch", "contained", "topic-contained"], prep: topic("topic-contained"), expect: [] }, // prettier-ignore
  { name: "cleanup", args: ["cleanup"], expect: [API] },
  { name: "worktree", args: ["worktree", "5"], expect: [VIEW], out: /fix\/5-tracker-title/ },
  { name: "pr", args: ["pr", "5"], expect: [VIEW, `${API}/compare/main...fix/5-tracker-title`, "code: pr create"] }, // prettier-ignore
  { name: "pr update", args: ["pr", "update", "7"], expect: ["code: pr update-branch 7"] },
  { name: "pr retarget", args: ["pr", "retarget", "7", "--base", "main"], expect: ["code: pr edit 7"] }, // prettier-ignore
  { name: "pr merge", args: ["pr", "merge", "7"], expect: [PR_VIEW, VIEW, `${API}/labels/run-tests`, `${API}/pulls/7/commits`, "code: pr merge 7"] }, // prettier-ignore
  { name: "pr merge when-green", args: ["pr", "merge", "7", "--when-green"], expect: [PR_VIEW, VIEW, `${API}/labels/run-tests`, `${API}/pulls/7/commits`, "code: pr merge 7"] }, // prettier-ignore
  { name: "promote", args: ["promote"], develop: true, prep: topic("develop", "Add thing (issue 5)"), expect: [VIEW, `${API}/merges`] }, // prettier-ignore
  { name: "deploy-check", args: ["deploy-check", "--workflow", "deploy.yml", "--branch", "main"], expect: [`${API}/commits/main`, "code: run list"] }, // prettier-ignore
  { name: "push-check", args: ["push-check"], prep: cited, expect: [VIEW, "code: pr list", "code: run list"] }, // prettier-ignore
  { name: "commit", args: ["commit", "5", "-m", "fix: a thing", "--force", "--reason", "test run"], prep: staged, expect: [VIEW, "issues: issue comment 5", "issues: issue edit 5", "issues: label list", "none: repo view"] }, // prettier-ignore
  { name: "fingerprint", args: ["fingerprint"], expect: [] },
];
/** Not driven: `framework-fix` works on the framework checkout this script lives in, never on the
 * project (its own `pr list` / `pr create` name that checkout's repo). `checkout` is no verb: it is
 * the library `issuekit-checkout.js`, reached only through push-check and cleanup. */

test("every verb, two repos: each gh call lands in the repo its kind belongs to", async () => {
  const results = await Promise.all(
    ROWS.map(async (row) => {
      const dir = copyProject(row.name.replace(/\W+/g, "-"), row.develop);
      const extra = row.prep ? row.prep(dir) : [];
      if (row.stdin) writeFileSync(path.join(dir, "in.json"), row.stdin);
      const log = path.join(dir, "..", "gh.log");
      return { row, ...(await runIssuekit(dir, [...row.args, ...extra], log)) };
    }),
  );
  // Every row is judged, so one report names every verb that called the wrong repo.
  const wrong = results.flatMap((r) => {
    const got = [...new Set(r.calls.map(keyOf))].sort();
    const want = [...r.row.expect].sort();
    const missing =
      r.row.out && !r.row.out.test(r.out) ? [`output lacks ${String(r.row.out)}`] : [];
    const exit = r.status === 0 ? [] : [`exit ${r.status}: ${r.err}`];
    const calls = got.join("|") === want.join("|") ? [] : [`calls ${got.join(" | ")} (want ${want.join(" | ")})`]; // prettier-ignore
    return [...calls, ...missing, ...exit].map((why) => `${r.row.name}: ${why}`);
  });
  assert.deepEqual(wrong, []);
});
