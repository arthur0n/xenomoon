// The counts of session-cost.js that a wrong rule would hide: gate repeats, the start context read
// again, rebuilds of sub-agents, the two limits, failures, the shares and the top-10 cut.
import assert from "node:assert/strict";
import { test } from "node:test";
import { agent, back, bash, call, event, OPTIONS, owner, report, result } from "./session-cost.fixture.js"; // prettier-ignore
import { gateKey } from "./session-cost.names.js";
import { printReport } from "./session-cost.print.js";

/** The gate row of a session that runs these commands, one a minute. @param {string[]} commands
 * @param {number} [gateMinutes] */
async function gates(commands, gateMinutes = 30) {
  const calls = commands.map((c, i) => call(i, `m${i}`, { tools: { [`t${i}`]: bash(c) } }));
  const r = await report([owner(0), ...calls, result(99, 1)], { ...OPTIONS, gateMinutes });
  return r.tables.gates?.["gate or test"] ?? { runs: 0, repeats: 0 };
}

test("a gate run is a command that runs the gate, not one that names it", () => {
  const no = [
    "cat eslint.config.js",
    "pgrep -fl eslint",
    'rg -n "npm test; npm run validate" docs',
    "ls node_modules/.bin/tsc",
    "git log --grep 'npm test'",
    "npm run build",
    "npx tsc --version",
    "cat <<'E' > x.md\nnpm test\nE",
  ];
  assert.deepEqual(
    no.map((c) => [c, gateKey(c)]),
    no.map((c) => [c, null]),
  );
  const yes = [
    "npm run validate",
    "npm test -- a.test.js",
    "MODE=webapp rtk proxy npm run validate > /tmp/x.log 2>&1",
    "cd app && npx eslint src",
    "(cd app; ./node_modules/.bin/vitest run)",
    "timeout 600 pnpm --dir app run test:unit",
    "node --import ./loader.js --test a.test.js | tail -5",
    "npx playwright test",
    "cat <<'E' > x.md\nit's text\nE\nnpm test",
    "# it's only this file\nnpx tsc --noEmit -p .",
    "env -u MODE -u OTHER TMPDIR=/tmp node --test a.test.js",
    "for i in 1 2; do npx vitest run a.test.js; done",
    "if ! npm test; then echo red; fi",
    "pnpm --dir app vitest run a.test.js",
    "pnpm -C app exec eslint src",
  ];
  assert.deepEqual(
    yes.filter((c) => gateKey(c) === null),
    [],
  );
});

test("the same gate in another folder, on another file or with another setting is another run", () => {
  assert.notEqual(gateKey("cd a && npm test"), gateKey("cd b && npm test"));
  assert.notEqual(gateKey("npm test a.js"), gateKey("npm test b.js"));
  assert.notEqual(gateKey("MODE=a npm test"), gateKey("npm test"));
  assert.equal(gateKey("npm test 2>&1 | tail -5"), gateKey("rtk npm test > /tmp/x.log"));
});

test("a command that writes and tests is a change, before its test and after it", async () => {
  assert.deepEqual(await gates(["npm test", "npm test"]), { runs: 2, repeats: 1 });
  const fix = "sed -i '' s/a/b/ x.js && npm test";
  assert.deepEqual(await gates([fix, fix]), { runs: 2, repeats: 0 });
  assert.deepEqual(await gates(["npm test", fix, "npm test"]), { runs: 3, repeats: 0 });
  assert.deepEqual(await gates(["npm test && git -C app commit -m x", "npm test"]), { runs: 2, repeats: 0 }); // prettier-ignore
  for (const change of ["npx prettier --write x.js", "npm ci", "pnpm add -D x"])
    assert.deepEqual(await gates(["npm test", change, "npm test"]), { runs: 2, repeats: 0 });
});

test("--gate-minutes: a repeat after more minutes than the limit is none", async () => {
  const run = ["npm test", "ls", "ls", "npm test"];
  assert.deepEqual(await gates(run, 2), { runs: 2, repeats: 0 });
  assert.deepEqual(await gates(run, 3), { runs: 2, repeats: 1 });
});

test("--context-threshold: the calls above it, and the part of their tokens above it", async () => {
  const lines = [owner(0), call(0, "a", { read: 100 }), call(1, "b", { read: 250 }), result(2, 1)];
  const at = async (/** @type {number} */ contextThreshold) =>
    (await report(lines, { ...OPTIONS, contextThreshold })).tables.context;
  assert.deepEqual(await at(200), {
    "below the threshold": { tokens: 100, calls: 1, above: 0 },
    "above the threshold": { tokens: 250, calls: 1, above: 50 },
  });
  assert.deepEqual(await at(50), {
    "above the threshold": { tokens: 350, calls: 2, above: 250 },
  });
});

test("start context: the first call, and what the later calls of the dispatch read of it again", async () => {
  const sub = /** @type {[string, string]} */ (["d1", "tester"]);
  const r = await report([
    owner(0),
    call(0, "m", { read: 100, tools: { d1: agent("check") } }),
    call(1, "s1", { write: 40, sub }),
    call(2, "s2", { read: 60, sub }),
    call(3, "s3", { read: 30, write: 50, sub }),
    result(4, 1),
  ]);
  assert.deepEqual(r.tables.starts, { tester: { dispatches: 1, tokens: 40, reread: 70 } });
  const text = printReport(r, { detail: false });
  assert.match(text, /read again \(estimate\) +share/);
  assert.match(text, /\n {2}tester .* 70 +25\.0%/, "70 of all 280 tokens");
});

test("cache rebuilds: the sub-agents' rows by their idle gap, and the sum of the rows", async () => {
  const sub = /** @type {[string, string]} */ (["d1", "tester"]);
  const r = await report([
    owner(0),
    call(0, "m", { read: 1, tools: { d1: agent("check") } }),
    call(1, "s1", { write: 50_000, sub }),
    call(3, "s2", { write: 60_000, sub }),
    call(20, "s3", { write: 70_000, sub }),
    call(90, "s4", { write: 80_000, sub }),
    call(91, "s5", { read: 80_000, write: 40_000, sub }),
    result(92, 1),
  ]);
  assert.deepEqual(r.tables.rebuilds, {
    "sub-agent, idle under 5 min": { count: 1, tokens: 60_000 },
    "sub-agent, idle 5 to 60 min": { count: 1, tokens: 70_000 },
    "sub-agent, idle over 60 min": { count: 1, tokens: 80_000 },
  });
  assert.match(printReport(r, { detail: false }), /all rows +3 +210k +70\.0%/);
});

test("failures: a row per cause, and a plain result that says it refused", async () => {
  const texts = {
    a: "Exit code 1\nissuekit: the field is missing",
    b: "Exit code 2\nboom",
    c: "The user doesn't want to proceed with this tool use.",
    d: "something else",
    e: "PreToolUse hook error: no",
    f: "InputValidationError: x",
  };
  const ids = Object.keys(texts);
  const r = await report([
    owner(0),
    call(0, "m", { tools: Object.fromEntries([...ids, "g"].map((id) => [id, bash("ls")])) }),
    ...Object.entries(texts).map(([id, text]) => back(1, id, text, { error: true })),
    back(1, "g", "publish refused: the branch is behind"),
    result(2, 1),
  ]);
  const one = { count: 1 };
  assert.deepEqual(r.tables.failures, {
    "issuekit refused a field": one,
    "command failed": one,
    "stopped by the owner": one,
    other: one,
    "refused by a hook or a gate": { count: 2 },
    "wrong tool use": one,
  });
});

test("the totals and the main session's share, on the page and in the numbers", async () => {
  const r = await report([
    owner(0),
    call(0, "m", { read: 200, write: 100, tools: { d1: agent("check") } }),
    call(1, "s", { read: 100, sub: ["d1", "tester"] }),
    result(2, 4),
  ]);
  const s = r.sessions[0];
  assert.deepEqual([s?.tokens, s?.mainShare, s?.calls, s?.dispatches], [400, 0.75, 2, 1]);
  const text = printReport(r, { detail: false });
  assert.match(text, /All 1 sessions\n {2}\$4\.00, 400 tokens, output 0/);
  assert.match(text, /cache read 75\.0%, cache write 25\.0%, fresh input 0\.0%/);
  assert.match(text, /\n {2}main +300 +75\.0% +1\n/);
});

test("top 10: the ten with the most tokens, the largest first", async () => {
  const n = Array.from({ length: 12 }, (_, i) => i + 1);
  const r = await report([
    owner(0),
    ...n.flatMap((i) => [
      call(i, `m${i}`, { read: i * 10, tools: { [`t${i}`]: bash("git log") } }),
      back(i, `t${i}`, "x".repeat(10_000 + i * 4)),
      result(i, i),
    ]),
    event(20, { type: "assistant", message: { id: "last", usage: {} } }),
    result(20, 20),
  ]);
  assert.deepEqual(r.turns.map((t) => t.tokens), [120, 110, 100, 90, 80, 70, 60, 50, 40, 30]); // prettier-ignore
  assert.equal(r.results.length, 10);
  assert.equal(r.results[0]?.tokens, 12 * 2501, "read by the 12 calls after it");
});

test("a session with an estimated start says so in its row and in the total", async () => {
  const resumed = { type: "status", text: "resumed session 0a1b2c3d…" };
  const usage = { modelUsage: { "model-x": { cacheReadInputTokens: 4e6 } } };
  const r = await report([resumed, owner(0), call(0, "m", { read: 1e6 }), result(1, 8, usage)]);
  assert.deepEqual([r.sessions[0]?.cost, r.sessions[0]?.startEstimated], [2, true]);
  const text = printReport(r, { detail: false });
  assert.match(text, /project-A t +~\$2\.00/);
  assert.match(text, /\$2\.00, .*\n {2}~: 1 session \(\$2\.00\) has an estimated start/);
  const known = await report([owner(0), result(1, 8, usage)]);
  assert.doesNotMatch(printReport(known, { detail: false }), /~/);
});
