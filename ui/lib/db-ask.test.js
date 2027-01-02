// #269, #333: a schema-change yes is never asked of the owner. isDbAsk needs one schema word and one
// yes word; questionTexts gives each question with its own choices; ownerText joins every text.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DB_ASK_RULE, isDbAsk, isDbAskIn, ownerText, questionTexts } from "./db-ask.js";

test("isDbAsk: one schema word and one yes word match; either alone does not", () => {
  const yes = [
    "May I run the migration?",
    "Do you approve the schema migration?",
    "Permission to migrate the database?",
    "Please consent to the migration.",
    "Authorize the ALTER TABLE on orders.",
    "Go ahead with the migration?",
    "Your yes for the drop table, please.",
  ];
  for (const text of yes) assert.equal(isDbAsk(text), true, text);
  const no = [
    "Which database host holds the staging data?",
    "I need your approval to apply the database change.",
    "Approve the SQL text in CLAUDE.md?",
    "May I push the branch?",
    "Do you approve the design?",
    "",
    undefined,
  ];
  for (const text of no) assert.equal(isDbAsk(text), false, String(text));
});

test("isDbAsk reads whole words, any case", () => {
  assert.equal(isDbAsk("MAY I run the MIGRATION"), true);
  assert.equal(isDbAsk("the go-ahead-ness of the migration"), false, "no whole 'go ahead'");
});

test("#333 questionTexts: an ask's question with its options; never its why, recommendation or default", () => {
  const ask = { question: "Q", why: "W", recommendation: "R", defaultAction: "D", options: ["o1", { label: "o2", meaning: "m2" }], issue: 84 }; // prettier-ignore
  assert.deepEqual(questionTexts(ask), ["Q\no1\no2\nm2"]);
  const bg = { question: "Which text goes in?", why: "The database schema text needs your approval.", options: ["Approve"] }; // prettier-ignore
  assert.equal(isDbAskIn(questionTexts(bg)), false, "a schema word in the why is background");
  const real = { question: "May I apply the migration?", options: [{ label: "Yes", meaning: "runs it" }] }; // prettier-ignore
  assert.equal(isDbAskIn(questionTexts(real)), true);
});

test("#333 questionTexts: each form field that is not a note, with its options; never title, description or notes", () => {
  const form = {
    title: "Approve the schema text",
    description: "The database schema section of CLAUDE.md changes.",
    fields: [
      { id: "n", type: "note", label: "Schema migration", value: "May I apply the migration?" },
      { id: "d", type: "select", label: "The CLAUDE.md text", options: [{ label: "Approve", description: "writes it" }] }, // prettier-ignore
      { id: "s", type: "select", label: "Apply the schema migration?", options: [{ label: "Yes", description: "May I" }] }, // prettier-ignore
    ],
  };
  const texts = questionTexts(form);
  assert.deepEqual(texts, ["The CLAUDE.md text\nApprove\nwrites it", "Apply the schema migration?\nYes\nMay I"]); // prettier-ignore
  assert.equal(isDbAskIn(texts), true, "the third field asks one in itself");
  assert.equal(
    isDbAskIn(texts.slice(0, 1)),
    false,
    "the note and the title never pair with Approve",
  );
  assert.equal(isDbAskIn(undefined), false);
});

test("ownerText joins every text the owner sees, nested options and fields included", () => {
  const ask = { question: "Q", why: "W", recommendation: "R", defaultAction: "D", options: ["o1", { label: "o2", meaning: "m2" }], issue: 84, _by: "dev" }; // prettier-ignore
  const text = ownerText(ask);
  for (const part of ["Q", "W", "R", "D", "o1", "o2", "m2"]) assert.ok(text.includes(part), part);
  assert.ok(!text.includes("dev"), "the internal stamp is no owner text");
});

test("#333 the rule says schema change, names the record card, never who applies it", () => {
  assert.match(DB_ASK_RULE, /a schema change is never asked of the owner: his yes to the Design covers it/); // prettier-ignore
  assert.match(DB_ASK_RULE, /record card: the tasks tool, op "flow" to "waiting-owner" with `records`/); // prettier-ignore
  assert.match(DB_ASK_RULE, /A missing fact is asked as that fact, without asking a yes/);
  assert.doesNotMatch(DB_ASK_RULE, /\bCI\b|by hand/);
});

test("#350 questionTexts: an option's upside and downside, and a tick box's own, are read too", () => {
  const pair = { upside: "The migration runs today.", downside: "It needs your yes." };
  const ask = { question: "Go on?", options: [{ label: "Yes", meaning: "goes on", ...pair }] };
  assert.equal(isDbAskIn(questionTexts(ask)), true);
  const tick = { fields: [{ id: "t", type: "checkbox", label: "Go on", ...pair }] };
  assert.equal(isDbAskIn(questionTexts(tick)), true);
});
