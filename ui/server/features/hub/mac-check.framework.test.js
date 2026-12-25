// The part "Framework code" of the weekly Mac check (#255) with a fake runner (git and claude), a
// fake clock, a temp home and a temp folder: no test clones over the network, starts claude, reads
// the real ~/.xenomoon or waits on a real timer. Every finding here is made up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { RETRY_MS, WEEK_MS, makeMacCheck, readState } from "./mac-check.js";
import { ASKED_FILES, codeReview, frameworkDir } from "./mac-check.framework.js";
import { claudeArgs } from "../../cli/weekly-health.js";
import { SKILL_CLEAN } from "./mac-check-test-support.js";

const T0 = Date.parse("2026-12-25T12:00:00.000Z");
const PROJECT = "/made-up/alpha-app";
const URL = "https://example.invalid/alpha-app.git";
const MESSAGE_BODY = "Read the report on the hub page.";

/** Two made-up findings: a high one in src/f0.js and a medium one in src/f1.js. */
const FINDINGS = [
  {
    severity: "medium",
    kind: "xss",
    file: "src/f1.js",
    function: "alphaShow",
    line: 3,
    title: "Made-up title M",
    why: "made-up why",
    fix: "made-up fix",
  },
  {
    severity: "high",
    kind: "injection",
    file: "src/f0.js",
    function: "alphaRun",
    line: 7,
    title: "Made-up title H",
    why: "made-up why",
    fix: "made-up fix",
  },
];

/** @param {string} prefix */
const tempDir = (prefix) => mkdtempSync(path.join(tmpdir(), prefix));

/** Claude's stream-json record: a Read of each of the first `opened` code files, then the result.
 * @param {string} copy @param {number} opened @param {unknown[]} findings */
function record(copy, opened, findings) {
  const lines = [];
  for (let i = 0; i < opened; i += 1) {
    const id = `t${i}`;
    const input = { file_path: path.join(copy, `src/f${i}.js`) };
    lines.push({
      type: "assistant",
      message: { content: [{ type: "tool_use", id, name: "Read", input }] },
    });
    lines.push({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id }] } });
  }
  lines.push({ type: "result", structured_output: { findings } });
  return lines.map((l) => JSON.stringify(l)).join("\n");
}

/**
 * A runner for git and claude. git: an origin URL, a clone that writes `files` code files, their
 * list. claude: the framework review answers from `review`, the fixed checks answer clean.
 * @param {{ files?: number, opened?: number, findings?: unknown[], claudeCode?: number, cloneCode?: number, skillCode?: number, doctor?: string }} o */
function fakeRun(o = {}) {
  const { files = 10, opened = 10, findings = FINDINGS, claudeCode = 0, cloneCode = 0 } = o;
  /** @type {Parameters<import("./mac-check.js").Runner>[0][]} */
  const calls = [];
  let copy = "";
  /** @type {import("./mac-check.js").Runner} */
  const run = async (c) => {
    calls.push(c);
    const ok = { code: 0, stdout: "", stderr: "", timedOut: false };
    if (c.command === "git" && c.args.includes("get-url")) return { ...ok, stdout: `${URL}\n` };
    if (c.command === "git" && c.args[0] === "clone") {
      copy = c.args.at(-1) ?? "";
      mkdirSync(path.join(copy, "src"), { recursive: true });
      for (let i = 0; i < files; i += 1)
        writeFileSync(
          path.join(copy, `src/f${i}.js`),
          "function alphaRun() {}\nfunction alphaShow() {}\n",
        );
      return { ...ok, code: cloneCode };
    }
    if (c.command === "git") {
      const names = Array.from({ length: files }, (_, i) => `src/f${i}.js`);
      return { ...ok, stdout: [...names, "README.md"].join("\0") };
    }
    if (c.args[1]?.startsWith("Review the code repository"))
      return { ...ok, code: claudeCode, stdout: record(copy, opened, findings) };
    if (c.args[1] === "/skill-doctor")
      return { ...ok, code: o.skillCode ?? 0, stdout: SKILL_CLEAN };
    if (c.args[1] === "/doctor")
      return { ...ok, stdout: JSON.stringify({ subtype: "success", result: "No problems." }) };
    return { ...ok, stdout: o.doctor ?? "No installation issues found." };
  };
  return { run, calls, copy: () => copy };
}

/** A Mac check on a temp home with the framework at PROJECT (or none).
 * @param {{ run: import("./mac-check.js").Runner, project?: string | null, home?: string, now?: number }} o */
function setup({ run, project = PROJECT, home = tempDir("mac-fw-home-"), now = T0 }) {
  /** @type {{ title: string, body: string }[]} */
  const told = [];
  const shown = { value: true };
  const tmp = tempDir("mac-fw-tmp-");
  const check = makeMacCheck({
    home,
    platform: "darwin",
    now: () => now,
    run,
    env: { PATH: "/usr/bin", HOME: home, ANTHROPIC_API_KEY: "made-up-key" },
    tmp,
    announce: async (text) => {
      told.push(text);
      return shown.value;
    },
    framework: () => project,
  });
  const dir = path.join(home, ".xenomoon", "mac-check");
  const state = () => readState(path.join(dir, "state.json"));
  return { check, told, shown, tmp, home, state };
}

test("frameworkDir: the first hub project of the domain framework, else null", () => {
  const rows = [
    { domain: "webapp", project: "/made-up/alpha-site" },
    { domain: "framework", project: PROJECT },
    { domain: "framework", project: "/made-up/alpha-two" },
  ];
  assert.equal(frameworkDir(rows), PROJECT);
  assert.equal(frameworkDir([{ domain: null, project: "/made-up/alpha-site" }]), null);
});

test("new holes: one message with their number and worst severity only; the report holds them in full, the view only the count", async () => {
  const fake = fakeRun();
  const s = setup({ run: fake.run });
  await s.check.round();
  assert.deepEqual(s.told, [
    { title: "Framework code: 2 new holes, worst: high", body: MESSAGE_BODY },
  ]);
  assert.deepEqual(s.check.view(), {
    state: "ok",
    checkedAt: "2026-12-25T12:00:00.000Z",
    news: 0,
    code: 2,
  });
  assert.deepEqual(s.state().known.sort(), [
    "hole:injection:src/f0.js:alphaRun",
    "hole:xss:src/f1.js:alphaShow",
  ]);
  const report = s.check.report() ?? "";
  assert.match(report, /Result: good\n/);
  assert.match(report, /=== Framework code ===\nFramework code: 2 new holes, worst: high\n/);
  assert.match(report, /Claude opened 10 of 10 code files\./);
  for (const t of ["Made-up title H", "Made-up title M", "src/f0.js:7 alphaRun"])
    assert.ok(report.includes(t), `the private report has ${t}`);
  const outside = JSON.stringify([s.told, s.check.view()]);
  for (const t of ["Made-up", "src/", "alpha", "injection", "xss"])
    assert.ok(!outside.includes(t), `no ${t} in the message or the view`);
});

test("a second run repeats no told hole; a message not shown (false) comes again at the next run", async () => {
  const fake = fakeRun();
  const first = setup({ run: fake.run });
  first.shown.value = false;
  await first.check.round();
  assert.equal(first.told.length, 1);
  assert.deepEqual(first.state().known, [], "not shown: not known");
  const again = setup({ run: fake.run, home: first.home, now: T0 + WEEK_MS });
  await again.check.round();
  assert.deepEqual(
    again.told.map((t) => t.title),
    ["Framework code: 2 new holes, worst: high"],
  );
  const third = setup({ run: fake.run, home: first.home, now: T0 + 2 * WEEK_MS });
  await third.check.round();
  assert.deepEqual(third.told, [], "told holes are not told again");
  assert.equal(third.check.view()?.code, 0);
  assert.match(third.check.report() ?? "", /Framework code: no new holes\n/);
});

test("no framework project: the report says not checked, nothing is cloned and the round is good", async () => {
  const fake = fakeRun();
  const s = setup({ run: fake.run, project: null });
  await s.check.round();
  assert.match(s.check.report() ?? "", /Framework code: not checked/);
  assert.equal(fake.calls.filter((c) => c.command === "git").length, 0);
  assert.equal(fake.calls.length, 3, "only the three fixed checks");
  assert.deepEqual(s.check.view(), { state: "ok", checkedAt: "2026-12-25T12:00:00.000Z", news: 0 });
  assert.deepEqual(s.told, []);
});

test("fewer opened files than half of min(80, code files) fail the part; half is enough", async () => {
  const tmp = tempDir("mac-fw-review-");
  const env = { PATH: "/usr/bin" };
  const signal = new AbortController().signal;
  /** @param {number} files @param {number} opened */
  const review = (files, opened) =>
    codeReview({ run: fakeRun({ files, opened }).run, env, tmp, signal, project: PROJECT });
  assert.equal(ASKED_FILES, 80);
  assert.equal((await review(10, 4)).state, "failed", "10 code files: 4 is fewer than 5");
  assert.equal((await review(10, 5)).state, "good");
  assert.equal((await review(100, 39)).state, "failed", "100 code files: 39 is fewer than 40");
  assert.equal((await review(100, 40)).state, "good");
  assert.equal((await review(10, 0)).state, "failed", "nothing opened");
});

test("a failed part is a bad try, while the fixed checks' new points are still told", async () => {
  const fake = fakeRun({ opened: 0, doctor: "Invalid settings\n  - hooks: Unknown key\n" });
  const s = setup({ run: fake.run });
  await s.check.round();
  const report = s.check.report() ?? "";
  assert.match(
    report,
    /Result: bad try 1 of 2 \(framework code: Claude opened fewer than 5 code files\)/,
  );
  assert.match(report, /Framework code: failed \(Claude opened fewer than 5 code files\)\n/);
  assert.deepEqual(
    s.told,
    [{ title: "Mac check: 1 new point", body: MESSAGE_BODY }],
    "no hole message",
  );
  assert.deepEqual(s.state().known, ["install:- hooks: Unknown key"]);
  assert.deepEqual([s.state().tries, s.state().nextAt], [1, T0 + RETRY_MS]);
  assert.equal(s.check.view(), null, "a first bad try shows no result yet");
});

test("new holes are told while a fixed check fails; known is saved on the bad try and the retry repeats none", async () => {
  const fake = fakeRun({ skillCode: 1 });
  const s = setup({ run: fake.run });
  await s.check.round();
  assert.deepEqual(
    s.told.map((t) => t.title),
    ["Framework code: 2 new holes, worst: high"],
  );
  assert.deepEqual([s.state().tries, s.state().known.length], [1, 2]);
  const retry = setup({ run: fake.run, home: s.home, now: T0 + RETRY_MS });
  await retry.check.round();
  assert.deepEqual(retry.told, [{ title: "Mac check failed", body: MESSAGE_BODY }]);
  assert.equal(retry.state().known.length, 2, "failed() keeps known");
});

test("the copy is deleted after the run, also when Claude or the clone fails", async () => {
  for (const o of [{}, { claudeCode: 1 }, { cloneCode: 128 }]) {
    const fake = fakeRun(o);
    const s = setup({ run: fake.run });
    await s.check.round();
    assert.ok(fake.copy(), "a clone was made");
    assert.deepEqual(
      readdirSync(s.tmp),
      [],
      `nothing left in the temp folder (${JSON.stringify(o)})`,
    );
  }
});

test("git and Claude get the clone of main, the review flags, an empty folder and no API key", async () => {
  const fake = fakeRun();
  const s = setup({ run: fake.run });
  await s.check.round();
  const copy = fake.copy();
  const git = fake.calls.filter((c) => c.command === "git").map((c) => c.args);
  assert.deepEqual(git, [
    ["-C", PROJECT, "remote", "get-url", "origin"],
    ["clone", "--depth", "1", "--branch", "main", "--", URL, copy],
    ["-C", copy, "ls-files", "-z"],
  ]);
  const claude = fake.calls.find((c) => c.args[1]?.startsWith("Review the code repository"));
  assert.deepEqual(claude?.args, claudeArgs(copy));
  assert.ok(claude?.args.includes("sonnet"));
  assert.equal(claude?.cwd, path.join(path.dirname(copy), "work"));
  assert.equal(claude?.limitMs, 40 * 60 * 1000);
  assert.equal(claude?.env.ANTHROPIC_API_KEY, undefined);
  assert.equal(claude?.env.DISABLE_AUTOUPDATER, "1");
});
