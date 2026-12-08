// Raw issue writes (#114): `readCommand` → `rawIssueWrite` refuses every listed write form and passes its
// counterexamples; the real PreToolUse hook (run as a child process) DENIES them for the main agent
// and for sub-agents with the shared message; and the permission layer gives the same verdict as
// the hook for the same table.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { rawIssueWriteDeny } from "./consequential.js";
import { readCommand } from "./consequential.read.js";

/** The raw issue write the reader finds, or null. @param {string} cmd */
const rawWrite = (cmd) => readCommand(cmd).rawIssueWrite;
import { parseJSON } from "./json.js";

const GATE = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "plugin",
  "hooks",
  "consequential-gate.mjs",
);
// config.js resolves PROJECT_DIR at import: point it at a throwaway project first.
const project = mkdtempSync(path.join(os.tmpdir(), "xm-issue-write-"));
process.env.GAME_DIR = project;
after(() => {
  rmSync(project, { recursive: true, force: true });
});

const VERBS = "create new edit comment close reopen delete lock unlock pin unpin transfer develop";
const MUTATIONS =
  "createIssue updateIssue closeIssue reopenIssue deleteIssue addComment updateIssueComment " +
  "deleteIssueComment addLabelsToLabelable removeLabelsFromLabelable lockLockable unlockLockable " +
  "transferIssue pinIssue unpinIssue";

/** Refused: [command, the form the matcher names]. @type {[string, string][]} */
const VIOLATIONS = [
  ...VERBS.split(" ").map(
    (v) => /** @type {[string, string]} */ ([`gh issue ${v} 3`, `gh issue ${v}`]),
  ),
  ["rtk gh issue comment 3 -b hi", "gh issue comment"],
  ["rtk proxy gh issue close 3", "gh issue close"],
  ["command gh issue close 3", "gh issue close"],
  ["env GH_TOKEN=x gh issue close 3", "gh issue close"],
  ["env -i gh issue close 3", "gh issue close"],
  ["GH_REPO=o/r gh issue close 3", "gh issue close"],
  ["sudo -u bob gh issue close 3", "gh issue close"],
  ["time -p gh issue close 3", "gh issue close"],
  ["/opt/homebrew/bin/gh issue close 3", "gh issue close"],
  ["cd /tmp/x && gh issue close 3", "gh issue close"],
  ["gh -R o/r issue close 3", "gh issue close"],
  ["gh --repo o/r issue comment 3 -b x", "gh issue comment"],
  ["gh --repo=o/r issue close 3", "gh issue close"],
  ["gh issue -R o/r close 3", "gh issue close"],
  ["git status; gh issue close 3", "gh issue close"],
  ["false || gh issue close 3", "gh issue close"],
  ["gh issue view 3 | gh issue close 3", "gh issue close"],
  ["(gh issue close 3)", "gh issue close"],
  ["echo $(gh issue close 3)", "gh issue close"],
  ["echo `gh issue close 3`", "gh issue close"],
  ["echo ok\ngh issue close 3", "gh issue close"],
  ["bash <<'EOF'\ngh issue close 3\nEOF", "gh issue close"],
  ["gh api repos/o/r/issues -f title=x", "gh api POST repos/o/r/issues"],
  ["gh api -X PATCH repos/o/r/issues/3 -f state=closed", "gh api PATCH repos/o/r/issues/3"],
  [
    "gh api repos/{owner}/{repo}/issues/123/comments -f body='Hi from CLI'",
    "gh api POST repos/{owner}/{repo}/issues/123/comments",
  ],
  [
    "gh api --method DELETE repos/o/r/issues/comments/99",
    "gh api DELETE repos/o/r/issues/comments/99",
  ],
  [
    "gh api -XPOST /repos/o/r/issues/3/labels -f 'labels[]=bug'",
    "gh api POST /repos/o/r/issues/3/labels",
  ],
  ["gh api -X post repos/o/r/issues/3/assignees", "gh api POST repos/o/r/issues/3/assignees"],
  ["gh api --method=PUT repos/o/r/issues/3/lock", "gh api PUT repos/o/r/issues/3/lock"],
  [
    "gh api repos/o/r/issues/3/comments --input body.json",
    "gh api POST repos/o/r/issues/3/comments",
  ],
  ["gh api repos/o/r/issues/3 -F state=closed", "gh api POST repos/o/r/issues/3"],
  ["gh api repos/o/r/issues/3 --raw-field state=closed", "gh api POST repos/o/r/issues/3"],
  ["gh api repos/o/r/issues/3 --field=state=closed", "gh api POST repos/o/r/issues/3"],
  ["gh api repos/o/r/issues/3 -fstate=closed", "gh api POST repos/o/r/issues/3"],
  ["gh api -X DELETE repos/o/r/issues/3/labels/bug", "gh api DELETE repos/o/r/issues/3/labels/bug"],
  [
    "rtk gh api https://api.github.com/repos/o/r/issues/3/comments -f body=x",
    "gh api POST https://api.github.com/repos/o/r/issues/3/comments",
  ],
  ...MUTATIONS.split(" ").map(
    (m) =>
      /** @type {[string, string]} */ ([
        `gh api graphql -f query='mutation { ${m}(input: {id: "X"}) { clientMutationId } }'`,
        `gh api graphql ${m}`,
      ]),
  ),
];

/** Passed: reads, pull requests, other paths, quoted mentions, issuekit. */
const VALID = [
  "gh issue view 3",
  "gh issue list --label bug",
  "gh issue status",
  "rtk gh issue view 3 --json labels",
  "gh -R o/r issue view 3",
  "gh api repos/o/r/issues/3",
  "gh api repos/o/r/issues/3/comments --paginate",
  "gh api -X GET repos/o/r/issues -f state=open",
  "gh api --method get repos/o/r/issues/3/labels",
  "gh api repos/o/r/issues/comments/9 --jq .body",
  "gh api repos/o/r/issues",
  "gh pr comment 3 -b x",
  "gh pr create --title x --body y",
  "gh pr edit 3 --add-label y",
  "gh pr close 3",
  "gh api repos/o/r/pulls/3/comments -f body=x",
  "gh api -X POST repos/o/r/git/refs -f ref=refs/heads/x -f sha=abc",
  "gh api repos/o/r/merges -f base=main -f head=x",
  "gh api repos/o/r/compare/a...b",
  "gh api user",
  "gh api -X POST repos/o/r/pulls/3/reviews -f event=APPROVE",
  'gh api graphql -f query=\'{ repository(owner: "o", name: "r") { issue(number: 3) { title } } }\'',
  "gh api graphql -f query='mutation { mergePullRequest(input: {}) { clientMutationId } }'",
  'echo "gh issue comment 3"',
  'git commit -m "fix: gh issue edit 3; gh issue close 3 no longer bypass"',
  "printf 'gh issue close 3\\n'",
  "git commit -m \"$(cat <<'EOF'\nfix\n\ngh issue edit 3 --add-label x\nEOF\n)\"",
  "cat > notes.md <<'EOF'\ngh issue close 3\nEOF",
  "cat > notes.md <<EOF\ngh issue close 3\nEOF\necho done",
  "cat <<-EOF\n\tgh issue close 3\n\tEOF",
  "grep -rn 'gh issue close' docs",
  "cat <<< 'gh issue close 3'",
  "# gh issue close 3",
  "echo ok # gh issue close 3",
  "node /x/ui/server/cli/issuekit.js record 3 --kind qa --from-file r.json",
  "issuekit record 3 --kind qa --from-file r.json",
  "rtk issuekit close 3",
  'node /x/issuekit.js new --title "gh issue create" --from-file n.json',
];

test("issueWriteIn: every write form is refused, naming the form", () => {
  for (const [cmd, form] of VIOLATIONS) assert.equal(rawWrite(cmd), form, cmd);
});

test("issueWriteIn: reads, PRs, other paths, quoted mentions and issuekit pass", () => {
  for (const cmd of VALID) assert.equal(rawWrite(cmd), null, cmd);
});

test("rawIssueWriteDeny names the issuekit command for each need and the shipped path", () => {
  const msg = rawIssueWriteDeny("gh issue comment", "/fw/ui/server/cli/issuekit.js");
  for (const part of [
    "refused for every agent",
    "`gh issue comment`",
    "issuekit record <N> --kind <kind> --from-file <json>",
    "issuekit attempt",
    "issuekit new --title … --from-file <json>",
    "issuekit patch <N> --title … --add-label …",
    "issuekit close <N>",
    "issuekit resolve",
    "node '/fw/ui/server/cli/issuekit.js'",
  ])
    assert.ok(msg.includes(part), part);
});

/** Run the real hook with a payload on stdin. @param {string} command @param {Record<string, unknown>} [extra] */
function hook(command, extra = {}) {
  const input = JSON.stringify({ tool_input: { command }, cwd: project, ...extra });
  const r = spawnSync("node", [GATE], { input, encoding: "utf8", timeout: 20000 });
  assert.equal(r.status, 0, r.stderr);
  if (r.stdout === "") return null;
  const out =
    /** @type {{ hookSpecificOutput: { permissionDecision: string, permissionDecisionReason: string } }} */ (
      parseJSON(r.stdout)
    ).hookSpecificOutput;
  return { decision: out.permissionDecision, reason: out.permissionDecisionReason };
}

const { ISSUEKIT, getActionPolicy } = await import("../server/core/config.js");
const { classifyConsequential } = await import("../server/core/ui-control.js");

/** A small table both layers judge. @type {[string, string | null][]} */
const PARITY = [
  ["gh issue comment 3 -b hi", "gh issue comment"],
  ["rtk gh -R o/r issue close 3", "gh issue close"],
  ["gh api repos/o/r/issues/3/comments -f body=x", "gh api POST repos/o/r/issues/3/comments"],
  [
    "gh api graphql -f query='mutation { addComment(input: {}) { x } }'",
    "gh api graphql addComment",
  ],
  ["gh issue view 3", null],
  ["gh api repos/o/r/issues/3", null],
  ['echo "gh issue close 3"', null],
  ["node /x/issuekit.js record 3 --kind qa --from-file r.json", null],
];

test("the hook DENIES a raw issue write for the main agent and for a sub-agent, with the message", () => {
  for (const extra of [{}, { agent_id: "worker-1" }]) {
    const r = hook("gh issue comment 3 -b hi", extra);
    assert.equal(r?.decision, "deny", JSON.stringify(extra));
    assert.equal(r?.reason, rawIssueWriteDeny("gh issue comment", ISSUEKIT));
    assert.equal(hook("gh issue view 3", extra), null, "a read is silent (allowed)");
  }
});

test("the permission layer and the hook give the same verdict for the same table", () => {
  const policy = getActionPolicy();
  for (const [cmd, form] of PARITY) {
    for (const [agent, extra] of /** @type {const} */ ([
      ["main", {}],
      ["developer", { agent_id: "worker-1" }],
    ])) {
      const server = classifyConsequential(cmd, policy, agent).denials;
      const h = hook(cmd, extra);
      const expected = form === null ? [] : [rawIssueWriteDeny(form, ISSUEKIT)];
      assert.deepEqual(server, expected, `server ${agent}: ${cmd}`);
      assert.deepEqual(h?.decision === "deny" ? [h.reason] : [], expected, `hook ${agent}: ${cmd}`);
    }
  }
});

// ── delivery c: forms the builders' table does not hold ──────────────────────────────────────

/** Written forms the matcher must catch: [command, the form it names]. @type {[string, string][]} */
const WRITTEN = [
  ["gh issue comment 5 -b x", "gh issue comment"],
  ["gh issue comment 5 --body=x", "gh issue comment"],
  ["gh issue edit 5 --add-label bug", "gh issue edit"],
  ["gh -R o/r issue close 5", "gh issue close"],
  ["gh --repo=o/r issue comment 5", "gh issue comment"],
  ["GH_TOKEN=x gh issue comment 5", "gh issue comment"],
  ["env -i gh issue comment 5", "gh issue comment"],
  ["/opt/homebrew/bin/gh issue comment 5", "gh issue comment"],
  ["./gh issue comment 5", "gh issue comment"],
  ["rtk proxy gh issue comment 5", "gh issue comment"],
  ["time gh issue comment 5", "gh issue comment"],
  ["nohup gh issue comment 5 &", "gh issue comment"],
  ["(gh issue comment 5 -b x)", "gh issue comment"],
  ["{ gh issue comment 5 -b x; }", "gh issue comment"],
  ["a && gh issue comment 5", "gh issue comment"],
  ["a || gh issue comment 5", "gh issue comment"],
  ["a ; gh issue comment 5", "gh issue comment"],
  ["a | gh issue comment 5 -F -", "gh issue comment"],
  ["echo a\ngh issue comment 5", "gh issue comment"],
  ["if true; then echo; fi\ngh issue comment 5", "gh issue comment"],
  ["cat <<EOF\nx\nEOF\ngh issue comment 5", "gh issue comment"],
  ["gh issue comment 5 -F - <<EOF\nhi\nEOF", "gh issue comment"],
  ["gh issue comment 5 2>&1", "gh issue comment"],
  ["'gh' issue comment 5", "gh issue comment"],
  ["gh   issue\tcomment 5", "gh issue comment"],
  [
    "gh api -X POST /repos/o/r/issues/5/comments -f body=x",
    "gh api POST /repos/o/r/issues/5/comments",
  ],
  ["gh api --method=patch repos/o/r/issues/5 -f state=closed", "gh api PATCH repos/o/r/issues/5"],
  ["gh api -XPATCH repos/o/r/issues/5 -f state=closed", "gh api PATCH repos/o/r/issues/5"],
  ["gh api repos/o/r/issues/5 -X PATCH -f state=closed", "gh api PATCH repos/o/r/issues/5"],
  ["gh api repos/o/r/issues/5/comments -f body=x", "gh api POST repos/o/r/issues/5/comments"],
  ["gh api repos/o/r/issues/5/comments -F body=@f", "gh api POST repos/o/r/issues/5/comments"],
  [
    "gh api https://api.github.com/repos/o/r/issues/5 -X PATCH",
    "gh api PATCH https://api.github.com/repos/o/r/issues/5",
  ],
  [
    "gh api repos/{owner}/{repo}/issues/5 -X PATCH -f state=closed",
    "gh api PATCH repos/{owner}/{repo}/issues/5",
  ],
  ["gh -R o/r api repos/o/r/issues/5 -X PATCH", "gh api PATCH repos/o/r/issues/5"],
  [
    "gh api --hostname h repos/o/r/issues/5/comments -f body=x",
    "gh api POST repos/o/r/issues/5/comments",
  ],
  [
    "gh api -H 'Accept: x' repos/o/r/issues/5/comments -f body=x",
    "gh api POST repos/o/r/issues/5/comments",
  ],
  ["gh api repos/o/r/issues/5/comments --method POST", "gh api POST repos/o/r/issues/5/comments"],
  ["gh api -X POST repos/o/r/issues/5/comments?x=1", "gh api POST repos/o/r/issues/5/comments?x=1"],
  [
    'gh api graphql -f query=\'mutation{addComment(input:{subjectId:"x",body:"y"}){clientMutationId}}\'',
    "gh api graphql addComment",
  ],
  [
    "gh api graphql -f query='mutation {\n  addComment (input:{})\n{x}}'",
    "gh api graphql addComment",
  ],
  ["gh api graphql -f query='MUTATION { closeIssue(input:{}){x}}'", "gh api graphql closeIssue"],
  ["gh api graphql -f 'query=mutation{addComment(input:{}){x}}'", "gh api graphql addComment"],
  ["gh api graphql -F query='mutation{updateIssue(input:{}){x}}'", "gh api graphql updateIssue"],
  ['gh api graphql -f query="mutation{addComment(input:{}){x}}"', "gh api graphql addComment"],
];

test("matcher: directly written writes are caught, naming the form", () => {
  for (const [cmd, form] of WRITTEN) assert.equal(rawWrite(cmd), form, cmd);
});

/** Reads and unrelated commands that must pass. */
const READS = [
  "gh issue view 5 --comments",
  'gh issue list --search "comment"',
  "gh api repos/o/r/issues/5/comments",
  "gh api -X GET repos/o/r/issues -f state=open",
  'gh api graphql -f query=\'query{repository(owner:"o",name:"r"){issue(number:5){title}}}\'',
  "gh api graphql -f query='query{ repository { issue(number:1){ addCommentFoo } } }'",
  "gh pr comment 5 -b x",
  "gh pr edit 5",
  "gh api -X POST repos/o/r/pulls/5/comments",
  "gh api -X POST repos/o/r/git/refs",
  "gh api -X POST repos/o/r/issues-x/5",
  "gh api -X POST repos/o/r/issues/5/events",
  'git commit -m "fix: gh issue comment is refused"',
  'echo "gh issue edit 5"',
  "echo gh issue comment 5",
  'rtk proxy grep -rn "gh issue comment" plugin',
  "node ui/server/cli/issuekit.js record 5 --kind qa --from-file x.json",
  "issuekit close 5",
  "cat > f <<'EOF'\nx\ngh issue comment 5\nEOF",
  "gh issue-thing comment 5",
  "gh issues comment 5",
  "ghx issue comment 5",
  "gh label create x",
  "gh release create v1",
];

test("matcher: reads, other commands and quoted or heredoc mentions are not caught", () => {
  for (const cmd of READS) assert.equal(rawWrite(cmd), null, cmd);
});

/** @param {string[]} cmds the commands the matcher misses (null) */
const missed = (cmds) => cmds.filter((c) => rawWrite(c) === null);

test("a write after a shell keyword (then / do / else / elif / if / while / until / ! / { / time) is caught", () => {
  assert.deepEqual(
    missed([
      "if true; then gh issue comment 5; fi",
      "while true; do gh issue comment 5; done",
      "for i in 1; do gh issue comment 5; done",
      "if false; then x; else gh issue close 5; fi",
      "if false; then x; elif gh issue close 5; then y; fi",
      "if gh issue close 5; then x; fi",
      "while gh issue comment 5; do x; done",
      "until gh issue comment 5; do x; done",
      "if true\nthen\n  gh issue comment 5\nfi",
      "! gh issue close 5",
      "{ time gh issue close 5; }",
      "if true; then rtk proxy gh issue comment 5; fi",
    ]),
    [],
  );
});

test("a write behind a command wrapper, its options, a leading argument or `--` is caught", () => {
  assert.deepEqual(
    missed([
      "timeout 5 gh issue comment 5",
      "timeout -s KILL 5s gh issue comment 5",
      "timeout --preserve-status 5 gh issue comment 5",
      "nice gh issue comment 5",
      "nice -n 5 gh issue comment 5",
      "nice -5 gh issue comment 5",
      "command -p gh issue comment 5",
      "rtk proxy -- gh issue comment 5",
      "exec gh issue comment 5",
      "exec -a x gh issue comment 5",
      "nohup gh issue comment 5",
      "stdbuf -o0 gh issue comment 5",
      "stdbuf -o 0 gh issue comment 5",
      "caffeinate -i gh issue comment 5",
      "caffeinate -t 60 gh issue comment 5",
      "env -- gh issue comment 5",
      "sudo -- gh issue comment 5",
      "nohup nice -n 5 timeout 9 gh issue close 5",
      "timeout -- 5 gh issue comment 5",
      "timeout -k 1 -- 5s gh issue comment 5",
    ]),
    [],
  );
});

test("reads after the same keywords and wrappers still pass; `command -v` only looks gh up", () => {
  for (const cmd of [
    "if true; then gh issue view 5; fi",
    "while true; do gh issue list; done",
    "if gh issue view 5; then echo ok; fi",
    "if false; then x; else gh issue view 5; fi",
    "timeout 5 gh issue view 5",
    "nice -n 5 gh issue list",
    "rtk proxy -- gh issue view 5",
    "stdbuf -o0 gh api repos/o/r/issues/5",
    "caffeinate -i gh pr comment 5 -b x",
    "command -v gh",
    "command -v gh issue comment 5",
    "then echo gh issue comment 5",
    "timeout 5 echo gh issue close 5",
  ])
    assert.equal(rawWrite(cmd), null, cmd);
});

/** Both layers for one table: [command, the form, or null when allowed]. @type {[string, string | null][]} */
const SIX = [
  ["rtk proxy gh issue edit 5 --add-label bug", "gh issue edit"],
  ["a | gh issue comment 5 -F -", "gh issue comment"],
  ["gh api -XPATCH repos/o/r/issues/5 -f state=closed", "gh api PATCH repos/o/r/issues/5"],
  ["gh pr comment 5 -b x", null],
  ['rtk proxy grep -rn "gh issue comment" plugin', null],
  ["cat > f <<'EOF'\ngh issue comment 5\nEOF", null],
];

test("both layers agree on six more cases, for the main agent and for a sub-agent", () => {
  const policy = getActionPolicy();
  for (const [cmd, form] of SIX) {
    const expected = form === null ? [] : [rawIssueWriteDeny(form, ISSUEKIT)];
    for (const [agent, extra] of /** @type {const} */ ([
      ["main", {}],
      ["developer", { agent_id: "worker-2" }],
    ])) {
      assert.deepEqual(
        classifyConsequential(cmd, policy, agent).denials,
        expected,
        `server ${agent}: ${cmd}`,
      );
      const h = hook(cmd, extra);
      assert.deepEqual(h?.decision === "deny" ? [h.reason] : [], expected, `hook ${agent}: ${cmd}`);
    }
  }
});

// #124: the hook reads the way of working through branch-doctrine.js, never the old
// `.xenomoon/branch-model` file. Push and branch creation under the default `ask` policy.
test("the hook relaxes by the waysOfWorking block; an old branch-model file alone gates all", () => {
  const block = mkdtempSync(path.join(os.tmpdir(), "xm-ways-hook-"));
  const old = mkdtempSync(path.join(os.tmpdir(), "xm-old-hook-"));
  try {
    for (const dir of [block, old]) mkdirSync(path.join(dir, ".xenomoon"));
    const ways = { way: "pr-into-main", main: "main", goLive: "ci" };
    writeFileSync(
      path.join(block, ".xenomoon", "settings.json"),
      JSON.stringify({ waysOfWorking: ways }),
    );
    writeFileSync(path.join(old, ".xenomoon", "branch-model"), "pr-main\nprod=main\n");
    const at = (/** @type {string} */ cwd, /** @type {string} */ cmd) => hook(cmd, { cwd });
    assert.equal(at(block, "git push origin feat/1"), null, "a work-branch push is routine");
    assert.equal(at(block, "git push origin main")?.decision, "ask", "a push to main asks");
    assert.equal(at(block, "git checkout -b feat/2"), null, "a pull-request way sanctions it");
    for (const cmd of ["git push origin feat/1", "git push origin main", "git checkout -b x"])
      assert.equal(at(old, cmd)?.decision, "ask", cmd);
    assert.match(at(old, "git checkout -b x")?.reason ?? "", /`waysOfWorking` block/);
  } finally {
    for (const dir of [block, old]) rmSync(dir, { recursive: true, force: true });
  }
});
