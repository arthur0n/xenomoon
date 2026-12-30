// The part "Framework code" of the weekly Mac check (#255) with a fake runner (git and claude), a
// fake clock, a temp home and a temp folder: no test clones over the network, starts claude, reads
// the real ~/.xenomoon or waits on a real timer. Every finding here is made up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "../../../lib/test-temp-dir.js";
import { RETRY_MS, WEEK_MS, makeMacCheck, readState } from "./mac-check.js";
import {
  AREAS,
  AREA_FILES,
  AREA_THREW,
  ASKED_FILES,
  areaArgs,
  areaFiles,
  codeReview,
  frameworkDir,
} from "./mac-check.framework.js";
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
const tempDir = (prefix) => testTempDir(prefix);

/** Claude's stream-json record: a Read of each of `reads`, then the result.
 * @param {string} copy @param {string[]} reads @param {unknown[]} findings */
function record(copy, reads, findings) {
  const lines = [];
  for (const [i, rel] of reads.entries()) {
    const id = `t${i}`;
    const input = { file_path: path.join(copy, rel) };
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
 * A runner for git and claude. git: an origin URL, a clone that writes the code files `names`
 * (default `files` files under src/), their list. claude: each area's review opens the first
 * `opened` files of its own area and answers `findings`; an area whose prompt holds `failArea`
 * exits 1; the fixed checks answer clean.
 * `throwArea` rejects; with `findIn` only the area whose prompt holds it answers `findings`.
 * @param {{ files?: number, names?: string[], opened?: number, findings?: unknown[], claudeCode?: number, cloneCode?: number, skillCode?: number, doctor?: string, failArea?: string, throwArea?: string, findIn?: string }} o */
function fakeRun(o = {}) {
  const { files = 10, opened = 10, findings = FINDINGS, claudeCode = 0, cloneCode = 0 } = o;
  const names = o.names ?? Array.from({ length: files }, (_, i) => `src/f${i}.js`);
  /** @type {Parameters<import("./mac-check.js").Runner>[0][]} */
  const calls = [];
  let copy = "";
  /** An area's review: the first `opened` files of its own area, `findings`; exit 1 for failArea.
   * @param {string} prompt */
  const answer = (prompt) => {
    const mine = areaFiles(names).find((a) => prompt.includes(a.part))?.files ?? [];
    if (o.throwArea && prompt.includes(o.throwArea)) throw new Error("made-up runner error");
    const code = o.failArea && prompt.includes(o.failArea) ? 1 : claudeCode;
    const found = !o.findIn || prompt.includes(o.findIn) ? findings : [];
    return { code, stdout: record(copy, mine.slice(0, opened), found) };
  };
  /** @type {import("./mac-check.js").Runner} */
  const run = async (c) => {
    calls.push(c);
    const ok = { code: 0, stdout: "", stderr: "", timedOut: false };
    if (c.command === "git" && c.args.includes("get-url")) return { ...ok, stdout: `${URL}\n` };
    if (c.command === "git" && c.args[0] === "clone") {
      copy = c.args.at(-1) ?? "";
      for (const n of names) {
        mkdirSync(path.dirname(path.join(copy, n)), { recursive: true });
        writeFileSync(path.join(copy, n), "function alphaRun() {}\nfunction alphaShow() {}\n");
      }
      return { ...ok, code: cloneCode };
    }
    if (c.command === "git") return { ...ok, stdout: [...names, "README.md"].join("\0") };
    const prompt = c.args[1] ?? "";
    if (prompt.startsWith("Review the code repository")) return { ...ok, ...answer(prompt) };
    if (c.args[1] === "/skill-doctor")
      return { ...ok, code: o.skillCode ?? 0, stdout: SKILL_CLEAN };
    if (c.args[1] === "/doctor")
      return { ...ok, stdout: JSON.stringify({ subtype: "success", result: "No problems." }) };
    return { ...ok, stdout: o.doctor ?? "No installation issues found." };
  };
  return { run, calls, copy: () => copy };
}

/** A Mac check on a temp home with the framework at PROJECT (or none).
 * @param {{ run: import("./mac-check.js").Runner, project?: string | null, home?: string, now?: number, cards?: import("./mac-check.js").CardMaker }} o */
function setup({ run, project = PROJECT, home = tempDir("mac-fw-home-"), now = T0, cards }) {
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
    ...(cards ? { cards } : {}),
  });
  const dir = path.join(home, ".xenomoon", "mac-check");
  const state = () => readState(path.join(dir, "state.json"));
  return { check, told, shown, tmp, home, state };
}

test("a weekly card that could not be saved: a bad try that tells nothing and marks nothing known (#326)", async () => {
  /** @type {number[]} */
  const asked = [];
  /** @type {import("./mac-check.js").CardMaker} */
  const cards = { add: (r) => (asked.push(r.findings.length), Promise.resolve({ saved: false })) };
  const s = setup({ run: fakeRun().run, cards });
  await s.check.round();
  assert.deepEqual(asked, [2]);
  assert.deepEqual(s.told, []);
  assert.deepEqual(s.state().known, []);
  assert.equal(s.state().tries, 1);
  assert.equal(s.state().nextAt, T0 + RETRY_MS);
});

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
    {
      title: "Framework code: 2 new holes, worst: high, 1 of 1 parts finished",
      body: MESSAGE_BODY,
    },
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
  assert.match(
    report,
    /=== Framework code ===\nFramework code: 2 new holes, worst: high, 1 of 1 parts finished\n/,
  );
  assert.match(report, /Claude opened 10 of 10 code files; 1 of 1 parts finished\./);
  assert.match(report, /Part the rest: finished, Claude opened 10 of 10 code files\./);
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
    ["Framework code: 2 new holes, worst: high, 1 of 1 parts finished"],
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

test("a finished review that opened few code files keeps its holes and says the count", async () => {
  const tmp = tempDir("mac-fw-review-");
  const env = { PATH: "/usr/bin" };
  const signal = new AbortController().signal;
  const run = fakeRun({ files: 100, opened: 1 }).run;
  const part = await codeReview({ run, env, tmp, signal, project: PROJECT });
  assert.equal(part.state, "good");
  assert.equal(part.findings.length, 2);
  assert.deepEqual(
    part.areas.map((a) => [a.ok, a.opened, a.codeFiles]),
    [[true, 1, 100]],
  );
  const s = setup({ run });
  await s.check.round();
  assert.deepEqual(
    s.told.map((t) => t.title),
    ["Framework code: 2 new holes, worst: high, 1 of 1 parts finished"],
  );
  assert.match(
    s.check.report() ?? "",
    /Part the rest: finished, Claude opened 1 of 100 code files\./,
  );
});

test("the areas split the code files, one each, and ask for about 80 files together", () => {
  assert.equal(ASKED_FILES, 80);
  assert.equal(AREA_FILES * AREAS.length >= ASKED_FILES, true);
  const names = ["ui/server/core/a.js", "ui/app/src/b.jsx", "plugin/hooks/c.sh", "d.yml"];
  assert.deepEqual(
    areaFiles(names).map((a) => [a.name, a.files]),
    [
      ["server core", ["ui/server/core/a.js"]],
      ["web app", ["ui/app/src/b.jsx"]],
      ["plugin and domains", ["plugin/hooks/c.sh"]],
      ["the rest", ["d.yml"]],
    ],
  );
});

test("one failed part of two keeps the other's holes; the round is a bad try that names it", async () => {
  const names = ["ui/app/a0.js", "src/f0.js", "src/f1.js"];
  const fake = fakeRun({ names, failArea: "files under ui/app/" });
  const s = setup({ run: fake.run });
  await s.check.round();
  assert.deepEqual(s.told, [
    {
      title: "Framework code: 2 new holes, worst: high, 1 of 2 parts finished",
      body: MESSAGE_BODY,
    },
  ]);
  const report = s.check.report() ?? "";
  assert.match(report, /Result: bad try 1 of 2 \(framework code: 1 of 2 parts failed\)/);
  assert.match(
    report,
    /Part web app: failed \(claude exit code 1\), Claude opened 1 of 1 code files\./,
  );
  assert.match(report, /Part the rest: finished, Claude opened 2 of 2 code files\./);
  assert.ok(report.includes("Made-up title H"), "the finished part's holes are in the report");
  assert.equal(s.state().known.length, 2, "the told holes are known");
});

test("a part finishes with holes, a later one fails, one rejects: the holes stay, every area ran, the error text is not kept", async () => {
  const names = ["ui/server/core/a.js", "ui/app/b.js", "plugin/c.js", "src/f0.js", "src/f1.js"];
  const fake = fakeRun({
    names,
    findIn: "files under ui/server/core/",
    failArea: "files under ui/app/",
    throwArea: "files under plugin/",
  });
  const s = setup({ run: fake.run });
  await s.check.round();
  const reviews = fake.calls.filter((c) => c.args[1]?.startsWith("Review the code repository"));
  assert.equal(reviews.length, 4, "every area ran");
  assert.deepEqual(s.told, [
    {
      title: "Framework code: 2 new holes, worst: high, 2 of 4 parts finished",
      body: MESSAGE_BODY,
    },
  ]);
  const report = s.check.report() ?? "";
  assert.match(report, /Result: bad try 1 of 2 \(framework code: 2 of 4 parts failed\)/);
  assert.match(report, /Part server core: finished, Claude opened 1 of 1 code files\./);
  assert.match(report, /Part web app: failed \(claude exit code 1\)/);
  assert.ok(report.includes(`Part plugin and domains: failed (${AREA_THREW})`));
  assert.match(report, /Part the rest: finished/);
  assert.ok(report.includes("Made-up title H"), "the earlier part's holes are in the report");
  assert.ok(!report.includes("made-up runner error"), "no error text");
  assert.equal(s.state().known.length, 2);
});

test("the retry's report keeps the report before it as a dated copy beside it", async () => {
  const first = setup({ run: fakeRun().run });
  await first.check.round();
  const again = setup({ run: fakeRun({ claudeCode: 1 }).run, home: first.home, now: T0 + WEEK_MS });
  await again.check.round();
  const dir = path.join(first.home, ".xenomoon", "mac-check");
  assert.match(again.check.report() ?? "", /Framework code: failed/);
  const kept = readFileSync(path.join(dir, "report-2026-12-25T12-00-00.000Z.txt"), "utf8");
  assert.ok(kept.includes("Made-up title H"), "the told hole's text is kept");
  assert.equal(statSync(path.join(dir, "report-2026-12-25T12-00-00.000Z.txt")).mode & 0o777, 0o600);
});

test("a report that cannot be saved is a bad try that tells nothing and keeps the old report", async () => {
  const first = setup({ run: fakeRun({ findings: [] }).run });
  await first.check.round();
  const file = path.join(first.home, ".xenomoon", "mac-check", "report.txt");
  const before = readFileSync(file, "utf8");
  chmodSync(file, 0o000);
  const doctor = "Invalid settings\n  - hooks: Unknown key\n";
  const again = setup({ run: fakeRun({ doctor }).run, home: first.home, now: T0 + WEEK_MS });
  try {
    await again.check.round();
  } finally {
    chmodSync(file, 0o600);
  }
  assert.deepEqual(again.told, [], "no hole and no new point is told whose text is in no report");
  assert.deepEqual([again.state().tries, again.state().known], [1, []]);
  assert.equal(readFileSync(file, "utf8"), before);
});

test("areaArgs never changes the repository path, even when it holds the prompt's words", () => {
  const copy = "/made-up/open 80 different code files/copy";
  const area = {
    part: "Review only this part of it: the files under ui/app/. Open no other file.",
  };
  const args = areaArgs(copy, area);
  assert.equal(args[1]?.split("\n")[0], claudeArgs(copy)[1]?.split("\n")[0]);
  assert.match(args[1] ?? "", /open 14 different code files, the riskiest first/);
  assert.equal(args[args.indexOf("--add-dir") + 1], copy);
});

test("a known hole that comes back with another severity is not new", async () => {
  const first = setup({ run: fakeRun().run });
  await first.check.round();
  assert.equal(first.told.length, 1);
  const raised = FINDINGS.map((f) => ({
    ...f,
    severity: f.severity === "high" ? "medium" : "high",
  }));
  const again = setup({
    run: fakeRun({ findings: raised }).run,
    home: first.home,
    now: T0 + WEEK_MS,
  });
  await again.check.round();
  assert.deepEqual(again.told, []);
  assert.equal(again.check.view()?.code, 0);
});

test("a failed part is a bad try, while the fixed checks' new points are still told", async () => {
  const fake = fakeRun({ claudeCode: 1, doctor: "Invalid settings\n  - hooks: Unknown key\n" });
  const s = setup({ run: fake.run });
  await s.check.round();
  const report = s.check.report() ?? "";
  assert.match(report, /Result: bad try 1 of 2 \(framework code: 1 of 1 parts failed\)/);
  assert.match(report, /Framework code: failed \(1 of 1 parts failed\)\n/);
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
    ["Framework code: 2 new holes, worst: high, 1 of 1 parts finished"],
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
  const whole = claudeArgs(copy);
  assert.deepEqual(claude?.args.slice(2), whole.slice(2), "the review flags, unchanged");
  const [first, ...rest] = (whole[1] ?? "").split("\n");
  const part = "Review only this part of it: the files outside ui/server/core/,";
  assert.ok(claude?.args[1]?.startsWith(`${first}\n${part}`), "the area's sentence second");
  assert.ok(claude?.args[1]?.endsWith(rest.slice(-3).join("\n")), "the rest of the prompt kept");
  assert.equal(AREA_FILES, 14);
  assert.match(claude?.args[1] ?? "", /open 14 different code files/);
  assert.ok(claude?.args.includes("sonnet"));
  assert.equal(claude?.cwd, path.join(path.dirname(copy), "work"));
  assert.equal(claude?.limitMs, 40 * 60 * 1000);
  assert.equal(claude?.env.ANTHROPIC_API_KEY, undefined);
  assert.equal(claude?.env.DISABLE_AUTOUPDATER, "1");
});
