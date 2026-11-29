// node:test coverage for the epic tool (mcp-tools/epic-tool.js): the `epic` label guard and
// the size limits (issue #114). gh and git are a recorded in-process fake passed through
// makeEpicTool({ exec }), so no test runs the real gh or touches the network. A refusal is
// asserted as its text AND as the absence of any write call in the fake's log.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const PROJECT = mkdtempSync(path.join(tmpdir(), "xeno-epic-"));
process.env.GAME_DIR = PROJECT;
const { makeEpicTool } = await import("./epic-tool.js");

/** @type {Record<string, Record<string, unknown>>} */
let issues = {};
/** @type {Array<{ cmd: string, args: string[] }>} */
let calls = [];
/** Whether the fake project has an origin remote (false → the local store). */
let origin = true;

/** @param {string} cmd @param {string[]} args */
function fakeExec(cmd, args) {
  calls.push({ cmd, args });
  if (cmd === "git") {
    if (!origin) throw new Error("no origin");
    return "git@example.test:o/r.git";
  }
  if (args[0] === "issue" && args[1] === "view") {
    const it = issues[args[2] ?? ""];
    if (!it) throw new Error(`no issue ${args[2]}`);
    return JSON.stringify(it);
  }
  if (args[0] === "issue" && args[1] === "create") return "https://example.test/o/r/issues/9\n";
  return "";
}

/** The write calls the fake saw: an issue edit or create, or a label create. */
const writes = () =>
  calls.filter(
    (c) =>
      c.cmd === "gh" &&
      ((c.args[0] === "issue" && (c.args[1] === "edit" || c.args[1] === "create")) ||
        (c.args[0] === "label" && c.args[1] === "create")),
  );

const t = makeEpicTool({ exec: fakeExec });
/** @param {Record<string, string>} input */
const call = async (input) => {
  const r = await t.handler(/** @type {any} */ (input), {});
  return r.content.map((c) => ("text" in c ? c.text : "")).join("");
};

/** @param {string} fog the "Not yet specified" section content */
const epicBody = (fog = "- one dim question") =>
  [
    "## Goal",
    "",
    "ship it",
    "",
    "## Open decisions",
    "",
    "- [ ] pick a store",
    "",
    "## Not yet specified",
    "",
    fog,
  ].join("\n");

beforeEach(() => {
  calls = [];
  origin = true;
  issues = {
    7: { title: "a flow issue", body: "## Contract\n\nkeep me", labels: [{ name: "bug" }] },
    8: { title: "Epic: big", body: epicBody(), labels: [{ name: "epic" }] },
  };
});

test("an op that edits a non-epic issue is refused before any write", async () => {
  const out = await call({ op: "fog", ref: "7", question: "anything" });
  assert.match(out, /#7 is not an epic/);
  assert.match(out, /op:"list"/);
  assert.match(out, /op:"chart"/);
  assert.deepEqual(writes(), []);
  const views = calls.filter((c) => c.args[1] === "view");
  assert.equal(views.length, 1, "one gh call loads body and labels");
  assert.match(views[0]?.args.join(" ") ?? "", /labels/);
});

test("a read-only op on a non-epic issue is refused too", async () => {
  const out = await call({ op: "status", ref: "#7" });
  assert.match(out, /#7 is not an epic/);
  assert.doesNotMatch(out, /^epic:/);
});

test("an op on a labelled epic writes once", async () => {
  const out = await call({ op: "fog", ref: "8", question: "a second dim question" });
  assert.match(out, /epic: Epic: big/);
  assert.equal(writes().length, 1);
  assert.deepEqual(writes()[0]?.args.slice(0, 3), ["issue", "edit", "8"]);
});

test("a new entry over 400 characters is refused, nothing written", async () => {
  const out = await call({ op: "open", ref: "8", question: "x".repeat(401) });
  assert.match(
    out,
    /the new entry in "Open decisions" is \d+ characters long, over the limit of 400/,
  );
  assert.match(out, /Nothing was written/);
  assert.deepEqual(writes(), []);
});

test("a `<!--` in an entry is refused before gh is called", async () => {
  const out = await call({ op: "fog", ref: "8", question: "hide <!-- this" });
  assert.match(out, /contains "<!--"/);
  assert.deepEqual(
    calls.filter((c) => c.cmd === "gh"),
    [],
  );
});

test("a chart title over 100 characters is refused before the label is created", async () => {
  const out = await call({ op: "chart", title: "t".repeat(101), goal: "g" });
  assert.match(out, /the title is 101 characters long, over the limit of 100/);
  assert.deepEqual(writes(), []);
});

test("a section already over its limit may shrink but not grow", async () => {
  const fog = Array.from({ length: 43 }, (_, i) => `- dim ${i}`).join("\n");
  issues[8] = { title: "Epic: big", body: epicBody(fog), labels: [{ name: "epic" }] };
  const grow = await call({ op: "fog", ref: "8", question: "one more" });
  assert.match(grow, /the section "Not yet specified" is 44 lines long, over the limit of 40/);
  assert.match(grow, /already over the limit/);
  assert.deepEqual(writes(), []);
  // 43 → 42 lines: still over 40, allowed because it is shorter.
  const shrink = await call({ op: "open", ref: "8", question: "sharp now", from_fog: "dim 3" });
  assert.match(shrink, /open decisions \(2\)/);
  assert.equal(writes().length, 1);
});

/** Every op that edits an existing epic (the MUTATIONS table) with its smallest valid input. */
const EDIT_OPS = /** @type {Array<Record<string, string>>} */ ([
  { op: "open", question: "q" },
  { op: "decide", name: "pick", answer: "a" },
  { op: "fog", question: "q" },
  { op: "scope_out", question: "q" },
  { op: "slice", link: "#5" },
]);

test("every editing op on a non-epic issue is refused and writes nothing", async () => {
  for (const input of EDIT_OPS) {
    calls = [];
    const out = await call({ ...input, ref: "7" });
    assert.match(out, /#7 is not an epic/, input.op);
    assert.deepEqual(writes(), [], input.op);
  }
});

test("every editing op on a labelled epic makes exactly one issue edit", async () => {
  for (const input of EDIT_OPS) {
    calls = [];
    const out = await call({ ...input, ref: "8" });
    assert.match(out, /^epic: Epic: big/, input.op);
    assert.equal(writes().length, 1, input.op);
    assert.deepEqual(writes()[0]?.args.slice(0, 3), ["issue", "edit", "8"], input.op);
  }
});

test("the label guard: only an object with name exactly `epic` lets an issue through", async () => {
  const body = epicBody();
  const shapes = /** @type {Array<[string, unknown, boolean]>} */ ([
    ["epic object among others", [{ name: "bug" }, { name: "epic" }], true],
    ["extra fields on the label", [{ id: "x", name: "epic", color: "B08D57" }], true],
    ["different case Epic", [{ name: "Epic" }], false],
    ["empty list", [], false],
    ["labels null", null, false],
    ["label is a bare string", ["epic"], false],
    ["label object without name", [{}], false],
    ["null entry in the list", [null], false],
  ]);
  for (const [label, labels, passes] of shapes) {
    calls = [];
    issues[9] = { title: "Epic: shape", body, labels };
    const out = await call({ op: "fog", ref: "9", question: "q" });
    assert.equal(writes().length, passes ? 1 : 0, label);
    assert.equal(/#9 is not an epic/.test(out), !passes, label);
  }
  // labels missing from the JSON altogether
  calls = [];
  issues[9] = { title: "Epic: shape", body };
  assert.match(await call({ op: "fog", ref: "9", question: "q" }), /#9 is not an epic/);
  assert.deepEqual(writes(), []);
  // labels that are not a list: the load throws, the tool reports it, nothing is written
  calls = [];
  issues[9] = { title: "Epic: shape", body, labels: { name: "epic" } };
  assert.match(await call({ op: "fog", ref: "9", question: "q" }), /epic tool error/);
  assert.deepEqual(writes(), []);
});

test("the local store has no label guard but keeps the limits, inside the project dir", async () => {
  origin = false;
  const created = await call({ op: "chart", title: "Loc epic", goal: "ship" });
  assert.match(created, /epic charted \(local\): design\/epics\/loc-epic\.md/);
  const file = path.join(PROJECT, "design", "epics", "loc-epic.md");
  assert.ok(existsSync(file), "written under the temp project dir");
  const before = readFileSync(file, "utf8");
  // "- " + 399 characters is 401: over the entry limit
  const refused = await call({ op: "fog", ref: "loc-epic", question: "x".repeat(399) });
  assert.match(refused, /the new entry in "Not yet specified" is 401 characters long/);
  assert.equal(readFileSync(file, "utf8"), before, "file untouched");
  const ok = await call({ op: "fog", ref: "loc-epic", question: "x".repeat(398) });
  assert.match(ok, /^epic: Epic: Loc epic/);
  assert.match(readFileSync(file, "utf8"), /x{398}/);
  assert.deepEqual(
    calls.filter((c) => c.cmd === "gh"),
    [],
    "no gh call for a local epic",
  );
});

test("a chart with a Goal over its limit creates nothing", async () => {
  for (const goal of ["g".repeat(801), "a\nb\nc\nd\ne\nf"]) {
    calls = [];
    const out = await call({ op: "chart", title: "ok", goal });
    assert.match(out, /the section "Goal" is \d+ (characters|lines) long/);
    assert.match(out, /Nothing was written/);
    assert.deepEqual(writes(), []);
    assert.deepEqual(
      calls.filter((c) => c.cmd === "gh"),
      [],
    );
  }
  origin = false;
  await call({ op: "chart", title: "Never made", goal: "g".repeat(801) });
  assert.equal(existsSync(path.join(PROJECT, "design", "epics", "never-made.md")), false);
});

test("a chart at the limits goes through: title 100, Goal 800, one label create and one issue create", async () => {
  const out = await call({ op: "chart", title: "t".repeat(100), goal: "g".repeat(800) });
  assert.match(out, /epic charted \(github\)/);
  assert.deepEqual(
    writes().map((c) => c.args.slice(0, 2).join(" ")),
    ["label create", "issue create"],
  );
});

test("a chart Notes entry over 400 characters is refused, nothing created", async () => {
  const out = await call({ op: "chart", title: "t", goal: "g", notes: "n".repeat(401) });
  assert.match(out, /the new entry in "Notes" is 401 characters long, over the limit of 400/);
  assert.deepEqual(writes(), []);
});

for (const mark of ["<!--", "-->"]) {
  test(`an entry with ${mark} is refused for every op that takes text, before any gh call`, async () => {
    const bad = `a ${mark} b`;
    const inputs = /** @type {Array<Record<string, string>>} */ ([
      { op: "chart", title: bad },
      { op: "chart", goal: bad },
      { op: "chart", notes: bad },
      { op: "open", ref: "8", question: bad },
      { op: "open", ref: "8", question: "q", owner: bad },
      { op: "decide", ref: "8", name: bad, answer: "a" },
      { op: "decide", ref: "8", name: "pick", answer: bad },
      { op: "decide", ref: "8", name: "pick", answer: "a", link: bad },
      { op: "fog", ref: "8", question: bad },
      { op: "scope_out", ref: "8", question: bad },
      { op: "scope_out", ref: "8", question: "q", reason: bad },
      { op: "slice", ref: "8", link: bad },
    ]);
    for (const input of inputs) {
      calls = [];
      const out = await call(input);
      const what = JSON.stringify(input);
      assert.match(out, new RegExp(`contains "${mark}"`), what);
      assert.match(out, /Nothing was written/, what);
      // only the workspace note's git probe runs: no gh call, so no read and no write
      assert.deepEqual(
        calls.filter((c) => c.cmd === "gh"),
        [],
        what,
      );
    }
  });
}

test("deciding on an epic whose Open decisions are over the limit is allowed: it shrinks", async () => {
  const open = Array.from({ length: 42 }, (_, i) => `- [ ] q${i}`).join("\n");
  issues[8] = {
    title: "Epic: big",
    body: `## Goal\n\nship\n\n## Open decisions\n\n${open}\n`,
    labels: [{ name: "epic" }],
  };
  const out = await call({ op: "decide", ref: "8", name: "q0", answer: "yes" });
  assert.match(out, /open decisions \(41\):/);
  assert.match(out, /decided: 1/);
  assert.equal(writes().length, 1);
  const grow = await call({ op: "open", ref: "8", question: "one more" });
  assert.match(grow, /the section "Open decisions" is 43 lines long, over the limit of 40/);
  assert.equal(writes().length, 1, "the refused op wrote nothing more");
});

test("the whole body over its limit refuses an op that grows it, even when the section fits", async () => {
  const sec = (/** @type {string} */ name, /** @type {number} */ n) =>
    `## ${name}\n\n` + Array.from({ length: n }, (_, i) => `- ${name[0]}${i}`).join("\n");
  issues[8] = {
    title: "Epic: big",
    body: [
      "## Goal\n\nship",
      sec("Notes", 40),
      sec("Open decisions", 40),
      sec("Decisions so far", 40),
      sec("Not yet specified", 30),
    ].join("\n\n"),
    labels: [{ name: "epic" }],
  };
  const grow = await call({ op: "fog", ref: "8", question: "one more" });
  assert.match(grow, /the whole epic body is \d+ lines long, over the limit of 150/);
  assert.match(grow, /already over the limit/);
  assert.deepEqual(writes(), []);
  // "Out of scope" is `_none_` (6 characters) now: "- x" replaces it, same lines, fewer characters
  const same = await call({ op: "scope_out", ref: "8", question: "x" });
  assert.match(same, /^epic: Epic: big/);
  assert.equal(writes().length, 1);
});

// ── fix round 1 (#114): a heading line cannot move text into another section ───────────────

test("every text input with a heading line is refused by name before gh is called; `#42` is not a heading", async () => {
  /** @type {Array<Record<string, string>>} */
  const inputs = [
    { op: "chart", title: "t", goal: "g\n## Notes\nINJECTED" },
    { op: "chart", title: "t", notes: "n\n  # Goal" },
    { op: "chart", title: "## Goal", goal: "g" },
    { op: "open", ref: "8", question: "q\n## Goal\nINJECTED" },
    { op: "open", ref: "8", question: "q", owner: "o\n### x" },
    { op: "open", ref: "8", question: "q", from_fog: "#\tx" },
    { op: "decide", ref: "8", name: "n", answer: "a\n## Slices\n- [ ] #9" },
    { op: "decide", ref: "8", name: "## n", answer: "a" },
    { op: "decide", ref: "8", name: "n", answer: "a", link: "l\n#" },
    { op: "fog", ref: "8", question: "q\n \t## Goal" },
    { op: "scope_out", ref: "8", question: "q", reason: "r\n## Goal\nx" },
    { op: "slice", ref: "8", link: "#9\n## Goal\nx" },
  ];
  for (const input of inputs) {
    calls = [];
    const out = await call(input);
    const field = Object.keys(input).find((k) => /(^|\n)[ \t]*#+([ \t]|$)/.test(input[k] ?? ""));
    assert.match(out, new RegExp(`the ${field} has a line that starts with "#"`), out);
    assert.match(out, /write it without a heading line\. Nothing was written\./);
    assert.deepEqual(
      calls.filter((c) => c.cmd === "gh"),
      [],
      JSON.stringify(input),
    );
  }
  const ok = await call({ op: "slice", ref: "8", link: "#42" });
  assert.match(ok, /slices: 1/);
  assert.equal(writes().length, 1);
});

test("the sizes are measured on the body as it is parsed back: a stored indented heading that the op moves to column 0 cannot grow another section past its limit", async () => {
  const fog = ["- dim", "   ## Goal", "   l1", "   l2", "   l3", "   l4", "   l5"].join("\n");
  issues[8] = { title: "Epic: big", body: epicBody(fog), labels: [{ name: "epic" }] };
  const out = await call({ op: "fog", ref: "8", question: "one more" });
  assert.match(out, /the section "Goal" is 7 lines long, over the limit of 5/);
  assert.match(out, /Nothing was written/);
  assert.deepEqual(writes(), []);
});

// ── fix round 2 (#114): Unicode indentation, and an op changes only what it writes ────────────

test("the two-step attack: an entry with a heading after U+00A0 (or U+FEFF, U+3000, a vertical tab) is refused at the first op", async () => {
  for (const ws of ["\u00a0", "\ufeff", "\u3000", "\v"]) {
    calls = [];
    const out = await call({ op: "fog", ref: "8", question: `q\n${ws}## Goal\ninjected` });
    assert.match(out, /the question has a line that starts with "#".*Nothing was written\./s);
    assert.deepEqual(writes(), [], JSON.stringify(ws));
  }
  calls = [];
  const ok = await call({ op: "fog", ref: "8", question: "see #42, and a # mid-line" });
  assert.match(ok, /fog: 2/);
  assert.equal(writes().length, 1, "a legal entry with #42 or a mid-line # is accepted");
});

test("a stored line that the op's trim would turn into a heading is refused before any write, naming the section that would change", async () => {
  issues[8] = {
    title: "Epic: big",
    body: epicBody("- q\n\u00a0## Goal\ninjected"),
    labels: [{ name: "epic" }],
  };
  const out = await call({ op: "fog", ref: "8", question: "another" });
  assert.match(
    out,
    /this op would change the section "Goal" \(a section this op does not target\)/,
  );
  assert.match(out, /Remove that heading line .* then run the op again\. Nothing was written\./);
  assert.deepEqual(writes(), []);
});

test("an untouched section whose stored text would read back as a heading refuses an op on another section", async () => {
  const body = `${epicBody()}\n\n## Notes\n\n\u3000## Goal\ninjected\n`;
  issues[8] = { title: "Epic: big", body, labels: [{ name: "epic" }] };
  const out = await call({ op: "slice", ref: "8", link: "#42" });
  assert.match(
    out,
    /this op would change the section "Goal" \(a section this op does not target\)/,
  );
  assert.deepEqual(writes(), []);
});
