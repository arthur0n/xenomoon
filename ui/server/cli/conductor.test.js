import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  DIRS_ENV,
  MAX_FACTS,
  RESTART_LOOK,
  BOARD_UNREADABLE,
  MAX_SENTENCES,
  factsText,
  firstSentences,
  sentencesOf,
  runFacts,
  runSpeak,
} from "./conductor-hooks.js";
import {
  FIRST_TIME,
  GREETING,
  REMOVED_ENV,
  SYSTEM_PROMPT,
  claudeArgs,
  conductorHome,
  conductorSettings,
  factsCommand,
  runConductor,
  speakCommand,
} from "./conductor.js";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

/** @typedef {import("../../lib/hub-rows.js").HubViewRow} HubViewRow */

const root = mkdtempSync(path.join(tmpdir(), "conductor-test-"));
const app = path.join(root, "alpha-app");
const site = path.join(root, "alpha-site");
const appChat = path.join(app, ".xenomoon", "chat");
const siteChat = path.join(site, ".xenomoon", "chat");
mkdirSync(appChat, { recursive: true });
mkdirSync(siteChat, { recursive: true });
const flow = (/** @type {string} */ issue, /** @type {string} */ at, status = "in_progress") => ({
  id: `f${issue}`,
  title: `#${issue} · ${at}`,
  owner: "agent",
  status,
  kind: "flow",
  flow: { issue, at, triage: 0, fix: 0 },
  created: "2026-12-24T00:00:00Z",
});
writeFileSync(
  path.join(app, ".xenomoon", "tasks.json"),
  JSON.stringify([flow("85", "waiting-proof"), flow("12", "build"), flow("7", "done", "done")]),
);
writeFileSync(path.join(site, ".xenomoon", "tasks.json"), "not json");
writeFileSync(path.join(appChat, "old.json"), "{}");
writeFileSync(path.join(appChat, "new.json"), "{}");
utimesSync(path.join(appChat, "old.json"), 1000, 1000);
writeFileSync(path.join(siteChat, "s.json"), "{}");

/** @param {string} name @param {string} project @param {object} rest @returns {HubViewRow} */
const row = (name, project, rest) =>
  /** @type {HubViewRow} */ ({
    id: name,
    install: root,
    name,
    project,
    port: null,
    domain: null,
    ...rest,
  });
const ROWS = [
  row("alpha-app", app, {
    state: "on",
    port: 3201,
    status: { state: "waiting", lastLine: "Approve the Design of #85?", paused: false, running: 2 },
  }),
  row("alpha-site", site, { state: "off" }),
];

/** A fake hub: answers GET /api/hub/status with `rows`, records each request's method and Origin.
 * @param {HubViewRow[]} rows */
async function fakeHub(rows) {
  /** @type {{ method: string, url: string, origin: string | undefined }[]} */
  const seen = [];
  const server = http.createServer((req, res) => {
    seen.push({ method: String(req.method), url: String(req.url), origin: req.headers.origin });
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ rows, errors: [], at: "now", buildId: null }));
  });
  await new Promise((r) => {
    server.listen(0, "127.0.0.1", () => {
      r(undefined);
    });
  });
  const port = /** @type {import("node:net").AddressInfo} */ (server.address()).port;
  return { port, seen, close: () => server.close() };
}

/** A project whose board holds 400 open issues. @returns {string} */
function bigProject() {
  const big = path.join(root, "big", "alpha-app");
  const many = Array.from({ length: 400 }, (_, i) => flow(String(i + 100), "build"));
  mkdirSync(path.join(big, ".xenomoon"), { recursive: true });
  writeFileSync(path.join(big, ".xenomoon", "tasks.json"), JSON.stringify(many));
  return big;
}

/** Every file below `dir` with its size and change time, for a before/after compare.
 * @param {string} dir @returns {string[]} */
function listing(dir) {
  return readdirSync(dir, { recursive: true }).map((rel) => {
    const st = statSync(path.join(dir, String(rel)));
    return `${String(rel)} ${st.size} ${st.mtimeMs}`;
  });
}

test("facts: one GET without Origin and no POST; states, open issues, running count, chat path", async () => {
  const hub = await fakeHub(ROWS);
  let out = "";
  const code = await runFacts({
    port: hub.port,
    fetchImpl: fetch,
    allowed: [appChat],
    out: (t) => (out = t),
    err: () => {},
  });
  hub.close();
  assert.equal(code, 0);
  assert.deepEqual(hub.seen, [{ method: "GET", url: "/api/hub/status", origin: undefined }]);
  assert.match(out, /^"alpha-app": needs you, 2 agents running$/m);
  assert.match(out, /^ {2}waiting: "Approve the Design of #85\?"$/m);
  assert.match(out, /^ {2}open issues on the board: "#85 waiting-proof", "#12 build"$/m);
  assert.ok(out.includes(`\n  newest chat: "${path.join(appChat, "new.json")}"\n`), out);
  assert.match(out, /^"alpha-site": off$/m);
  assert.match(out, new RegExp(`^ {2}${BOARD_UNREADABLE}$`, "m"));
  assert.match(out, new RegExp(`^ {2}newest chat: ${RESTART_LOOK}$`, "m"));
  assert.match(out, /^Agents running in all projects: 2$/m);
});

test("facts: a hub that does not answer blocks with exit 2", async () => {
  const hub = await fakeHub([]);
  hub.close();
  /** @type {string[]} */
  const errs = [];
  const code = await runFacts({
    port: hub.port,
    fetchImpl: fetch,
    allowed: [],
    out: () => assert.fail("no facts"),
    err: (l) => errs.push(l),
  });
  assert.equal(code, 2);
  assert.equal(errs.length, 1);
});

test("facts: the 9,500 cut drops waiting text and issues first, never name, state or chat path", () => {
  const big = bigProject();
  const rows = [
    row("alpha-app", big, {
      state: "on",
      status: { state: "waiting", lastLine: "x".repeat(20000), paused: false, running: 1 },
    }),
    ...ROWS.slice(1),
  ];
  const text = factsText(rows, [appChat]);
  assert.ok(text.length <= MAX_FACTS, `${text.length}`);
  assert.match(text, /^"alpha-app": needs you, 1 agent running$/m);
  assert.match(text, / more$/m);
  assert.match(text, /^"alpha-site": off$/m);
  assert.equal(text.match(/newest chat: /g)?.length, 2);
});

test("facts: at the last cut every project keeps its name, state and chat path", () => {
  const big = bigProject();
  const rows = Array.from({ length: 50 }, (_, i) =>
    row("alpha-app", big, {
      id: `a${i}`,
      state: "on",
      status: { state: "waiting", lastLine: "y".repeat(500), paused: false, running: 1 },
    }),
  );
  const text = factsText(rows, [appChat]);
  assert.ok(text.length <= MAX_FACTS, `${text.length}`);
  assert.equal(text.match(/^"alpha-app": needs you, 1 agent running$/gm)?.length, 50);
  assert.equal(text.match(new RegExp(`newest chat: ${RESTART_LOOK}`, "g"))?.length, 50);
  assert.equal(text.match(/^ {2}open issues on the board: 400 more$/gm)?.length, 50);
  assert.doesNotMatch(text, /waiting:/);
});

test("facts: a board whose read throws says so for that project only", () => {
  const ws = path.join(root, "ws");
  mkdirSync(path.join(ws, "alpha-site"), { recursive: true });
  mkdirSync(path.join(ws, ".xenomoon"), { recursive: true });
  writeFileSync(path.join(ws, ".xenomoon", "workspace.json"), "not json");
  const text = factsText(
    [row("alpha-site", path.join(ws, "alpha-site"), { state: "off" }), ...ROWS.slice(0, 1)],
    [appChat],
  );
  assert.match(text, new RegExp(`^"alpha-site": off\\n {2}${BOARD_UNREADABLE}$`, "m"));
  assert.match(text, /^ {2}open issues on the board: "#85 waiting-proof", "#12 build"$/m);
});

/** A fake claude: writes its arguments, which removed variables it got, and the facts hook's output,
 * then prints stream-json events calling the tool FAKE_CALL. @param {string} dir */
function fakeClaude(dir) {
  const bin = path.join(dir, "claude");
  const script = `#!/usr/bin/env node
const { writeFileSync } = require("node:fs");
const { execFileSync } = require("node:child_process");
const args = process.argv.slice(2);
const out = process.env.FAKE_OUT;
const names = ${JSON.stringify([...REMOVED_ENV, DIRS_ENV, "XENOMOON_HUB_PORT"])};
writeFileSync(out + "/args.json", JSON.stringify(args));
writeFileSync(out + "/env.json", JSON.stringify(names.filter((n) => n in process.env)));
writeFileSync(out + "/cwd.txt", process.cwd());
const settings = JSON.parse(args[args.indexOf("--settings") + 1]);
const hook = settings.hooks.UserPromptSubmit[0].hooks[0];
writeFileSync(out + "/facts.txt", execFileSync(hook.command, hook.args, { encoding: "utf8" }));
if (!args.includes("-p")) process.exit(0);
const ev = (e) => process.stdout.write(JSON.stringify(e) + "\\n");
ev({ type: "system", subtype: "init", tools: ["Read"] });
ev({ type: "assistant", message: { content: [{ type: "tool_use", name: process.env.FAKE_CALL, input: {} }] } });
ev({ type: "result", result: process.env.FAKE_ANSWER || "alpha-app needs you." });
`;
  writeFileSync(bin, script);
  chmodSync(bin, 0o755);
  return bin;
}

/** One run against a fake hub and fake claude. @param {string} call
 * @param {string[]} [argv] @param {string} [answer] the fake claude's result text */
async function textRun(call, argv = ["--text", "how are the projects?"], answer = "") {
  const hub = await fakeHub(ROWS);
  const tmp = mkdtempSync(path.join(tmpdir(), "conductor-run-"));
  const home = path.join(tmp, "home");
  /** @type {Record<string, string>} */
  const env = {
    PATH: String(process.env.PATH),
    FAKE_OUT: tmp,
    FAKE_CALL: call,
    FAKE_ANSWER: answer,
  };
  for (const name of REMOVED_ENV) env[name] = "set-by-test";
  env.XENOMOON_HUB_PORT = String(hub.port);
  /** @type {string[]} */
  const logs = [];
  const code = await runConductor({
    argv,
    home,
    env,
    claudeBin: fakeClaude(tmp),
    log: (l) => logs.push(l),
    errLog: (l) => logs.push(l),
  });
  hub.close();
  /** @param {string} f */
  const read = (f) => readFileSync(path.join(tmp, f), "utf8");
  return { code, logs, hub, home, read };
}

test("start: exactly the listed claude args and settings, the child env without the removed variables, one GET per question", async () => {
  const before = listing(root);
  const { code, hub, home, read, logs } = await textRun("Read");
  assert.equal(code, 0, logs.join("\n"));
  const settings = conductorSettings(factsCommand());
  assert.deepEqual(JSON.parse(read("args.json")), [
    ...["--restricted", "--tools", "Read", "--strict-mcp-config", "--disable-slash-commands"],
    ...["--permission-mode", "dontAsk", "--model", "sonnet", "--system-prompt", SYSTEM_PROMPT],
    ...["--add-dir", appChat, siteChat, "--settings", JSON.stringify(settings)],
    ...["-p", "--output-format", "stream-json", "--verbose", "how are the projects?"],
  ]);
  assert.deepEqual(settings, {
    crossSessionInbound: "refuse",
    autoMemoryEnabled: false,
    permissions: { blockReadsOutsideWorkingDirectories: true },
    hooks: {
      UserPromptSubmit: [{ hooks: [{ type: "command", ...factsCommand(), onFailure: "block" }] }],
    },
  });
  assert.deepEqual(JSON.parse(read("env.json")), [DIRS_ENV, "XENOMOON_HUB_PORT"]);
  assert.equal(statSync(read("cwd.txt")).ino, statSync(conductorHome(home)).ino);
  assert.match(read("facts.txt"), /^"alpha-app": needs you, 2 agents running$/m);
  assert.ok(read("facts.txt").includes(`newest chat: "${path.join(appChat, "new.json")}"`));
  // one GET at start, one by the facts hook for the question; never a POST
  assert.deepEqual(
    hub.seen.map((s) => s.method),
    ["GET", "GET"],
  );
  assert.deepEqual(logs, ["tools: Read", "tool call: Read", "alpha-app needs you."]);
  assert.deepEqual(listing(root), before);
});

test("--text fails when the session used a tool other than Read", async () => {
  const { code, logs } = await textRun("Bash");
  assert.equal(code, 1);
  assert.ok(logs.includes("the conductor used a tool other than Read: Bash"), logs.join("\n"));
});

/** `n` numbered sentences. @param {number} n */
const sentences = (n) => Array.from({ length: n }, (_, i) => `Fact ${i + 1} is here.`).join(" ");

test("--text fails on an answer over the sentence limit and passes on one at it", async () => {
  const long = await textRun("Read", undefined, sentences(5));
  assert.equal(long.code, 1);
  assert.ok(long.logs.includes("answer has 5 sentences, the limit is 3"), long.logs.join("\n"));
  const ok = await textRun("Read", undefined, sentences(3));
  assert.equal(ok.code, 0, ok.logs.join("\n"));
});

test("sentences: 3 or fewer unchanged, more cut to the first 3; ! and ?; no split inside a number", () => {
  assert.equal(MAX_SENTENCES, 3);
  assert.equal(firstSentences(sentences(3)), sentences(3));
  assert.equal(firstSentences("One. Two"), "One. Two");
  assert.equal(firstSentences(sentences(5)), sentences(3));
  assert.equal(firstSentences("Hi! Ok? Yes. No. Maybe."), "Hi! Ok? Yes.");
  assert.deepEqual(sentencesOf("Issue #242. Took 3.5 days! Done?"), [
    "Issue #242.",
    "Took 3.5 days!",
    "Done?",
  ]);
  assert.deepEqual(sentencesOf(""), []);
  assert.deepEqual(sentencesOf("  \n"), []);
  assert.equal(firstSentences(""), "");
});

test("sentences: a closing quote or bracket after the end mark and a line break both end a sentence", () => {
  const quoted = `First." Second." Third.' Fourth.)`;
  assert.deepEqual(sentencesOf(quoted), [`First."`, `Second."`, `Third.'`, `Fourth.)`]);
  assert.equal(firstSentences(quoted), `First." Second." Third.'`);
  assert.deepEqual(sentencesOf("one\ntwo\n\n- three\n- four"), ["one", "two", "- three", "- four"]);
  assert.equal(firstSentences("one\ntwo\n\n- three\n- four"), "one\ntwo\n\n- three");
  // An ellipsis: "..." is one end like "."; "…" is no end mark, as before.
  assert.deepEqual(sentencesOf("Wait... ok. Then… more."), ["Wait...", "ok.", "Then… more."]);
  // 3 or fewer: the same characters back, quotes, brackets and line breaks included.
  for (const kept of [`He said "go." (Then stop.)\n`, "a\n\nb\nc", "Issue #242. Took 3.5 days!"]) {
    assert.equal(firstSentences(kept), kept);
  }
});

test("sentences: a long run of end marks is split in linear time", () => {
  const started = Date.now();
  assert.equal(sentencesOf(".".repeat(40000) + "x").length, 1);
  assert.equal(sentencesOf("x.".repeat(40000) + "x").length, 1);
  assert.equal(sentencesOf(`x.")`.repeat(20000) + "x").length, 1);
  assert.ok(Date.now() - started < 500, `took ${Date.now() - started} ms`);
});

test("the system prompt's first rule is the hard sentence limit, and the first-time note names it", () => {
  const [, first] = SYSTEM_PROMPT.split("\n");
  assert.match(String(first), new RegExp(`at most ${MAX_SENTENCES} short sentences`));
  assert.match(String(first), /cannot be stopped/);
  assert.match(FIRST_TIME.join("\n"), new RegExp(`at most ${MAX_SENTENCES} short sentences`));
});

test("speak: an 8-sentence answer gives say only its first 3 sentences", async () => {
  const say = fakeSay();
  const input = JSON.stringify({ last_assistant_message: sentences(8) });
  assert.equal(await runSpeak({ input, sayBin: say.bin }), 0);
  assert.deepEqual(say.calls(), [{ args: ["-f", "-"], stdin: sentences(3) }]);
});

test("the facts command hook blocks on failure; the matcher group and the speak hook carry no onFailure", () => {
  const { hooks } = conductorSettings(factsCommand(), speakCommand());
  const [group] = hooks.UserPromptSubmit;
  assert.equal(group?.hooks[0]?.onFailure, "block");
  assert.ok(group && !("onFailure" in group));
  assert.ok(!("onFailure" in (hooks.Stop?.[0]?.hooks[0] ?? {})));
});

test("claudeArgs without folders or a question adds neither --add-dir nor print mode", () => {
  const args = claudeArgs({ dirs: [], settings: {} });
  assert.ok(!args.includes("--add-dir") && !args.includes("-p"));
});

test("interactive start: no -p, the greeting last, voice hold settings, the facts and the async speak hook, the first-time notes", async () => {
  const before = listing(root);
  const { code, read, logs, hub } = await textRun("Read", []);
  assert.equal(code, 0, logs.join("\n"));
  /** @type {unknown} */
  const parsed = JSON.parse(read("args.json"));
  const args = /** @type {string[]} */ (parsed);
  assert.ok(!args.includes("-p") && !args.includes("--output-format"));
  assert.equal(args.at(-1), GREETING);
  assert.equal(args.at(-3), "--settings");
  assert.deepEqual(JSON.parse(String(args.at(-2))), {
    crossSessionInbound: "refuse",
    autoMemoryEnabled: false,
    permissions: { blockReadsOutsideWorkingDirectories: true },
    voice: { enabled: true, mode: "hold", autoSubmit: true },
    hooks: {
      UserPromptSubmit: [{ hooks: [{ type: "command", ...factsCommand(), onFailure: "block" }] }],
      Stop: [{ hooks: [{ type: "command", ...speakCommand(), async: true }] }],
    },
  });
  assert.match(read("facts.txt"), /^"alpha-app": needs you, 2 agents running$/m);
  assert.deepEqual(logs, FIRST_TIME);
  assert.match(FIRST_TIME.join("\n"), /microphone/);
  assert.match(FIRST_TIME.join("\n"), /trust/);
  assert.deepEqual(
    hub.seen.map((s) => s.method),
    ["GET", "GET"],
  );
  assert.deepEqual(listing(root), before);
});

test("the greeting asks for a full sentence and says how to send fewer than three words", () => {
  assert.match(GREETING, /which project/);
  assert.match(GREETING, /full sentence/);
  assert.match(GREETING, /"look at project X"/);
  assert.match(GREETING, /fewer than three words/);
  assert.match(GREETING, /press Enter/);
});

/** A fake say in a fresh folder: each call appends its arguments and stdin to calls.json there.
 * @returns {{ dir: string, bin: string, calls: () => { args: string[], stdin: string }[] }} */
function fakeSay() {
  const dir = mkdtempSync(path.join(tmpdir(), "conductor-say-"));
  const bin = path.join(dir, "say");
  writeFileSync(
    bin,
    `#!/usr/bin/env node
const { appendFileSync } = require("node:fs");
let stdin = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (c) => (stdin += c));
process.stdin.on("end", () => {
  appendFileSync(${JSON.stringify(path.join(dir, "calls.ndjson"))}, JSON.stringify({ args: process.argv.slice(2), stdin }) + "\\n");
});
`,
  );
  chmodSync(bin, 0o755);
  const calls = () => {
    try {
      return readFileSync(path.join(dir, "calls.ndjson"), "utf8")
        .trim()
        .split("\n")
        .map((l) => {
          /** @type {unknown} */
          const call = JSON.parse(l);
          return /** @type {{ args: string[], stdin: string }} */ (call);
        });
    } catch {
      return [];
    }
  };
  return { dir, bin, calls };
}

const NASTY = [
  "alpha-app needs you.",
  `He said "stop" and 'go'; $(touch ${path.join(root, "pwned")}) \`id\` && rm -rf x`,
  "-o /tmp/out.aiff --network-send=: -v Bad",
];

test("speak: say runs once per answer with exactly its text on stdin, never as an argument", async () => {
  for (const text of NASTY) {
    const say = fakeSay();
    const code = await runSpeak({
      input: JSON.stringify({ hook_event_name: "Stop", last_assistant_message: text }),
      sayBin: say.bin,
    });
    assert.equal(code, 0);
    assert.deepEqual(say.calls(), [{ args: ["-f", "-"], stdin: text }]);
  }
});

test("speak: an empty, missing or unreadable answer says nothing", async () => {
  const say = fakeSay();
  for (const input of [
    JSON.stringify({ last_assistant_message: "" }),
    JSON.stringify({ last_assistant_message: "  \n" }),
    JSON.stringify({ hook_event_name: "Stop" }),
    "not json",
  ])
    assert.equal(await runSpeak({ input, sayBin: say.bin }), 0);
  assert.deepEqual(say.calls(), []);
});

test("speak hook mode: reads the Stop input on stdin, speaks it, writes no file in a project", () => {
  const before = listing(root);
  const say = fakeSay();
  const hooks = fileURLToPath(new URL("conductor-hooks.js", import.meta.url));
  const run = spawnSync(process.execPath, [hooks, "speak"], {
    cwd: app,
    input: JSON.stringify({ hook_event_name: "Stop", last_assistant_message: NASTY[1] }),
    env: { PATH: `${say.dir}:${path.dirname(process.execPath)}` },
    encoding: "utf8",
  });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(say.calls(), [{ args: ["-f", "-"], stdin: NASTY[1] }]);
  assert.deepEqual(listing(root), before);
});
