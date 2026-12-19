// node:test coverage for op archive of the epic tool (issue #218): an epic whose "Decisions so
// far" is over its limit refuses every write; archive moves those lines word for word out of the
// epic (GitHub: one issue comment; local: design/epics/<slug>.archive.md) and leaves one pointer
// line, so decide and fog work again. gh and git are the in-process fake of
// epic-tool-test-support.js; it keeps each `gh issue edit` body, so a later op reads the saved epic.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { callTool, makeFakeRunner, writesOf } from "./epic-tool-test-support.js";

const PROJECT = mkdtempSync(path.join(tmpdir(), "xeno-epic-archive-"));
process.env.GAME_DIR = PROJECT;
const { makeEpicTool } = await import("./epic-tool.js");

const fake = makeFakeRunner();
const writes = () => writesOf(fake.calls);
const t = makeEpicTool({ exec: fake.exec });
/** @param {object} input */
const call = (input) => callTool(t, input);

/** 20 decisions of about 350 characters each: over the 6,000-character section limit. */
const DECISIONS = Array.from(
  { length: 20 },
  (_, i) => `- **d${i}** — ${"alpha-app keeps this ".repeat(16)}(2026-12-0${i % 9})`,
).join("\n");

/** @param {string} decisions @param {string} [extra] */
const epicBody = (decisions, extra = "") =>
  `## Goal\n\nship\n\n## Open decisions\n\n- [ ] pick a store\n\n## Decisions so far\n\n${decisions}\n${extra}`;

const POINTER = /Decisions so far[\s\S]*- Earlier decisions moved word for word to /;

beforeEach(() => {
  fake.calls = [];
  fake.origin = true;
  fake.issues = {
    8: { title: "Epic: big", body: epicBody(DECISIONS), labels: [{ name: "epic" }] },
  };
});

test("GitHub epic over its limit: archive writes one comment equal to the old lines, leaves the pointer, then decide and fog work", async () => {
  assert.ok(DECISIONS.length > 6000);
  const blocked = await call({ op: "decide", ref: "8", name: "pick", answer: "a" });
  assert.match(blocked, /the section "Decisions so far" is \d+ characters long/);
  assert.deepEqual(writes(), []);
  const out = await call({ op: "archive", ref: "8" });
  assert.match(out, /^epic: Epic: big/);
  assert.deepEqual(
    writes().map((c) => c.args.slice(0, 3).join(" ")),
    ["issue comment 8", "issue edit 8"],
    "the comment comes first, then the save",
  );
  assert.equal(writes()[0]?.input, DECISIONS);
  const saved = String(fake.issues[8]?.body);
  assert.match(saved, POINTER);
  assert.match(saved, /a comment on this issue/);
  assert.doesNotMatch(saved, /\*\*d0\*\*/);
  assert.match(saved, /- \[ \] pick a store/, "other sections untouched");
  fake.calls = [];
  assert.match(await call({ op: "decide", ref: "8", name: "pick", answer: "a" }), /decided: 2/);
  assert.match(await call({ op: "fog", ref: "8", question: "dim" }), /fog: 1/);
  assert.equal(writes().length, 2);
  assert.match(String(fake.issues[8]?.body), /\*\*pick\*\* — a/);
});

test("local epic over its limit: archive appends the old lines to <slug>.archive.md, then decide and fog work; list skips the archive", async () => {
  fake.origin = false;
  const dir = path.join(PROJECT, "design", "epics");
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "big.md");
  const archive = path.join(dir, "big.archive.md");
  writeFileSync(file, `# Epic: big\n\n${epicBody(DECISIONS)}`);
  const blocked = await call({ op: "decide", ref: "big", name: "pick", answer: "a" });
  assert.match(blocked, /the section "Decisions so far" is \d+ characters long/);
  const out = await call({ op: "archive", ref: "big" });
  assert.match(out, /^epic: Epic: big/);
  assert.equal(readFileSync(archive, "utf8"), `${DECISIONS}\n`);
  const saved = readFileSync(file, "utf8");
  assert.match(saved, POINTER);
  assert.match(saved, /design\/epics\/big\.archive\.md/);
  assert.doesNotMatch(saved, /\*\*d0\*\*/);
  assert.match(await call({ op: "decide", ref: "big", name: "pick", answer: "a" }), /decided: 2/);
  assert.match(await call({ op: "fog", ref: "big", question: "dim" }), /fog: 1/);
  assert.equal(await call({ op: "list" }), "- big");
  assert.deepEqual(
    fake.calls.filter((c) => c.cmd === "gh"),
    [],
  );
});

/** Raw decision lines: two blank lines between entries, an entry with trailing spaces. */
const RAW = `${DECISIONS}\n\n\n- **spaced** — kept as typed   \n- **last** — done`;

test("archive keeps the raw lines word for word (blank-line runs, trailing spaces), on GitHub and locally", async () => {
  fake.issues[8] = { title: "Epic: big", body: epicBody(RAW), labels: [{ name: "epic" }] };
  await call({ op: "archive", ref: "8" });
  assert.equal(writes()[0]?.input, RAW);
  fake.origin = false;
  const dir = path.join(PROJECT, "design", "epics");
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "raw.md"), `# Epic: raw\n\n${epicBody(RAW)}`);
  await call({ op: "archive", ref: "raw" });
  assert.equal(readFileSync(path.join(dir, "raw.archive.md"), "utf8"), `${RAW}\n`);
});

test("a local ref ending in .archive is refused for every op and the archive file stays byte-identical", async () => {
  fake.origin = false;
  const dir = path.join(PROJECT, "design", "epics");
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "arc.md"), `# Epic: arc\n\n${epicBody(DECISIONS)}`);
  await call({ op: "archive", ref: "arc" });
  const archive = path.join(dir, "arc.archive.md");
  const bytes = readFileSync(archive);
  for (const input of [
    { op: "fog", question: "dim" },
    { op: "decide", name: "pick", answer: "a" },
    { op: "archive" },
    { op: "status" },
  ]) {
    const out = await call({ ...input, ref: "arc.archive" });
    assert.match(out, /"arc\.archive" is the decisions archive of an epic, not an epic/);
    assert.match(out, /Use the epic's own ref "arc"\./);
  }
  assert.deepEqual(readFileSync(archive), bytes);
});

test("archive refuses an empty Decisions section and writes nothing, on GitHub and locally", async () => {
  fake.issues[8] = { title: "Epic: big", body: epicBody("_none_"), labels: [{ name: "epic" }] };
  const out = await call({ op: "archive", ref: "8" });
  assert.match(out, /"Decisions so far" is empty.*Nothing was written\./);
  assert.deepEqual(writes(), []);
  fake.origin = false;
  const dir = path.join(PROJECT, "design", "epics");
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "empty.md"), `# Epic: empty\n\n${epicBody("")}`);
  assert.match(await call({ op: "archive", ref: "empty" }), /is empty/);
  assert.equal(existsSync(path.join(dir, "empty.archive.md")), false);
});

test("archive on an epic whose untouched section would read back as a heading is refused: no comment, no edit", async () => {
  const body = epicBody(DECISIONS, "\n## Notes\n\n　## Goal\ninjected\n");
  fake.issues[8] = { title: "Epic: big", body, labels: [{ name: "epic" }] };
  const out = await call({ op: "archive", ref: "8" });
  assert.match(out, /this op would change the section "Goal"/);
  assert.match(out, /Nothing was written\./);
  assert.deepEqual(writes(), []);
});
