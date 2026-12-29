// `issuekit size` (#324): added plus removed lines of the issue's own commits, everything
// uncommitted and the new files, per repo, with a fake git (no real repo is read); and the review
// fields of an issue on the small route.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "../../lib/test-temp-dir.js";
import { numstatLines, recordCount, repoCount, repoDirs, sizeLine, smallRouteFields, strictGitOver } from "./issuekit-size.js"; // prettier-ignore
import { cmdRecord } from "./issuekit-record.js";
import { parseObject } from "./issuekit-lib.js";
import { asProjectServer } from "../core/gh-identity-test-support.js";

after(asProjectServer("acme-bot"));

const A = "a".repeat(40);
const B = "b".repeat(40);

/** A fake git: answers by the first argument (`show <sha>`, `rev-list <range>`, `rev-parse <dir>
 * <last arg>`); a key in `fail` throws as a failed git read; records every call.
 * @param {Record<string, string>} out @param {string[][]} calls @param {string[]} [fail] */
const fakeGit =
  (out, calls, fail = []) =>
  (/** @type {string[]} */ args, /** @type {string} */ cwd) => {
    calls.push(args);
    const first = args[0] ?? "";
    const key = first === "show" || first === "rev-list" ? `${first} ${args.at(-1)}` : first === "rev-parse" ? `rev-parse ${cwd} ${args.at(-1)}` : first; // prettier-ignore
    if (fail.includes(key)) throw new Error(`git ${args.join(" ")} failed`);
    return out[key] ?? "";
  };

test("size: numstat counts added plus removed; a binary file counts nothing", () => {
  assert.equal(numstatLines("3\t2\ta.js\n-\t-\tlogo.png\n10\t0\tb.js"), 15);
  assert.equal(numstatLines(""), 0);
});

const C = "c".repeat(40);
/** `git log --format=%H%x1f%B%x1e` output of `[sha, message]` pairs. @param {[string, string][]} cs */
const logOf = (cs) => cs.map(([sha, msg]) => `${sha}\x1f${msg}\n\x1e`).join("\n");
const SHOWS = { [`show ${A}`]: "4\t1\tui/a.js", [`show ${B}`]: "2\t2\tui/b.js", [`show ${C}`]: "50\t0\tui/c.js" }; // prettier-ignore
/** @param {import("../../lib/github-context.js").IssueRefForm} form @param {ReturnType<typeof fakeGit>} git */
const w = (form, git) => ({ issue: "84", form, git, read: () => "" });

test("size: the issue's own commits, the uncommitted change and the new files are summed", () => {
  /** @type {string[][]} */
  const calls = [];
  const git = fakeGit(
    {
      log: logOf([
        [A, "fix: a (#84)"],
        [B, "test: b (#84, slice 2)"],
        [C, "fix: c (#841)"],
      ]),
      ...SHOWS,
      "rev-list origin/main..HEAD": "3",
      diff: "1\t1\tui/c.js",
      "ls-files": "ui/new.js\nui/empty.js",
    },
    calls,
  );
  /** @type {Record<string, string>} */
  const files = { "/r/ui/new.js": "one\ntwo\nthree", "/r/ui/empty.js": "" };
  const c = repoCount("/r", "main", { issue: "84", form: "hash", git, read: (f) => files[f] ?? "" }); // prettier-ignore
  assert.deepEqual(c, { dir: "/r", commits: 9, uncommitted: 2, added: 3 }, "#841 is not #84");
  const log = calls.find((a) => a[0] === "log") ?? [];
  assert.ok(log.includes("^origin/main"), "not the base branch's commits");
  assert.deepEqual(
    calls.find((a) => a[0] === "diff"),
    ["diff", "HEAD", "--numstat"],
  );
});

test("size: a project whose issues live in another repo cites (issue N): those commits are counted, (#N) ones are not", () => {
  const msgs = logOf([
    [A, "fix: a (issue 84)"],
    [B, "fix: b (#84)"],
  ]);
  const git = fakeGit({ log: msgs, ...SHOWS, "rev-list origin/main..HEAD": "2" }, []);
  assert.equal(repoCount("/r", "main", w("words", git)).commits, 5);
  assert.equal(repoCount("/r", "main", w("hash", git)).commits, 4);
});

test("size: HEAD equal to the target (already pushed): the commits in HEAD's history that cite the issue count", () => {
  /** @type {string[][]} */
  const calls = [];
  const git = fakeGit({ log: logOf([[A, "fix: a (#84)"]]), ...SHOWS, "rev-list origin/main..HEAD": "0", "rev-list HEAD..origin/main": "0" }, calls); // prettier-ignore
  assert.deepEqual(repoCount("/r", "main", w("hash", git)), { dir: "/r", commits: 5, uncommitted: 0, added: 0 }); // prettier-ignore
  const log = calls.find((a) => a[0] === "log") ?? [];
  assert.equal(log.at(-1), "HEAD");
  assert.ok(!log.some((a) => a.startsWith("^")), log.join(" "));
});

test("size: with no base known, the commits on no remote branch", () => {
  /** @type {string[][]} */
  const calls = [];
  repoCount("/r", null, w("hash", fakeGit({}, calls)));
  const log = calls.find((a) => a[0] === "log") ?? [];
  assert.deepEqual(log.slice(-3), ["HEAD", "--not", "--remotes"]);
});

test("size: the line names each repo and says when the change is over 20", () => {
  const repo = (/** @type {string} */ dir, /** @type {number} */ n) => ({ dir, commits: n, uncommitted: 0, added: 0 }); // prettier-ignore
  assert.equal(sizeLine("84", { total: 5, repos: [repo("/w/alpha-app", 5)] }), "#84: 5 changed lines (alpha-app: commits 5, uncommitted 0, new files 0)"); // prettier-ignore
  assert.match(sizeLine("84", { total: 21, repos: [repo("/w/x", 20), repo("/w/y", 1)] }), /^#84: 21 changed lines \(x: .*; y: .*\); over 20: the review needs a line on the size$/); // prettier-ignore
});

/** A board whose #7 flow is on `route`. @param {string | undefined} route */
const board = (route) => /** @type {import("../../lib/types.js").Task[]} */ ([{ id: "t1", kind: "flow", status: "in_progress", owner: "agent", title: "#7", created: "", flow: { issue: "7", at: "review", triage: 0, fix: 0, ...(route ? { route } : {}) } }]); // prettier-ignore

test("size: a review on the small route gets the count; another kind or route does not; a given count is refused", () => {
  const fields = { verdict: "pass" };
  const count = () => ({ total: 34 });
  assert.deepEqual(smallRouteFields({ kind: "review", fields, issue: "7", board: () => board("small"), count }), { fields: { verdict: "pass", changedLines: "34" } }); // prettier-ignore
  assert.deepEqual(smallRouteFields({ kind: "review", fields, issue: "7", board: () => board(undefined), count }), { fields }); // prettier-ignore
  assert.deepEqual(smallRouteFields({ kind: "qa", fields, issue: "7", board: () => board("small"), count }), { fields }); // prettier-ignore
  const given = smallRouteFields({ kind: "review", fields: { changedLines: "3" }, issue: "7", board: () => board("small"), count }); // prettier-ignore
  assert.match(
    "error" in given ? given.error : "",
    /"changedLines" is counted by issuekit \(issuekit size 7\)/,
  );
  const failed = smallRouteFields({ kind: "review", fields, issue: "7", board: () => board("small"), count: () => ({ error: "the changed lines cannot be counted: x" }) }); // prettier-ignore
  assert.deepEqual(failed, { error: "the changed lines cannot be counted: x" });
});

// ── the count a review record writes ──────────────────────────────────────────

const ROOT = realpathSync(testTempDir("ik-size-"));

test("record count: no recorded target branch, a failed git read, or a target that contains HEAD refuse with a fixed head", () => {
  /** @type {string[][]} */
  const calls = [];
  const plain = { [`rev-parse ${ROOT} --show-toplevel`]: ROOT };
  const form = () => /** @type {const} */ ("hash");
  const noBase = recordCount("84", ROOT, { git: fakeGit(plain, calls), baseOf: () => null, form });
  assert.match("error" in noBase ? noBase.error : "", /^the changed lines cannot be counted: .* has no recorded target branch/); // prettier-ignore
  const contains = recordCount("84", ROOT, { git: fakeGit({ ...plain, "rev-list HEAD..origin/main": "3", "rev-list origin/main..HEAD": "0" }, calls), baseOf: () => "main", form }); // prettier-ignore
  assert.match("error" in contains ? contains.error : "", /origin\/main contains HEAD of .*: nothing to count against/); // prettier-ignore
  const ok = recordCount("84", ROOT, { git: fakeGit({ ...plain, diff: "2\t1\ta.js" }, calls), baseOf: () => "main", form }); // prettier-ignore
  assert.deepEqual(ok, { total: 3 });
});

test("record count: the production git refuses a git that exits nonzero with no output", () => {
  /** @type {string[][]} */
  const seen = [];
  /** @type {typeof import("./issuekit-lib.js").run} */
  const runCmd = (_cmd, args) => {
    seen.push(args);
    return { status: 128, out: "", err: "" };
  };
  const failed = recordCount("84", ROOT, { git: strictGitOver(runCmd), baseOf: () => "main", form: () => "hash" }); // prettier-ignore
  assert.match("error" in failed ? failed.error : "", /^the changed lines cannot be counted: git rev-parse --show-toplevel failed in .*: exit 128$/); // prettier-ignore
  assert.equal(seen.length, 1);
});

test("record count: the agent's --base never reaches the count; the recorded target does", () => {
  const dir = realpathSync(testTempDir("ik-size-rec-"));
  mkdirSync(path.join(dir, ".xenomoon"), { recursive: true });
  writeFileSync(path.join(dir, ".issuekit.json"), JSON.stringify({ repo: "octo/app" }));
  writeFileSync(path.join(dir, ".xenomoon", "settings.json"), JSON.stringify({ github: { user: "acme-bot", commitEmail: "dev@example.invalid" } })); // prettier-ignore
  writeFileSync(path.join(dir, ".xenomoon", "tasks.json"), JSON.stringify(board("small")));
  /** @type {string[][]} */
  const calls = [];
  const git = fakeGit({ [`rev-parse ${dir} --show-toplevel`]: dir, "rev-list origin/main..HEAD": "1", diff: "1\t0\ta.js" }, calls); // prettier-ignore
  /** @type {string[]} */
  const bodies = [];
  /** @type {import("./issuekit-record.js").GhFn} */
  const gh = (args, opts) => {
    const b = /** @type {{ body?: string } | null} */ (parseObject(opts?.input ?? ""));
    if (args.includes("POST") && b?.body) bodies.push(b.body);
    return { status: 0, out: JSON.stringify({ id: 904 }), err: "" };
  };
  const review = { verdict: "pass", probed: "the diff", findings: ["none"], testGuardsBug: "yes — red before", head: "aaaaaaa", verified: "a".repeat(40), content: "a".repeat(40), unitTest: ["none — text only"] }; // prettier-ignore
  cmdRecord(["7"], { kind: "review", "from-file": "-", base: "evil" }, { gh, cwd: dir, log: () => {}, readInput: () => JSON.stringify(review), size: { git, baseOf: () => "main" } }); // prettier-ignore
  const log = calls.find((a) => a[0] === "log") ?? [];
  assert.ok(log.includes("^origin/main") && !log.some((a) => a.includes("evil")), log.join(" "));
  assert.match(bodies[0] ?? "", /\*\*CHANGED LINES:\*\* 1\n/);
});

test("record count: run in a linked worktree of a workspace child, the worktree is counted for that child", () => {
  const ws = realpathSync(testTempDir("ik-size-ws-"));
  mkdirSync(path.join(ws, ".xenomoon"), { recursive: true });
  const repos = [{ name: "alpha-app", path: "alpha-app", remote: "" }, { name: "alpha-site", path: "alpha-site", remote: "" }]; // prettier-ignore
  writeFileSync(
    path.join(ws, ".xenomoon", "workspace.json"),
    JSON.stringify({ version: 1, repos }),
  );
  const app = path.join(ws, "alpha-app");
  const site = path.join(ws, "alpha-site");
  const tree = path.join(ws, "alpha-app-84");
  for (const d of [app, site, tree]) mkdirSync(d, { recursive: true });
  const common = "--git-common-dir";
  /** @type {string[][]} */
  const calls = [];
  const git = fakeGit(
    {
      [`rev-parse ${tree} --show-toplevel`]: tree,
      [`rev-parse ${tree} ${common}`]: path.join(app, ".git"),
      [`rev-parse ${app} ${common}`]: path.join(app, ".git"),
      [`rev-parse ${site} ${common}`]: path.join(site, ".git"),
    },
    calls,
  );
  assert.deepEqual(repoDirs(tree, git), [tree, site]);
});
