// plugin/hooks/subagent-report-contract.mjs (#223): the sub-agent stop hook blames a sub-agent
// only for a handoff file it wrote itself (its own `agent_transcript_path`), and only for a write
// whose tool_result succeeded. The decision is tested as a function over temp transcript files.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const HOOK = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "plugin",
  "hooks",
  "subagent-report-contract.mjs",
);
// A computed specifier, not a static import: tsc would follow a static one into plugin/hooks/.
/**
 * @typedef {object} Hook
 * @property {(payload: Record<string, unknown>, read: (p: string) => string) => ({ decision: "block", reason: string } | null)} reportContractDecision
 */
/** @type {unknown} */
const loaded = await import(pathToFileURL(HOOK).href);
const { reportContractDecision } = /** @type {Hook} */ (loaded);

const dir = mkdtempSync(path.join(os.tmpdir(), "subagent-report-contract-"));
after(() => {
  rmSync(dir, { recursive: true, force: true });
});

const HANDOFF = "/work/alpha-app/.xenomoon/handoffs/build-1.md";
const LONG = "Here is everything I did, in detail. ".repeat(20);

/** @param {string} id @param {string} [fp] */
const writeUse = (id, fp = HANDOFF) => ({
  type: "assistant",
  message: {
    role: "assistant",
    content: [{ type: "tool_use", id, name: "Write", input: { file_path: fp, content: "x" } }],
  },
});
/** @param {string} id @param {boolean} [isError] */
const result = (id, isError) => ({
  type: "user",
  message: {
    role: "user",
    content: [{ type: "tool_result", tool_use_id: id, is_error: isError, content: "r" }],
  },
});
const finalAnswer = {
  type: "assistant",
  message: { role: "assistant", content: [{ type: "text", text: LONG }] },
};

let n = 0;
/** @param {object[]} entries @returns {string} the file path */
const transcript = (entries) => {
  const p = path.join(dir, `t${++n}.jsonl`);
  writeFileSync(p, entries.map((e) => JSON.stringify(e)).join("\n") + "\n");
  return p;
};
/** @param {string} p */
const read = (p) => readFileSync(p, "utf8");

/** @param {{ main?: string, own?: string }} paths */
const decide = ({ main, own }) =>
  reportContractDecision({ transcript_path: main, agent_transcript_path: own }, read);

const ownPlain = () => transcript([finalAnswer]);
const mainDenied = () => transcript([writeUse("m1"), result("m1", true), finalAnswer]);
const mainWritten = () => transcript([writeUse("m2"), result("m2"), finalAnswer]);

test("no block: the main transcript's denied handoff write is not the sub-agent's", () => {
  assert.equal(decide({ main: mainDenied(), own: ownPlain() }), null);
});

test("no block: the main transcript's successful handoff write is not the sub-agent's", () => {
  assert.equal(decide({ main: mainWritten(), own: ownPlain() }), null);
});

test("no block: own transcript missing or unreadable lets the stop through", () => {
  const main = mainWritten();
  assert.equal(decide({ main }), null);
  assert.equal(decide({ main, own: path.join(dir, "absent.jsonl") }), null);
  assert.equal(decide({ main, own: dir }), null); // a directory: read throws EISDIR
});

test("no block: an own denied handoff write is no write", () => {
  assert.equal(decide({ own: transcript([writeUse("a"), result("a", true), finalAnswer]) }), null);
});

test("no block: an own handoff tool_use with no tool_result is not counted", () => {
  assert.equal(decide({ own: transcript([writeUse("a"), finalAnswer]) }), null);
});

test("no block: an own denied handoff write next to another id's success", () => {
  const own = transcript([
    writeUse("a"),
    result("a", true),
    writeUse("b", "/work/alpha-app/src/x.js"),
    result("b"),
    finalAnswer,
  ]);
  assert.equal(decide({ own }), null);
});

test("block: an own successful handoff write with a long answer", () => {
  const d = decide({ own: transcript([writeUse("a"), result("a"), finalAnswer]) });
  assert.equal(d?.decision, "block");
  assert.match(d?.reason ?? "", /handoffs\/build-1\.md/);
});

test("block: an own denied write, then a retry that succeeds with its own id", () => {
  const own = transcript([
    writeUse("a"),
    result("a", true),
    writeUse("b"),
    result("b"),
    finalAnswer,
  ]);
  assert.equal(decide({ own })?.decision, "block");
});

/** @param {string} own @returns {import("node:child_process").SpawnSyncReturns<string>} */
const runHook = (own) =>
  spawnSync(process.execPath, [HOOK], {
    input: JSON.stringify({ agent_transcript_path: own }),
    encoding: "utf8",
  });

test("command: the hook run as a command blocks an own successful handoff write", () => {
  const r = runHook(transcript([writeUse("a"), result("a"), finalAnswer]));
  assert.equal(r.status, 0);
  assert.match(r.stdout, /^\{.*"decision":"block".*\}$/);
});

test("command: the hook run as a command prints nothing for an own transcript with no handoff", () => {
  const r = runHook(ownPlain());
  assert.equal(r.status, 0);
  assert.equal(r.stdout, "");
});
