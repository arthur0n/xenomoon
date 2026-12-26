// The branch, pr, promote and deploy-check verbs at the parent of a one-child workspace (#140)
// behave exactly as inside the child: same gh argv, same folder gh starts in, same output and exit
// code. With two children the parent is no code folder, as before. Fake `gh` logs "<cwd>|<argv>".
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { ISSUES, workspace as build } from "./issuekit-only-child-test-support.js";
import { formatReviewReceipt } from "../../lib/merge-decision.js";
const CODE = "acme-co/acme-api";
/** PR 5's head commit, with a passing Codex review receipt for it on the PR (#105). */
const HEAD = "a".repeat(40);
const RECEIPT = formatReviewReceipt({ sha: HEAD, verdict: "pass", counts: { p0: 0, p1: 0, p2: 0, p3: 0 } }); // prettier-ignore
const PR5 = JSON.stringify({ title: "Fix (issue 7)", body: "Refs (issue 7)", baseRefName: "develop", headRefOid: HEAD, comments: [{ body: RECEIPT }] }); // prettier-ignore
/** @typedef {import("./issuekit-only-child-test-support.js").Run} Run */
const CASES = `
  "issue view "*) echo '{"title":"Fix the thing","body":"How far: merged"}' ;;
  "api repos/${CODE}/git/ref/heads/"*) echo abcdef1234567 ;;
  "api repos/${CODE}/compare/main...develop") echo '{"total_commits":0,"commits":[]}' ;;
  "api repos/${CODE}/compare/"*) echo 2 ;;
  "api repos/${CODE}/merges "*) echo '{"sha":"1234567890"}' ;;
  "api repos/${CODE}/labels/run-tests") echo 'gh: Not Found (HTTP 404)' >&2; exit 1 ;;
  "pr view 5 "*) printf '%s\\n' '${PR5}' ;;
  "pr create "*) echo https://example.invalid/pull/9 ;;
  "api repos/${CODE}/commits/"*) echo 0123456789abcdef0123456789abcdef01234567 ;;
  "run list "*) echo '[{"databaseId":1,"headSha":"0123456789abcdef0123456789abcdef01234567","status":"completed","conclusion":"success","createdAt":"t","url":"https://example.invalid/run/1"}]' ;;`;
const ROWS = [
  ["branch", "7"],
  ["branch", "sync", "feature"],
  ["pr", "7"],
  ["pr", "update", "5"],
  ["pr", "merge", "5"],
  ["pr", "retarget", "5", "--base", "main"],
  ["promote"],
  ["deploy-check", "--workflow", "deploy.yml"],
];

/** @param {string[]} extra @param {object} [github] the settings' `github` block */
const workspace = (
  extra,
  github = { user: "acme-bot", commitEmail: "dev@example.invalid", issuesRepo: ISSUES },
) =>
  build(
    {
      prefix: "ik-only-plumb-",
      cases: CASES,
      settings: {
        github,
        waysOfWorking: { way: "pr-into-develop", main: "main", develop: "develop", goLive: "none" },
      },
      history(git, remote) {
        git("init", "-q", "-b", "main");
        git("commit", "-q", "--allow-empty", "-m", "start");
        // origin reads as the code repo (promote checks it, #236), git reaches the bare repo.
        git("config", `url.${remote}.insteadOf`, `https://github.com/${CODE}.git`);
        git("remote", "add", "origin", `https://github.com/${CODE}.git`);
        git("push", "-q", "origin", "main:main", "main:develop", "main:feature");
      },
    },
    extra,
  );

const ONE = workspace([]);
const TWO = workspace(["acme-web"]);
const LINKED = workspace([], { user: "acme-bot", commitEmail: "dev@example.invalid", issuesRepo: ISSUES, noAgentPush: true }); // prettier-ignore
after(() => {
  for (const w of [ONE, TWO, LINKED]) rmSync(w.root, { recursive: true, force: true });
});

test("one child: each verb at the parent gives the gh argv, gh folder, output and exit code it gives in the child", async () => {
  // Rows run side by side (only `branch sync` writes, a local ref); the parent runs follow.
  const inChild = await Promise.all(ROWS.map((args) => ONE.issuekit(ONE.child, args)));
  const atParent = await Promise.all(ROWS.map((args) => ONE.issuekit(ONE.root, args)));
  ROWS.forEach((args, i) => {
    const want = /** @type {Run} */ (inChild[i]);
    assert.equal(want.status, 0, `${args.join(" ")}: ${want.err}`);
    // Every gh call started in the child (`branch sync` makes none: git only).
    for (const line of want.gh.split("\n").filter(Boolean))
      assert.ok(line.startsWith(`${ONE.child}|`), `${args.join(" ")}: ${line}`);
    assert.deepEqual(atParent[i], want, args.join(" "));
  });
});

test("two children: each verb at the parent stops as before, naming no repo", async () => {
  const runs = await Promise.all(ROWS.map((args) => TWO.issuekit(TWO.root, args)));
  ROWS.forEach((args, i) => {
    const r = /** @type {Run} */ (runs[i]);
    assert.deepEqual([r.status, r.err], [1, "issuekit: No repo. Pass --repo owner/name, run `issuekit init`, or run inside a GitHub repo.\n"], args.join(" ")); // prettier-ignore
  });
});

test("the only child is a symlink: inside the parent the parent's noAgentPush still refuses pr merge; a link out is refused at the check", async () => {
  // prettier-ignore
  const W = LINKED;
  const manifest = path.join(W.root, ".xenomoon", "workspace.json");
  const settings = path.join(W.root, ".xenomoon", "settings.json");
  const link = path.join(W.root, "link-api");
  writeFileSync(manifest, JSON.stringify({ version: 1, repos: [{ name: "link-api", path: "link-api", remote: `git@github.com:${CODE}.git` }] })); // prettier-ignore
  symlinkSync(W.child, link); // a link to a sibling folder inside the parent
  const inside = await W.issuekit(W.root, ["pr", "merge", "5"]);
  assert.deepEqual([inside.status, inside.gh], [1, ""], inside.out);
  assert.match(
    inside.err,
    /writes to the remote and is refused: `github\.noAgentPush` is true in /,
  );
  // Twin: the same link with the flag off merges, as in the child.
  const on = readFileSync(settings, "utf8");
  writeFileSync(settings, on.replace('"noAgentPush":true', '"noAgentPush":false'));
  const off = await W.issuekit(W.root, ["pr", "merge", "5"]);
  assert.equal(off.status, 0, off.err);
  assert.match(off.gh, /\|pr merge 5 /);
  // The same link pointing out of the parent (into another workspace's child, a git repo whose
  // settings carry no flag): refused before any gh call, naming the manifest, the child and the check.
  writeFileSync(settings, on);
  rmSync(link);
  symlinkSync(ONE.child, link);
  const out = await W.issuekit(W.root, ["pr", "merge", "5"]);
  assert.deepEqual([out.status, out.gh], [1, ""], out.out);
  assert.equal(out.err, `issuekit: workspace manifest ${manifest} lists one child, "link-api" (${link}), and its real path ${ONE.child} is outside the workspace ${W.root}. The verb stops: fix that entry's "path" or clone the repo there, or run the verb inside the repo.\n`); // prettier-ignore
});
