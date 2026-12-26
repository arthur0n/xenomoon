// #269: a database yes is never asked of the owner. isDbAsk needs one database word and one yes
// word; ownerText joins every text of an ask or form the owner sees.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DB_ASK_RULE, isDbAsk, ownerText } from "./db-ask.js";

test("isDbAsk: one database word and one yes word match; either alone does not", () => {
  const yes = [
    "May I run the migration?",
    "I need your approval to apply the database change.",
    "Do you approve the schema migration?",
    "Permission to migrate the database?",
    "Please consent to the migration.",
    "Authorize the database migration.",
    "Go ahead with the migration?",
    "Your yes for the database migration, please.",
  ];
  for (const text of yes) assert.equal(isDbAsk(text), true, text);
  const no = [
    "Which database host holds the staging data?",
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

test("ownerText joins every text the owner sees, nested options and fields included", () => {
  const ask = { question: "Q", why: "W", recommendation: "R", defaultAction: "D", options: ["o1", { label: "o2", meaning: "m2" }], issue: 84, _by: "dev" }; // prettier-ignore
  const text = ownerText(ask);
  for (const part of ["Q", "W", "R", "D", "o1", "o2", "m2"]) assert.ok(text.includes(part), part);
  assert.ok(!text.includes("dev"), "the internal stamp is no owner text");
  const form = { title: "T", description: "Desc", fields: [{ id: "f", label: "L", type: "select", options: [{ label: "yes", description: "May I run the migration?" }] }] }; // prettier-ignore
  assert.equal(isDbAsk(ownerText(form)), true);
});

test("the rule says the Design's yes covers it, only CI applies it, and how a missing fact is asked", () => {
  assert.match(DB_ASK_RULE, /the owner's yes to the Design covers it, and only CI applies it, never by hand/); // prettier-ignore
  assert.match(DB_ASK_RULE, /A missing fact is asked as that fact, without asking a yes/);
});
