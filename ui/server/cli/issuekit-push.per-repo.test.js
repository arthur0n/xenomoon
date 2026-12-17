// push-check step 5 in a project with 2+ code repos (#198): only the pushed repo's own records STOP,
// the issue-wide labels do not, and an old record naming no repo FLAGs. One repo: as before.
import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { after, test } from "node:test";
import { stampCodeRepo } from "../../lib/issue-kinds.gate.js";
import { ISSUES, workspace as build } from "./issuekit-only-child-test-support.js";
import { issueStateOf, judgeIssue } from "./issuekit-push.verdict.js";

const A = "acme-co/alpha-app";
const B = "acme-co/alpha-site";
const SHA = "a".repeat(40);
const QA_PASS = `## 🧪 QA — PASS\n\nok\n\nqa-verified: ${SHA}\nqa-content: ${SHA}`;
const REVIEW_PASS = `## 🔎 REVIEW — pass\n\nok\n\nreview-verified: ${SHA}\nreview-content: ${SHA}`;
const QA_BLOCK = `## 🧪 QA — BLOCKED\n\nno\n\nqa-blocked-at: ${SHA}`;

/** The stops and flags of issue 5 with `bodies` and `labels`, read for `scope`.
 * @param {string[]} bodies @param {string[]} labels
 * @param {import("./issuekit-push.verdict.js").RepoScope} [scope] */
function judge(bodies, labels, scope) {
  const node = { labels: labels.map((name) => ({ name })), comments: bodies.map((body) => ({ body })) }; // prettier-ignore
  /** @type {string[]} */ const stops = [];
  /** @type {string[]} */ const flags = [];
  judgeIssue(issueStateOf("5", node, scope), stops, flags);
  return { stops, flags };
}

const twoRepos = [QA_PASS, REVIEW_PASS].map((t) => stampCodeRepo(t, A));
const withBBlock = [...twoRepos, stampCodeRepo(REVIEW_PASS, B), stampCodeRepo(QA_BLOCK, B)];

test("push-check #198: B's QA block and the qa:blocked label STOP only B's push", () => {
  const a = judge(withBBlock, ["qa:blocked", "review:pass"], { codeRepo: A, multi: true });
  assert.deepEqual(a, { stops: [], flags: [] });
  const b = judge(withBBlock, ["qa:blocked", "review:pass"], { codeRepo: B, multi: true });
  assert.equal(b.stops.length, 1, b.stops.join("\n"));
  assert.match(b.stops[0] ?? "", /^#5 newest QA verdict blocks/);
});

test("push-check #198: an unmarked newest verdict FLAGs with 2 repos and never STOPs", () => {
  const r = judge([QA_PASS, QA_BLOCK, REVIEW_PASS], ["qa:pass"], { codeRepo: A, multi: true });
  assert.deepEqual(r.stops, []);
  assert.equal(r.flags.length, 2, r.flags.join("\n"));
  assert.match(r.flags[0] ?? "", /^#5 newest QA verdict names no repo .* record it again from acme-co\/alpha-app's folder/); // prettier-ignore
});

test("push-check #198: with 2 repos a lane with only another repo's verdict STOPs, naming lane and repo", () => {
  const onlyB = [QA_PASS, REVIEW_PASS].map((t) => stampCodeRepo(t, B));
  const r = judge([stampCodeRepo(QA_PASS, A), ...onlyB], ["qa:pass", "review:pass"], { codeRepo: A, multi: true }); // prettier-ignore
  assert.deepEqual(r.stops, [`#5 has no REVIEW verdict for ${A} (another repo's records do not count) — the owning stage records one from ${A}'s folder`]); // prettier-ignore
  assert.deepEqual(judge(onlyB, [], { codeRepo: A, multi: false }), { stops: [], flags: [] });
});

/** A two-child workspace (acme-api, acme-web) whose fake gh answers issue 7 with `issue.json` of
 * the workspace folder: acme-api's own QA and review pass, then acme-web's newer QA block. */
const ws = build(
  {
    prefix: "ik-push-per-repo-",
    cases: `
  "issue view "*) cat "$(dirname "$IK_LOG")/issue.json" ;;
  "pr list "*|"run list "*) echo '[]' ;;`,
    settings: {
      github: { user: "acme-bot", commitEmail: "dev@example.invalid", issuesRepo: ISSUES, noAgentPush: true }, // prettier-ignore
      waysOfWorking: { way: "pr-into-main", main: "main", goLive: "none" },
    },
    history(git, remote) {
      git("init", "-q", "-b", "fix/7-thing");
      git("commit", "-q", "--allow-empty", "-m", "start");
      git("remote", "add", "origin", remote);
      git("push", "-q", "-u", "origin", "fix/7-thing", "fix/7-thing:main");
      git("commit", "-q", "--allow-empty", "-m", "Fix the thing (issue 7)");
    },
  },
  ["acme-web"],
);
after(() => {
  rmSync(ws.root, { recursive: true, force: true });
});

test("push-check #198: through the CLI in a two-child workspace, the other child's block and label do not STOP", async () => {
  const comments = [QA_PASS, REVIEW_PASS].map((t) => stampCodeRepo(t, "acme-co/acme-api"));
  comments.push(stampCodeRepo(QA_BLOCK, "acme-co/acme-web"));
  const issue = { labels: [{ name: "qa:blocked" }], comments: comments.map((body) => ({ body })), body: "" }; // prettier-ignore
  writeFileSync(path.join(ws.root, "issue.json"), JSON.stringify(issue));
  const r = await ws.issuekit(ws.child, ["push-check"]);
  assert.match(r.gh, /issue view 7 -R acme-co\/acme-issues/);
  assert.equal(r.status, 0, r.out + r.err);
  assert.doesNotMatch(r.err, /qa:blocked|verdict blocks/);
});

test("push-check #198: one repo is unchanged — labels STOP, unmarked records count", () => {
  assert.deepEqual(judge([QA_PASS, REVIEW_PASS], ["qa:pass", "review:pass"]), { stops: [], flags: [] }); // prettier-ignore
  const r = judge(withBBlock, ["qa:blocked"], { codeRepo: A, multi: false });
  assert.equal(r.stops.length, 2, r.stops.join("\n"));
  assert.match(r.stops[0] ?? "", /carries qa:blocked/);
});
