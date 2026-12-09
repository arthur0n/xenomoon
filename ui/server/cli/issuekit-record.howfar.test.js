// `issuekit record --kind contract` takes How far only from the owner's answered `how-far` task
// of the same repo and issue (#124). A fake gh records every call; each project is a temp folder.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { boardFile, cmdRecord } from "./issuekit-record.js";
import { answerHowFar } from "./issuekit-record.fixture.js";

/** @typedef {{ args: string[], input?: string }} Call */

const contract = {
  what: "the board keeps every slice",
  why: "slices vanish",
  doneWhen: ["the board shows all slices"],
  notInScope: "styling",
  howFar: "merged",
  proof: "open the board",
  businessRules: ['"keep it short"'],
};

const project = () => realpathSync(mkdtempSync(path.join(tmpdir(), "record-howfar-")));

/** Runs the contract record with a fake gh; the gh calls and the refusal (or undefined).
 * @param {string} cwd @param {Record<string, unknown>} [fields] */
function run(cwd, fields = contract) {
  /** @type {Call[]} */
  const calls = [];
  /** @param {string[]} args @param {{ input?: string }} [opts] */
  const gh = (args, opts) => {
    calls.push({ args, input: opts?.input });
    if (args[0] === "issue") return { status: 0, out: "", err: "" };
    return { status: 0, out: JSON.stringify({ body: "" }), err: "" };
  };
  try {
    cmdRecord(
      ["7"],
      { kind: "contract", "from-file": "-", repo: "octo/app" },
      { gh, cwd, log: () => {}, readInput: () => JSON.stringify(fields) },
    );
  } catch (e) {
    return { calls, error: /** @type {Error} */ (e).message };
  }
  return { calls, error: undefined };
}

/** @param {Call[]} calls */
const bodyEdit = (calls) => calls.find((c) => c.args[0] === "issue" && c.args[1] === "edit");

test("pass: the owner answered `merged` and the line says merged → the body is written", () => {
  const r = run(answerHowFar(project(), "merged"));
  assert.equal(r.error, undefined);
  assert.match(bodyEdit(r.calls)?.input ?? "", /^How far: merged\b/m);
});

test("refused, no gh call: no answered how-far task — the message names the ask tool", () => {
  const r = run(project());
  assert.match(
    r.error ?? "",
    /has not answered How far for octo\/app#7: ask with the ask tool, kind: "how-far", issue 7/,
  );
  assert.deepEqual(r.calls, []);
});

test("refused, no gh call: an unanswered how-far task does not count", () => {
  const d = answerHowFar(project(), "merged");
  const file = /** @type {string} */ (boardFile(d));
  writeFileSync(file, JSON.stringify([{ kind: "question", preset: "how-far", repo: "octo/app", issue: 7, created: "x" }])); // prettier-ignore
  const r = run(d);
  assert.match(r.error ?? "", /has not answered How far/);
  assert.deepEqual(r.calls, []);
});

test("refused, no gh call: another repo's or another issue's answer is not accepted", () => {
  const d = answerHowFar(project(), "merged", { repo: "octo/other" });
  answerHowFar(d, "merged", { issue: 8 });
  const r = run(d);
  assert.match(r.error ?? "", /has not answered How far for octo\/app#7/);
  assert.deepEqual(r.calls, []);
});

test("the repo is compared case-insensitively: Octo/App's answer counts for octo/app", () => {
  assert.equal(run(answerHowFar(project(), "merged", { repo: "Octo/App" })).error, undefined);
});

test("refused, no gh call: the line differs from the answer — both are named", () => {
  const r = run(answerHowFar(project(), "go live"));
  assert.match(
    r.error ?? "",
    /How far is "merged" but the owner answered "go live": write "howFar": "go live"/,
  );
  assert.deepEqual(r.calls, []);
});

test("refused, no gh call: a free-text answer is not a How far value", () => {
  const r = run(answerHowFar(project(), "ship it when ready"));
  assert.match(
    r.error ?? "",
    /answer "ship it when ready" is not one of no commit \| .* \| merged to main \| go live:/,
  );
  assert.deepEqual(r.calls, []);
});

test("newest answer wins: an older `go live` then a newer `merged` → merged passes, go live is refused", () => {
  const d = answerHowFar(project(), "go live", { created: "2026-12-01T00:00:00.000Z" });
  answerHowFar(d, "merged", { created: "2026-12-02T00:00:00.000Z" });
  assert.equal(run(d).error, undefined);
  const r = run(d, { ...contract, howFar: "go live" });
  assert.match(r.error ?? "", /How far is "go live" but the owner answered "merged"/);
});

test("a new stop label answered by the owner passes; the same line against another answer is refused", () => {
  const howFar = "pull request to main opened";
  const r = run(answerHowFar(project(), howFar), { ...contract, howFar });
  assert.equal(r.error, undefined);
  assert.match(bodyEdit(r.calls)?.input ?? "", /^How far: pull request to main opened\b/m);
  const refused = run(answerHowFar(project(), "merged to main"), { ...contract, howFar });
  assert.match(
    refused.error ?? "",
    /How far is "pull request to main opened" but the owner answered "merged to main"/,
  );
  assert.deepEqual(refused.calls, []);
});

test("refused before any gh call: an omitted How far line (the template requires it)", () => {
  const { howFar: _, ...rest } = contract;
  const r = run(answerHowFar(project(), "merged"), rest);
  assert.match(r.error ?? "", /"howFar" is missing/);
  assert.deepEqual(r.calls, []);
});

test("a workspace child repo with no board of its own reads the bound parent's board", () => {
  const root = answerHowFar(project(), "merged");
  const child = path.join(root, "app");
  mkdirSync(child);
  const repos = [{ name: "app", path: "app", remote: "git@github.com:octo/app.git" }];
  writeFileSync(
    path.join(root, ".xenomoon", "workspace.json"),
    JSON.stringify({ version: 1, repos }),
  );
  assert.equal(boardFile(child), path.join(root, ".xenomoon", "tasks.json"));
  assert.equal(run(child).error, undefined);
  assert.equal(boardFile(project()), null, "no board anywhere → null");
});

test("refused, no gh call: a forged answer on a workspace child's own board is never read", () => {
  const root = project();
  const child = answerHowFar(path.join(root, "app"), "merged");
  mkdirSync(path.join(root, ".xenomoon"), { recursive: true });
  const repos = [{ name: "app", path: "app", remote: "git@github.com:octo/app.git" }];
  writeFileSync(path.join(root, ".xenomoon", "workspace.json"), JSON.stringify({ version: 1, repos })); // prettier-ignore
  assert.equal(boardFile(child), null, "the parent has no board; the child's is not a fallback");
  const r = run(child);
  assert.match(r.error ?? "", /has not answered How far for octo\/app#7/);
  assert.deepEqual(r.calls, []);
});

test("other kinds are unchanged: a triage needs no board", () => {
  /** @type {Call[]} */
  const calls = [];
  const gh = (/** @type {string[]} */ args) => {
    calls.push({ args });
    return { status: 0, out: args.includes("POST") ? '{"id":9}' : "[[]]", err: "" };
  };
  cmdRecord(
    ["7"],
    { kind: "triage", "from-file": "-", repo: "octo/app" },
    { gh, cwd: project(), log: () => {}, readInput: () => JSON.stringify({ summary: "s", severity: "high", area: "hub", confidence: "high" }) }, // prettier-ignore
  );
  assert.ok(calls.some((c) => c.args.includes("POST")));
});

test("a worktree outside the project reads the main checkout's board (#103)", () => {
  const main = answerHowFar(project(), "merged");
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")),
  );
  /** @param {string[]} args */
  const git = (args) => {
    const id = ["-c", "user.name=t", "-c", "user.email=t@t"];
    const r = spawnSync("git", [...id, ...args], { cwd: main, env, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
  };
  git(["init", "-q"]);
  git(["commit", "-q", "--allow-empty", "-m", "init"]);
  const wt = path.join(project(), "wt");
  git(["worktree", "add", "-q", "--detach", wt]);
  const r = run(wt);
  assert.equal(r.error, undefined);
  assert.ok(bodyEdit(r.calls));
});
