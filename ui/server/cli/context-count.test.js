// node:test coverage for context-count: the counting on small made-up texts and folders, and one
// run on this repo's own files that proves the listing comes from the loader.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseJSON } from "../../lib/json.js";
import { testTempDir } from "../../lib/test-temp-dir.js";
import {
  blockSources,
  budgetWords,
  CEILINGS,
  checkBudget,
  collect,
  countWords,
  emphasis,
  fileSources,
  repeats,
  restOf,
  run,
  totals,
} from "./context-count.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

/** @typedef {import("./context-count.js").Source} Source */

/** @param {string} id @param {string} text @param {boolean} [start] @returns {Source} */
const source = (id, text, start = true) => ({ id, text, start, when: "always" });

/** A made-up framework folder with one domain, `shop`. @param {Record<string, string>} [extra] */
function fakeRoot(extra = {}) {
  const root = testTempDir("xm-context-count-");
  /** @type {Record<string, string>} */
  const files = {
    "ui/orchestrator-spine.md": "one two three four five",
    "ui/robot-block.md": "one two three",
    "domains/shop/orchestrator.md": "one two",
    "domains/shop/domain.json": JSON.stringify({
      name: "shop",
      engine: { name: "node", projectFile: "package.json" },
      inventory: { scenes: [], scripts: [] },
      plugin: "domains/shop/plugin",
      orchestrator: "domains/shop/orchestrator.md",
    }),
    "domains/shop/plugin/skills/till/SKILL.md":
      "---\nname: till\ndescription: Counts the till.\nagents: [builder]\n---\nBody.\n",
    "plugin/skills/route/SKILL.md":
      "---\nname: route\nagents: [orchestrator]\ndescription: Routes: one step.\n---\nBody.\n",
    "plugin/agents/builder.md":
      "---\nname: builder\ndescription: >-\n  Builds the\n  next slice.\nmodel: opus\n---\nYou build one slice.\n",
    ...extra,
  };
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), text);
  }
  return root;
}

test("countWords splits on white space; an empty text has no word", () => {
  assert.equal(countWords("  one two\n\n- three\t`four five` "), 6);
  assert.equal(countWords(" \n "), 0);
});

test("fileSources lists the spine, the domain text, agents and skills, and marks what is there at the start", () => {
  const got = fileSources(fakeRoot(), "shop");
  const byId = new Map(got.map((s) => [s.id, s]));
  assert.deepEqual(
    [...byId.keys()],
    [
      "ui/orchestrator-spine.md",
      "domains/shop/orchestrator.md",
      "plugin/agents/builder.md description",
      "plugin/agents/builder.md prompt",
      "plugin/skills/route/SKILL.md description",
      "domains/shop/plugin/skills/till/SKILL.md description",
    ],
  );
  assert.equal(
    byId.get("plugin/agents/builder.md description")?.text,
    "builder: Builds the next slice.",
  );
  assert.equal(byId.get("plugin/agents/builder.md prompt")?.text.trim(), "You build one slice.");
  assert.equal(
    byId.get("plugin/skills/route/SKILL.md description")?.text,
    "route: Routes: one step.",
  );
  assert.deepEqual(
    got.filter((s) => !s.start).map((s) => s.id),
    ["plugin/agents/builder.md prompt", "domains/shop/plugin/skills/till/SKILL.md description"],
  );
});

test("restOf gives the text of the joined prompt that no listed part holds", () => {
  assert.equal(restOf("spine\n\nblock\n\nextra $& line", ["spine", "block"]), "extra $& line");
  assert.equal(restOf("spine\n\nblock", ["spine", "block", ""]), "");
});

test("totals adds the start words and all words", () => {
  assert.deepEqual(totals([source("a", "one two"), source("b", "one two three", false)]), {
    start: 2,
    all: 5,
  });
});

test("repeats finds a sentence of 8 words in two sources, across wrapping and marks", () => {
  const a = source(
    "a",
    "Intro.\n\n- Never push the branch before the **owner** has\n  said yes. Short one.",
  );
  const b = source("b", "Never push the branch before the owner has said yes.\n\nShort one.");
  assert.deepEqual(repeats([a, b]), [
    { sentence: "never push the branch before the owner has said yes", sources: ["a", "b"] },
  ]);
});

test("repeats leaves out a sentence said twice in one source, and one of 7 words", () => {
  const twice = "This sentence has exactly nine words in it now. ";
  assert.deepEqual(repeats([source("a", twice + twice), source("b", "Other text.")]), []);
  const seven = "One two three four five six seven.";
  assert.deepEqual(repeats([source("a", seven), source("b", seven)]), []);
});

test("emphasis counts whole words in any letter case, and the capitals only as capitals", () => {
  const got = emphasis([source("a", "Plan the plan. NEVER planned, never."), source("b", "plan")]);
  assert.deepEqual(
    got.find((e) => e.word === "plan"),
    {
      word: "plan",
      count: 3,
      sources: [
        { id: "a", count: 2 },
        { id: "b", count: 1 },
      ],
    },
  );
  assert.equal(got.find((e) => e.word === "NEVER")?.count, 1);
});

test("a text over its ceiling is one line with the number, the ceiling and how it is raised", () => {
  const got = checkBudget({ "ui/a.md": 12, "ui/b.md": 10 }, { "ui/a.md": 11, "ui/b.md": 10 });
  assert.equal(got.length, 1);
  assert.match(got[0] ?? "", /^ui\/a\.md: 12 words, ceiling 11\./);
  assert.match(got[0] ?? "", /editing CEILINGS .* in a reviewed commit/);
});

test("a text under or at its ceiling passes; a text with no ceiling fails", () => {
  assert.deepEqual(checkBudget({ "ui/a.md": 11 }, { "ui/a.md": 11 }), []);
  assert.match(
    checkBudget({ "ui/new-block.md": 3 }, {})[0] ?? "",
    /ui\/new-block\.md: 3 words, no ceiling/,
  );
});

/** @param {string} text a new block's text @returns {Source[]} */
const newBlock = (text) => blockSources({ getNewBlock: () => text }, `spine ${text}`, fakeRoot());

test("a new get*Block has no ceiling, so --check fails on it, whatever its size", () => {
  const block = newBlock("word ".repeat(5000)).find((s) => s.id.includes("getNewBlock"));
  assert.equal(block?.capped, true);
  assert.equal(block?.start, true);
  const words = budgetWords("shop", block ? [block] : []);
  assert.deepEqual(words, {
    "ui/server/core/config.js getNewBlock()": 5000,
    "shop at session start": 5000,
  });
  const bad = checkBudget(words, { "shop at session start": 9000 });
  assert.equal(bad.length, 1);
  assert.match(bad[0] ?? "", /getNewBlock\(\): 5000 words, no ceiling/);
});

test("a block file no get*Block reads is listed, with a ceiling of its own", () => {
  const file = newBlock("x").find((s) => s.id === "ui/robot-block.md");
  assert.deepEqual([file?.start, file?.capped], [false, true]);
});

test("descriptions have no row of their own, but count in the total at session start", () => {
  const words = budgetWords("shop", fileSources(fakeRoot(), "shop"));
  assert.deepEqual(words, {
    "ui/orchestrator-spine.md": 5,
    "domains/shop/orchestrator.md": 2,
    "shop at session start": 16,
  });
});

test("--check passes on this repo, for all domains and for one; no ceiling is left over", async () => {
  const all = await run(["--check"], ROOT);
  assert.equal(all.code, 0, all.out);
  assert.match(all.out, new RegExp(` ${Object.keys(CEILINGS).length} texts and totals`));
  const one = await run(["--check", "--domain=framework"], ROOT);
  assert.equal(one.code, 0, one.out);
  // 3 other domains: a domain text and a total each.
  assert.match(one.out, new RegExp(` ${Object.keys(CEILINGS).length - 6} texts and totals`));
});

test("an unknown or empty domain and an unknown flag are refused with exit 1, also with --check", async () => {
  for (const argv of [["--domain=nowhere"], ["--check", "--domain=nowhere"]]) {
    const { code, out } = await run(argv, ROOT);
    assert.equal(code, 1, argv.join(" "));
    assert.match(out, /nowhere.*available: .*webapp/);
  }
  assert.equal((await run(["--check", "--domain="], ROOT)).code, 1);
  assert.equal((await run(["--wrong"], ROOT)).code, 1);
});

test("the Codex companion path is one word, whatever folder the checkout is in", async () => {
  const codex = (await collect(ROOT, "webapp")).find((s) => s.id === "ui/codex-block.md");
  assert.ok(!codex?.text.includes(ROOT), "no checkout path in the counted text");
});

test("on this repo the listing holds every block file, the inline blocks and the tool descriptions", async () => {
  const sources = await collect(ROOT, "webapp");
  const byId = new Map(sources.map((s) => [s.id, s]));
  for (const f of readdirSync(path.join(ROOT, "ui")).filter((n) => n.endsWith("-block.md")))
    assert.ok(byId.has(`ui/${f}`), f);
  for (const get of ["getEconomicsBlock", "getIssuekitBlock", "getBranchModelBlock"])
    assert.equal(byId.get(`ui/server/core/config.js ${get}()`)?.start, true, get);
  assert.ok(!byId.has("ui/server/core/session.js orchestratorAppend()"), "every part is listed");
  // Codex and Hermes on, Kimi off: the Claude reviewer block is not in that session.
  assert.equal(byId.get("ui/codex-block.md")?.start, true);
  assert.equal(byId.get("ui/hermes-block.md")?.start, true);
  assert.equal(byId.get("ui/claude-reviewer-block.md")?.start, false);
  assert.equal(byId.get("ui/kimi-block.md")?.start, false);
  // An always-loaded tool is there at the start, a deferred one is not.
  assert.equal(byId.get("mcp__ui__tasks description")?.start, true);
  assert.equal(byId.get("mcp__ui__library description")?.start, false);
  assert.equal(byId.size, sources.length, "every id once");
});

test("the outputs: a table with the total, and --json with repeats and words when asked", async () => {
  const table = await run(["--domain=framework"], ROOT);
  assert.equal(table.code, 0);
  assert.match(table.out, /^framework: \d+ words at session start, \d+ in all$/m);
  assert.match(table.out, /^not counted: .*Autonomous.*Pulse.*sync hold/m);
  const json = await run(["--domain=framework", "--json", "--repeats", "--words"], ROOT);
  const got =
    /** @type {{ domains: { domain: string, start: number }[], repeats: unknown[], words: unknown[] }} */ (
      parseJSON(json.out)
    );
  assert.equal(got.domains[0]?.domain, "framework");
  assert.ok((got.domains[0]?.start ?? 0) > 0);
  assert.ok(Array.isArray(got.repeats) && Array.isArray(got.words));
});
