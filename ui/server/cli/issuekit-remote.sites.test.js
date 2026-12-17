// isRemoteWrite against the real call sites (#140): every gh/run/ghNode(s)/git call in issuekit-plumb
// (and its deploy part) and issuekit-push is listed with what it does by hand, found again in the
// source, and checked.
// Then the tricky argv shapes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { isRemoteWrite } from "./issuekit-remote.js";

const DIR = fileURLToPath(new URL(".", import.meta.url));
/** @param {string} f */
const source = (f) => readFileSync(DIR + f, "utf8");

/** The call sites of the five runners in `src`: `fn(first three string literals of the call)`.
 * Whole-line comments are dropped; `${…}` in a template reads `$`. @param {string} src */
export function callSites(src) {
  const text = src.split("\n").map((l) => (/^\s*(\/\/|\*|\/\*)/.test(l) ? "" : l)).join("\n"); // prettier-ignore
  const sites = [];
  const re = /(?<![\w.$])(gh|run|ghNode|ghNodes|git)\(/g;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (text.slice(0, m.index).endsWith("function ")) continue;
    let depth = 1;
    let i = re.lastIndex;
    for (; i < text.length && depth > 0; i++)
      depth += text[i] === "(" ? 1 : text[i] === ")" ? -1 : 0;
    const body = text.slice(re.lastIndex, i);
    const lits = [...body.matchAll(/"((?:[^"\\]|\\.)*)"|`((?:[^`\\]|\\.)*)`/g)].map((s) => (s[1] ?? s[2] ?? "").replace(/\$\{[^}]*\}/g, "$")); // prettier-ignore
    const line = text.slice(0, m.index).split("\n").length;
    sites.push({ sig: `${m[1]}(${lits.slice(0, 3).join(" ")})`, line });
  }
  return sites;
}

const R = "acme-co/acme-api";
/** @typedef {{ at: string, sig: string, argv: [string, string[]], writes: boolean, why: string }} Site */
/** Decided by hand, from what the command does, not from the read list. `at` is the line when written.
 * @type {Site[]} */
const PLUMB = [
  { at: "89", sig: "ghNode(issue view -R)", argv: ["gh", ["issue", "view", "5", "-R", R, "--json", "title"]], writes: false, why: "reads an issue" }, // prettier-ignore
  { at: "92", sig: "gh(api repos/$/git/ref/heads/$ -q)", argv: ["gh", ["api", `repos/${R}/git/ref/heads/main`, "-q", ".object.sha"]], writes: false, why: "GET of a ref" }, // prettier-ignore
  { at: "93", sig: "gh(api repos/$/git/refs -f)", argv: ["gh", ["api", `repos/${R}/git/refs`, "-f", "ref=refs/heads/x", "-f", "sha=abc"]], writes: true, why: "creates a branch on the remote" }, // prettier-ignore
  { at: "117", sig: "run(git branch --show-current)", argv: ["git", ["branch", "--show-current"]], writes: false, why: "local" }, // prettier-ignore
  { at: "122", sig: "run(git fetch origin)", argv: ["git", ["fetch", "origin", "x"]], writes: false, why: "downloads only; changes remote-tracking refs here" }, // prettier-ignore
  { at: "123", sig: "run(git rev-parse --verify)", argv: ["git", ["rev-parse", "--verify", "--quiet", "x"]], writes: false, why: "local" }, // prettier-ignore
  { at: "124", sig: "run(git branch --track)", argv: ["git", ["branch", "--track", "x", "origin/x"]], writes: false, why: "local branch" }, // prettier-ignore
  { at: "125", sig: "run(git branch -f)", argv: ["git", ["branch", "-f", "x", "origin/x"]], writes: false, why: "local branch" }, // prettier-ignore
  { at: "126", sig: "run(git rev-parse --short)", argv: ["git", ["rev-parse", "--short", "x"]], writes: false, why: "local" }, // prettier-ignore
  { at: "141", sig: "ghNode(issue view -R)", argv: ["gh", ["issue", "view", "5", "-R", R, "--json", "title"]], writes: false, why: "reads an issue" }, // prettier-ignore
  { at: "148", sig: "gh(api repos/$/compare/$...$ -q)", argv: ["gh", ["api", `repos/${R}/compare/main...x`, "-q", ".ahead_by"]], writes: false, why: "GET compare" }, // prettier-ignore
  { at: "163", sig: "gh(pr create -R)", argv: ["gh", ["pr", "create", "-R", R, "--base", "main", "--head", "x"]], writes: true, why: "opens a pull request" }, // prettier-ignore
  { at: "189", sig: "gh()", argv: ["gh", ["pr", "update-branch", "7", "-R", R]], writes: true, why: "merges base into the PR branch on the remote" }, // prettier-ignore
  { at: "189", sig: "gh()", argv: ["gh", ["pr", "update-branch", "7", "-R", R, "--rebase"]], writes: true, why: "same, rebase form" }, // prettier-ignore
  { at: "209", sig: "ghNode(pr view -R)", argv: ["gh", ["pr", "view", "7", "-R", R, "--json", "state"]], writes: false, why: "reads a PR" }, // prettier-ignore
  { at: "267", sig: "gh(issue view -R)", argv: ["gh", ["issue", "view", "5", "-R", R, "--json", "body"]], writes: false, why: "reads an issue" }, // prettier-ignore
  { at: "329", sig: "ghNode(pr view -R)", argv: ["gh", ["pr", "view", "7", "-R", R, "--json", "title,body,baseRefName"]], writes: false, why: "reads a PR" }, // prettier-ignore
  { at: "341", sig: "gh(api repos/$/compare/$...$)", argv: ["gh", ["api", `repos/${R}/compare/main...develop`]], writes: false, why: "GET compare" }, // prettier-ignore
  { at: "396", sig: "gh(pr merge -R)", argv: ["gh", ["pr", "merge", "7", "-R", R, "--squash", "--delete-branch"]], writes: true, why: "merges and deletes the remote branch" }, // prettier-ignore
  { at: "418", sig: "gh(api repos/$/merges -f)", argv: ["gh", ["api", `repos/${R}/merges`, "-f", "base=main", "-f", "head=develop"]], writes: true, why: "merges on the remote" }, // prettier-ignore
  { at: "449", sig: "gh(pr edit -R)", argv: ["gh", ["pr", "edit", "7", "-R", R, "--base", "main"]], writes: true, why: "changes the PR base" }, // prettier-ignore
];
/** @type {Site[]} */
const DEPLOY = [
  { at: "19", sig: "gh()", argv: ["gh", ["api", `repos/${R}/commits/main`, "--jq", ".sha"]], writes: false, why: "deploy-check (ci-run branchTip): GET of the tip commit" }, // prettier-ignore
  { at: "19", sig: "gh()", argv: ["gh", ["run", "list", "-R", R, "--workflow=d.yml", "--branch=main", "--commit=abc", "--limit", "20", "--json", "databaseId,headSha,status,conclusion,createdAt,url"]], writes: false, why: "deploy-check (ci-run runOfCommit): lists the runs of one commit" }, // prettier-ignore
  { at: "19", sig: "gh()", argv: ["gh", ["run", "view", "42", "-R", R, "--json", "jobs"]], writes: false, why: "deploy-check (ci-run runOfCommit): reads the jobs of a failed run" }, // prettier-ignore
  { at: "19", sig: "gh()", argv: ["gh", ["pr", "list", "-R", R, "--state", "all", "--base", "main", "--search", "7 in:title,body sort:created-desc", "--limit", "50", "--json", "number,title,body,state,baseRefName,headRefName,headRefOid,mergeCommit,mergedAt"]], writes: false, why: "deploy-check <issue#> (issue-landing citingPr): lists the PRs citing the issue" }, // prettier-ignore
  { at: "19", sig: "gh()", argv: ["gh", ["pr", "list", "-R", R, "--state", "merged", "--base", "main", "--head", "develop", "--limit", "20", "--json", "number,headRefOid,mergeCommit,mergedAt"]], writes: false, why: "deploy-check <issue#> (issue-landing promotionOf): lists the merged develop → main PRs" }, // prettier-ignore
  { at: "19", sig: "gh()", argv: ["gh", ["api", `repos/${R}/commits?sha=main&per_page=100&page=1`]], writes: false, why: "deploy-check <issue#> (issue-landing mainCommitOf): GET of main's commits" }, // prettier-ignore
  { at: "19", sig: "gh()", argv: ["gh", ["api", `repos/${R}/commits/abc`, "--jq", ".commit.committer.date"]], writes: false, why: "deploy-check <issue#> (ci-run commitDate): GET of the landing commit's date" }, // prettier-ignore
  { at: "19", sig: "gh()", argv: ["gh", ["api", `repos/${R}/actions/workflows/d.yml/runs?branch=main&created=%3E%3D2026-12-01T00%3A00%3A00.000Z&per_page=100&page=1`, "--jq", "[.workflow_runs[]]"]], writes: false, why: "deploy-check <issue#> (ci-run workflowRunsPage): GET of the deploy workflow's runs since the landing" }, // prettier-ignore
  { at: "19", sig: "gh()", argv: ["gh", ["api", `repos/${R}/compare/abc...def`, "--jq", ".status"]], writes: false, why: "deploy-check <issue#> (ci-run commitContains): GET compare" }, // prettier-ignore
  { at: "48", sig: "gh(repo view --json)", argv: ["gh", ["repo", "view", R, "--json", "defaultBranchRef", "-q", ".defaultBranchRef.name"]], writes: false, why: "reads the repo" }, // prettier-ignore
];
/** @type {Site[]} */
const PUSH = [
  { at: "271", sig: "run(git cat-file -e)", argv: ["git", ["cat-file", "-e", "abc^{commit}"]], writes: false, why: "local" }, // prettier-ignore
  { at: "274", sig: "run(git merge-base --is-ancestor)", argv: ["git", ["merge-base", "--is-ancestor", "a", "b"]], writes: false, why: "local" }, // prettier-ignore
  { at: "297", sig: "gh(pr list -R)", argv: ["gh", ["pr", "list", "-R", R, "--head", "x", "--state", "open", "--json", "number"]], writes: false, why: "lists PRs" }, // prettier-ignore
  { at: "322", sig: "gh(run list -R)", argv: ["gh", ["run", "list", "-R", R, "--branch", "x", "-L", "1", "--json", "status"]], writes: false, why: "lists runs" }, // prettier-ignore
  { at: "373", sig: "gh(issue view -R)", argv: ["gh", ["issue", "view", "5", "-R", R, "--json", "labels,comments,body"]], writes: false, why: "reads an issue" }, // prettier-ignore
  { at: "426", sig: "git(branch --show-current)", argv: ["git", ["branch", "--show-current"]], writes: false, why: "local" }, // prettier-ignore
  { at: "430", sig: "git(rev-parse --abbrev-ref --symbolic-full-name)", argv: ["git", ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"]], writes: false, why: "local" }, // prettier-ignore
  { at: "446", sig: "git(rev-parse HEAD)", argv: ["git", ["rev-parse", "HEAD"]], writes: false, why: "local" }, // prettier-ignore
  { at: "263", sig: "run(git config branch.$.remote)", argv: ["git", ["config", "branch.x.remote"]], writes: false, why: "local: the branch's configured remote (#151)" }, // prettier-ignore
  { at: "271", sig: "run(git)", argv: ["git", ["log", "origin/x..x", "--format=%h"]], writes: false, why: "local: the commits a push publishes (#151)" }, // prettier-ignore
  { at: "564", sig: "run(git fetch +refs/heads/$:refs/remotes/$/$)", argv: ["git", ["fetch", "origin", "+refs/heads/main:refs/remotes/origin/main"]], writes: false, why: "reads the pull request's base (#172)" }, // prettier-ignore
];

/** @param {string[]} from @param {string[]} minus the entries of `from` left after removing `minus` once each */
const without = (from, minus) => {
  const rest = [...from];
  for (const m of minus) if (rest.includes(m)) rest.splice(rest.indexOf(m), 1);
  return rest;
};

/** @param {string} file @param {Site[]} table @returns {string} what differs, "" when the table matches */
export function tableDiff(file, table) {
  const found = callSites(source(file));
  const want = [...new Map(table.map((s) => [`${s.sig}@${s.at}`, s.sig])).values()];
  const got = found.map((s) => s.sig);
  const extra = without(got, want);
  const missing = without(want, got);
  if (!extra.length && !missing.length) return "";
  const where = extra.map((e) => `${file}:${found.find((f) => f.sig === e)?.line} ${e}`);
  return (
    `${file}: the call sites in the source and this table differ.\n` +
    `  in the source, not in the table: ${where.join("; ") || "none"}\n` +
    `  in the table, not in the source: ${missing.join("; ") || "none"}\n` +
    "  Add the new call to the table with what it does to GitHub or the remote decided by hand."
  );
}

test("the table of call sites is the source: a new or removed call fails here with its file:line", () => {
  assert.equal(tableDiff("issuekit-plumb.js", PLUMB), "");
  assert.equal(tableDiff("issuekit-plumb.deploy.js", DEPLOY), "");
  assert.equal(tableDiff("issuekit-push.js", PUSH), "");
});

test("the table detects a call it does not list, and passes when it lists it", () => {
  /** @type {Site[]} */
  const extra = [...PUSH, { at: "0", sig: "x", argv: ["gh", []], writes: false, why: "" }];
  assert.match(tableDiff("issuekit-push.js", extra), /in the table, not in the source: x/);
  assert.match(tableDiff("issuekit-push.js", PUSH.slice(1)), /issuekit-push\.js:\d+ run\(git cat-file -e\)/); // prettier-ignore
  assert.equal(callSites('const a = gh(["pr", "view"]);\n// gh(["x"])\n').length, 1);
});

test("isRemoteWrite agrees with what each real call site does (decided by hand, line by line)", () => {
  for (const s of [...PLUMB, ...DEPLOY, ...PUSH])
    assert.equal(isRemoteWrite(...s.argv), s.writes, `${s.at} ${s.sig}: ${s.argv[0]} ${s.argv[1].join(" ")} (${s.why})`); // prettier-ignore
  // The writes are exactly the verbs the flag refuses: create ref, pr create, update-branch, merge x2, edit.
  assert.deepEqual([...PLUMB, ...PUSH].filter((s) => s.writes).map((s) => s.at), ["93", "163", "189", "189", "396", "418", "449"]); // prettier-ignore
});

/** @param {[string, string[], boolean, string][]} rows */
const check = (rows) => {
  for (const [cmd, args, write, why] of rows)
    assert.equal(isRemoteWrite(cmd, args), write, `${cmd} ${args.join(" ")} — ${why}`);
};

// gh api --help (installed gh): line 20 "The default HTTP request method is `GET` normally and `POST`
// if any parameters were added", lines 26-27 "To send the parameters as a `GET` query string instead, use
// `--method GET`". Each row below was also run with GH_DEBUG=api against an unresolvable host.
test("gh api: the method decides, and a field or --input with no method is a POST", () => {
  const x = "repos/acme-co/acme-api/x";
  check([
    ["gh", ["api", x], false, "no flag: GET"],
    ["gh", ["api", x, "-X", "GET", "-f", "q=1"], false, "-X GET keeps fields in the query"],
    ["gh", ["api", x, "-f", "q=1", "-X", "GET"], false, "method after the field"],
    ["gh", ["api", x, "--method", "GET", "--field", "q=1"], false, "--method GET"],
    ["gh", ["api", x, "-XGET", "-f", "q=1"], false, "attached -XGET"],
    ["gh", ["api", x, "-X", "get", "-f", "q=1"], false, "gh upper-cases the method"],
    ["gh", ["api", x, "-X", "HEAD"], false, "HEAD reads"],
    ["gh", ["api", x, "-X", "POST"], true, "-X POST"],
    ["gh", ["api", x, "-X", "PATCH"], true, "-X PATCH"],
    ["gh", ["api", x, "-X", "DELETE"], true, "-X DELETE"],
    ["gh", ["api", x, "-X", "PUT"], true, "-X PUT"],
    ["gh", ["api", x, "-XPUT"], true, "attached -XPUT"],
    ["gh", ["api", x, "--method", "DELETE"], true, "--method DELETE"],
    ["gh", ["api", x, "--method=PATCH"], true, "--method=PATCH"],
    ["gh", ["api", x, "-f", "a=b"], true, "-f with no method: gh sends POST"],
    ["gh", ["api", x, "-F", "a=b"], true, "-F with no method: POST"],
    ["gh", ["api", x, "--field", "a=b"], true, "--field with no method: POST"],
    ["gh", ["api", x, "--field=a=b"], true, "--field= with no method: POST"],
    ["gh", ["api", x, "--raw-field", "a=b"], true, "--raw-field with no method: POST"],
    ["gh", ["api", x, "--raw-field=a=b"], true, "--raw-field= with no method: POST"],
    ["gh", ["api", x, "--input", "in.json"], true, "--input with no method: POST"],
    ["gh", ["api", x, "--input=in.json"], true, "--input= with no method: POST"],
    ["gh", ["api", "graphql", "-f", "query=mutation{x}"], true, "a graphql mutation"],
    // PINNED over-refusal (P2): by hand a graphql query only reads, but gh sends it as POST and
    // isRemoteWrite cannot tell the document apart. No call site in plumb/push uses graphql.
    [
      "gh",
      ["api", "graphql", "-f", "query={viewer{login}}"],
      true,
      "a graphql query is refused too",
    ],
  ]);
});

// Each POST row below logs `> POST` and each GET row `> GET …?a=b` with GH_DEBUG=api against an
// unresolvable --hostname (gh 2026-12-07). pflag reads `-ifa=b` as `-i -f a=b`.
test("gh api: a short flag with its value attached, or in a cluster, is read like the spaced form", () => {
  const x = "repos/acme-co/acme-api/git/refs";
  check([
    ["gh", ["api", x, "-fref=refs/heads/x", "-fsha=abc"], true, "-fa=b: POST"],
    ["gh", ["api", x, "-Fref=refs/heads/x"], true, "-Fa=b: POST"],
    ["gh", ["api", x, "-ifa=b"], true, "-i then -f a=b in one word: POST"],
    ["gh", ["api", x, "-if", "a=b"], true, "-i then -f, value next: POST"],
    ["gh", ["api", x, "-iXPOST"], true, "-i then -X POST in one word"],
    ["gh", ["api", x, "-XPOST"], true, "-XPOST"],
    ["gh", ["api", x, "--method=POST"], true, "--method=POST"],
    ["gh", ["api", x, "-XGET", "-fa=b"], false, "-XGET keeps -fa=b in the query"],
    ["gh", ["api", x, "--method=GET", "--field=a=b"], false, "--method=GET keeps --field= in the query"], // prettier-ignore
    ["gh", ["api", x, "-H", "-fa=b"], false, "a header value is not a field"],
    ["gh", ["api", x, "-q", ".x"], false, "-q value: GET"],
  ]);
});

test("gh groups: reads pass, every other verb of the group is a write", () => {
  check([
    ...["view", "list", "checks", "diff", "status"].map(/** @returns {[string, string[], boolean, string]} */ (v) => ["gh", ["pr", v, "-R", R], false, `pr ${v} reads`]), // prettier-ignore
    ...["create", "merge", "edit", "close", "comment", "ready", "reopen", "review", "update-branch", "lock"].map(/** @returns {[string, string[], boolean, string]} */ (v) => ["gh", ["pr", v, "7"], true, `pr ${v} writes`]), // prettier-ignore
    ...["view", "list", "status"].map(/** @returns {[string, string[], boolean, string]} */ (v) => ["gh", ["issue", v], false, `issue ${v} reads`]), // prettier-ignore
    // issue comment/edit/close change GitHub but not git: see the owner findings; the gate refuses them.
    ...["comment", "edit", "close", "create", "reopen"].map(/** @returns {[string, string[], boolean, string]} */ (v) => ["gh", ["issue", v, "5"], true, `issue ${v} writes`]), // prettier-ignore
    ["gh", ["label", "list"], false, "label list reads"],
    ["gh", ["label", "create", "x"], true, "label create writes"],
    ["gh", ["workflow", "run", "d.yml"], true, "workflow run starts a run"],
    ["gh", ["run", "list"], false, "run list reads"],
    ["gh", ["run", "view", "1"], false, "run view reads"],
    ["gh", ["run", "rerun", "1"], true, "run rerun starts a run"],
    ["gh", ["run", "cancel", "1"], true, "run cancel"],
    ["gh", ["repo", "view", R], false, "repo view reads"],
    ["gh", ["repo", "edit", R], true, "repo edit writes"],
    ["gh", ["auth", "status"], false, "auth status reads"],
    ["gh", ["release", "create", "v1"], true, "release create"],
    // PINNED over-refusals (P2): by hand reads that the fail-closed list calls writes. No call site
    // in plumb/push uses them, so no verb breaks; adding one to a reading verb would.
    ["gh", ["workflow", "list"], true, "workflow list reads"],
    ["gh", ["run", "watch", "1"], true, "run watch reads"],
    ["gh", ["pr", "checkout", "7"], true, "pr checkout downloads"],
    ["gh", ["release", "view", "v1"], true, "release view reads"],
    ["gh", ["search", "issues", "x"], true, "search reads"],
    ["gh", ["-R", R, "pr", "view", "7"], true, "a leading -R hides the group: fail-closed"],
  ]);
});

test("git: only push and send-pack write; global options before the verb are skipped", () => {
  check([
    ["git", ["push"], true, "push"],
    ["git", ["push", "origin", "main"], true, "push origin main"],
    [
      "git",
      ["push", "--dry-run", "origin", "main"],
      true,
      "dry-run contacts the remote; counted as a write",
    ],
    ["git", ["-C", "/x", "push"], true, "-C dir push"],
    ["git", ["-c", "k=v", "push"], true, "-c k=v push"],
    ["git", ["-C", "/x", "-c", "k=v", "push", "-u"], true, "both options"],
    ["git", ["--git-dir=/x/.git", "push"], true, "--git-dir=x push"],
    ["git", ["--git-dir=/x/.git", "--work-tree=/x", "push"], true, "attached values"],
    ["git", ["send-pack", "origin", "main"], true, "send-pack"],
    ["git", ["remote", "set-url", "origin", "x"], false, "writes local config only"],
    ["git", ["fetch", "origin"], false, "fetch"],
    ["git", ["pull", "origin", "main"], false, "pull reads the remote"],
    ["git", ["ls-remote", "origin"], false, "ls-remote"],
    ["git", ["-c", "push.default=simple", "status"], false, "a push word inside an option value"],
    ["git", ["rev-parse", "--abbrev-ref", "@{u}"], false, "rev-parse"],
  ]);
});

// The value options are GIT_VALUE_OPTS (ui/lib/remote-write.js); `git help git` (2.51.2) lists the rest.
test("git: every global option with a value skips it, subtree/lfs push write, an unknown option counts as a write", () => {
  check([
    ["git", ["--git-dir", "/x/.git", "push", "origin", "main"], true, "git --git-dir x push pushes (verified on a local bare repo)"], // prettier-ignore
    ["git", ["--work-tree", "/x", "push", "origin", "main"], true, "git --work-tree x push pushes (verified)"], // prettier-ignore
    ["git", ["--namespace", "n", "push", "origin", "main"], true, "git --namespace n push pushes (verified)"], // prettier-ignore
    ["git", ["--namespace=n", "push"], true, "--namespace=n push"],
    ["git", ["--config-env", "a.b=HOME", "push"], true, "--config-env takes the next word"],
    ["git", ["--git-dir", "/x/.git", "status"], false, "a value option before a read"],
    ["git", ["--namespace", "push", "status"], false, "the value `push` is not the verb"],
    ["git", ["-p", "--no-pager", "--bare", "log"], false, "flags without a value before a read"],
    ["git", ["--exec-path=/x", "status"], false, "an attached-only option"],
    ["git", ["subtree", "push", "--prefix=p", "origin", "main"], true, "git subtree push writes to the remote"], // prettier-ignore
    ["git", ["-C", "/x", "subtree", "push", "--prefix=p", "origin", "main"], true, "after -C"],
    ["git", ["subtree", "split", "--prefix=p"], false, "subtree split is local"],
    ["git", ["lfs", "push", "origin", "main"], true, "git lfs push uploads objects"],
    ["git", ["lfs", "ls-files"], false, "lfs ls-files is local"],
    ["git", ["--frob", "status"], true, "an unknown option: the verb cannot be read, so a write"],
    ["git", ["-Cx", "status"], true, "-C with its value attached is unknown to git: unreadable"],
    ["git", ["--attr-source", "HEAD", "status"], false, "--attr-source is a value option (git 2.51 takes the next word): HEAD is skipped and status is a read"], // prettier-ignore
    ["git", ["--attr-source", "HEAD", "push"], true, "the same option before push: the verb is read and it still writes"], // prettier-ignore
    ["git", ["--no-such-option", "status"], true, "an option on neither GIT_VALUE_OPTS nor GIT_FLAG_OPTS: the verb cannot be read, so a write"], // prettier-ignore
  ]);
});

test("only issuekit-framework, issuekit-plumb (with its resolve and deploy parts) and issuekit-push use the gate: the other verbs keep comments and labels", () => {
  const users = readdirSync(DIR).filter((f) => f.endsWith(".js") && !f.endsWith(".test.js") && /issuekit-remote\.js"/.test(source(f))); // prettier-ignore
  assert.deepEqual(users.sort(), ["issuekit-framework.js", "issuekit-plumb.branch-update.js", "issuekit-plumb.deploy.js", "issuekit-plumb.js", "issuekit-plumb.resolve.js", "issuekit-push.js"], "a verb that posts a comment or edits labels must not take its runners from issuekit-remote.js: with the flag on it would be refused"); // prettier-ignore
});
