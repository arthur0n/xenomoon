// `issuekit record --kind qa|review` names the code repo it judged (#198 slice 2): a workspace of
// two repos (alpha-app holds the issues, alpha-site its own `.issuekit.json` and a linked issue
// worktree), the parent needing `--child`, a one-repo project, and `codeRepoOf` reading it back.
// Real git in a tmp folder; a fake gh answers every write.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { cmdRecord, recordCodeRepo } from "./issuekit-record.js";
import { parseObject } from "./issuekit-lib.js";
import { renderRecord, checkRecord } from "../../lib/issue-kinds.js";
import { codeRepoOf } from "../../lib/issue-kinds.gate.js";
import { asProjectServer } from "../core/gh-identity-test-support.js";

after(asProjectServer("acme-bot")); // the project server installed the block user (#140)

const ROOT = realpathSync(mkdtempSync(path.join(tmpdir(), "ik-stamp-")));
after(() => {
  rmSync(ROOT, { recursive: true, force: true });
});

const WS = path.join(ROOT, "ws");
const APP = path.join(WS, "alpha-app");
const SITE = path.join(WS, "alpha-site");
const WT = path.join(WS, "alpha-site-7");
const ONE = path.join(ROOT, "one");
const remote = (/** @type {string} */ n) => `git@github.com:acme-co/${n}.git`;
// alpha-site's list entry has no remote, so its own .issuekit.json names it (#279 order).
const repos = ["alpha-app", "alpha-site"].map((n) => ({ name: n, path: n, remote: n === "alpha-site" ? "" : remote(n) })); // prettier-ignore
const github = { user: "acme-bot", commitEmail: "dev@example.invalid", issuesRepo: "acme-co/alpha-app" }; // prettier-ignore
mkdirSync(path.join(WS, ".xenomoon"), { recursive: true });
writeFileSync(path.join(WS, ".xenomoon", "workspace.json"), JSON.stringify({ version: 1, repos }));
writeFileSync(path.join(WS, ".xenomoon", "settings.json"), JSON.stringify({ github }));
writeFileSync(path.join(WS, ".issuekit.json"), JSON.stringify({ repo: "acme-co/alpha-app" }));
mkdirSync(path.join(ONE, ".xenomoon"), { recursive: true });
writeFileSync(path.join(ONE, ".xenomoon", "settings.json"), JSON.stringify({ github: { user: "acme-bot", commitEmail: "dev@example.invalid" } })); // prettier-ignore
writeFileSync(path.join(ONE, ".issuekit.json"), JSON.stringify({ repo: "octo/app" }));

const env = { ...process.env, GIT_CONFIG_NOSYSTEM: "1", HOME: ROOT };
/** @param {string[]} args */
const git = (args) => {
  assert.equal(spawnSync("git", args, { env }).status, 0, args.join(" "));
};
const ID = ["-c", "user.name=D", "-c", "user.email=d@example.invalid"];
git(["init", "-q", APP]);
git(["-C", APP, ...ID, "commit", "-q", "--allow-empty", "-m", "base"]);
git(["init", "-q", SITE]);
writeFileSync(path.join(SITE, ".issuekit.json"), JSON.stringify({ repo: "acme-co/alpha-site-own" })); // prettier-ignore
git(["-C", SITE, "add", ".issuekit.json"]);
git(["-C", SITE, ...ID, "commit", "-q", "-m", "base"]);
git(["-C", SITE, "worktree", "add", "-q", "-b", "fix/7-x", WT]);

const SHA = "a".repeat(40);
const QA = { verdict: "PASS", validate: "ok", build: "ok", test: "ok", smoke: "n-a",
  regressionTest: "a.test.js::x — yes", tree: "holds the change", head: "aaaaaaa", verified: SHA, content: SHA }; // prettier-ignore
const REVIEW = { verdict: "pass", probed: "the diff", findings: ["none"], testGuardsBug: "yes — red before",
  head: "aaaaaaa", verified: SHA, content: SHA }; // prettier-ignore
const FIELDS = /** @type {Record<string, object>} */ ({ qa: QA, review: REVIEW });

/** Run `issuekit record 7 --kind <kind>` in `cwd`; the posted body, or the refusal.
 * @param {string} kind @param {string} cwd @param {Record<string, string>} [extra] */
function record(kind, cwd, extra = {}) {
  /** @type {string[]} */
  const posted = [];
  /** @type {import("./issuekit-record.js").GhFn} */
  const gh = (args, opts) => {
    const body = parseObject(opts?.input ?? "")?.body;
    if (args.includes("POST")) posted.push(typeof body === "string" ? body : "");
    // the comment list (#241 reads the Design there when the board has none): no Design
    if (args.includes("--paginate")) return { status: 0, out: "[]", err: "" };
    return { status: 0, out: JSON.stringify({ id: 901 }), err: "" };
  };
  try {
    cmdRecord(["7"], { kind, "from-file": "-", ...extra }, {
      gh, cwd, log: () => {}, readInput: () => JSON.stringify(FIELDS[kind]),
    }); // prettier-ignore
  } catch (e) {
    return { error: /** @type {Error} */ (e).message, posted };
  }
  return { body: posted[0] ?? "", posted };
}

for (const kind of ["qa", "review"]) {
  test(`${kind} from the second repo and from its linked worktree names the second repo`, () => {
    for (const cwd of [SITE, WT]) {
      const r = record(kind, cwd);
      assert.equal(r.error, undefined);
      assert.match(r.body ?? "", /\ncode-repo: acme-co\/alpha-site-own\n/);
      assert.equal(codeRepoOf(r.body), "acme-co/alpha-site-own");
    }
  });

  test(`${kind} at the parent of two repos needs --child`, () => {
    const no = record(kind, WS);
    assert.match(no.error ?? "", /parent of a workspace of 2 repos.*pass --child <name>, one of alpha-app, alpha-site/); // prettier-ignore
    assert.deepEqual(no.posted, []);
    const bad = record(kind, WS, { child: "alpha-nope" });
    assert.match(bad.error ?? "", /--child "alpha-nope" is not a child .*pass one of alpha-app, alpha-site/); // prettier-ignore
    assert.deepEqual(bad.posted, []);
    assert.equal(codeRepoOf(record(kind, WS, { child: "alpha-site" }).body), "acme-co/alpha-site-own"); // prettier-ignore
  });

  test(`${kind} with --repo naming another destination still names the folder's repo`, () => {
    const r = record(kind, APP, { repo: "acme-co/alpha-elsewhere" });
    assert.equal(r.error, undefined);
    assert.equal(codeRepoOf(r.body), "acme-co/alpha-app");
  });

  test(`${kind} in a one-repo project names its repo, no flag`, () => {
    const r = record(kind, ONE);
    assert.equal(r.error, undefined);
    assert.equal(codeRepoOf(r.body), "octo/app");
  });
}

test("other kinds get no code repo and need no --child at the parent", () => {
  for (const kind of ["waiting", "proof", "triage", "screening", "contract", "prd"])
    assert.equal(recordCodeRepo(kind, {}, WS), null);
});

test("codeRepoOf reads a review record and an evidence comment; null for an old record", () => {
  const body = record("review", APP).body ?? "";
  assert.equal(codeRepoOf(body), "acme-co/alpha-app");
  assert.match(body, /code-repo: acme-co\/alpha-app\nreview-verified: /);
  const evidence = "## 🔎 CODEX REVIEW\r\n\r\nfindings: none\r\ncode-repo: acme-co/alpha-site\r\n";
  assert.equal(codeRepoOf(evidence), "acme-co/alpha-site");
  assert.equal(codeRepoOf("## 🔎 INTERNAL REVIEW\n\ncode-repo: acme-co/alpha-app"), "acme-co/alpha-app"); // prettier-ignore
  assert.equal(codeRepoOf(renderRecord("qa", QA, { issue: 7 })), null);
  assert.equal(codeRepoOf("> code-repo: acme-co/quoted"), null);
});

test("a field cannot forge the code-repo line", () => {
  const { error } = checkRecord("qa", { ...QA, tree: "code-repo: acme-co/other" }, { issue: 7 });
  assert.match(error ?? "", /starting with "code-repo:"/);
});
