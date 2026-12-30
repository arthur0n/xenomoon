// #333: the 7 cards the old database check refused are replayed through the gate the tools call.
// None may be refused by the schema check; a real "May I apply the migration?" still is.
import { test } from "node:test";
import assert from "node:assert/strict";
import { testTempDir } from "../../lib/test-temp-dir.js";
import { DB_ASK_RULE, SCHEMA_WORDS, YES_WORDS, isDbAskIn, ownerText, questionTexts } from "../../lib/db-ask.js"; // prettier-ignore
import { CARDS } from "./question-gate.cards.fixture.js";

process.env.GAME_DIR = testTempDir("xeno-qgate-cards-");
const { refuseQuestion } = await import("./question-gate.js");
const { FLOW_VERSION } = await import("../features/tasks/flow-task.js");

/** @typedef {import("../../lib/types.js").Task} Task */

/** A flow task of `issue` at `at`. @param {string} issue @param {string} at @returns {Task} */
const flow = (issue, at) => ({
  id: `f${issue}`,
  title: `#${issue} · ${at}`,
  owner: "agent",
  status: "pending",
  kind: "flow",
  created: "2026-12-30T00:00:00.000Z",
  flow: { issue, at, triage: 0, fix: 0, placed: at, v: FLOW_VERSION },
});

/** @param {unknown} r */
const textOf = (r) =>
  /** @type {{ content: { text: string }[] } | undefined} */ (r)?.content[0]?.text ?? "";

/** Run `input` through the gate as ask-tool.js / form-tool.js call it.
 * @param {{ n: number, tool: "mcp__ui__ask" | "mcp__ui__form", input: Record<string, unknown> }} card
 * @param {Task[]} board */
function gate(card, board) {
  const { input } = card;
  const title = card.tool === "mcp__ui__form" ? input.title : input.question;
  return refuseQuestion(
    {
      issue: /** @type {number | undefined} */ (input.issue),
      toolName: card.tool,
      agent: card.n === 1 ? "main" : "background",
      question: String(title),
      text: ownerText(input),
      texts: questionTexts(input),
      log: () => {},
    },
    { readTasks: () => board, commentsGate: async () => ({ ok: true }) },
  );
}

/** The old rule (#269): "database", "db" and "sql" count as schema words, on the joined owner text. */
const words = (/** @type {string[]} */ w) => new RegExp(`(?<![\\w-])(?:${w.map((x) => x.replace(/ /g, "\\s+")).join("|")})(?![\\w-])`, "i"); // prettier-ignore
const OLD_SCHEMA = words([...SCHEMA_WORDS, "database", "db", "sql"]);
const YES = words(YES_WORDS);
const oldRuleRefuses = (/** @type {Record<string, unknown>} */ input) => {
  const joined = ownerText(input);
  return OLD_SCHEMA.test(joined) && YES.test(joined);
};

test("the fixture holds the 7 cards, in order", () => {
  assert.deepEqual(
    CARDS.map((c) => c.n),
    [1, 2, 3, 4, 5, 6, 7],
  );
  assert.deepEqual(
    CARDS.map((c) => c.tool),
    ["mcp__ui__ask", ..."123456".split("").map(() => "mcp__ui__form")],
  );
});

for (const card of CARDS) {
  test(`card ${card.n}: no question of it asks a schema-change yes`, () => {
    assert.equal(isDbAskIn(questionTexts(card.input)), false);
  });

  test(`card ${card.n}: the gate does not refuse it with the schema rule`, async () => {
    // Card 1 names issue 379 at Proof; cards 2 to 7 name no issue and none is open.
    const board = card.n === 1 ? [flow("379", "proof")] : [];
    const r = await gate(card, board);
    assert.doesNotMatch(textOf(r), /a schema change is never asked of the owner/);
    assert.ok(!textOf(r).includes(DB_ASK_RULE));
    if (card.n !== 1) assert.equal(r, undefined, "no other check refuses it either");
  });
}

test("control: 'May I apply the migration?' with a yes option is refused with the schema rule", async () => {
  const input = { question: "May I apply the migration?", options: [{ label: "Yes", meaning: "Apply it." }, { label: "No", meaning: "Do not." }] }; // prettier-ignore
  const r = await gate({ n: 0, tool: "mcp__ui__ask", input }, []);
  assert.equal(/** @type {{ isError?: boolean } | undefined} */ (r)?.isError, true);
  assert.ok(textOf(r).includes(DB_ASK_RULE));
});

test("the old rule (database, db, sql as schema words on the joined text) would refuse at least 6 of the 7 cards", () => {
  const refused = CARDS.filter((c) => oldRuleRefuses(c.input)).map((c) => c.n);
  assert.ok(refused.length >= 6, `old rule refused cards ${refused.join(", ")}`);
});
