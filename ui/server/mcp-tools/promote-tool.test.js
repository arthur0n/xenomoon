// promote tool (#147): kind `library` is prepared at filing; a refusal is the tool's answer and
// nothing is filed, a lesson that prepares is filed. GAME_DIR is a temp dir, never a real project.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const scratch = mkdtempSync(path.join(tmpdir(), "xeno-promote-tool-"));
process.env.GAME_DIR = scratch;
const { makePromoteTool } = await import("./promote-tool.js");
const { readPromotions } = await import("../features/promotions/promotions-store.js");
const { createRecord } = await import("../features/library/record-ops.js");

/** @param {string} name @param {"library" | "tools" | "skills" | "agents"} [kind] */
async function request(name, kind = "library") {
  /** @type {unknown[]} */
  const sent = [];
  const tool = makePromoteTool((m) => sent.push(m));
  const input = { kind, name, _by: undefined, reason: undefined };
  const r = await tool.handler(input, {});
  const first = r.content[0];
  return { text: first?.type === "text" ? first.text : "", sent };
}

test("a refused lesson request is answered with the sentence; nothing is filed or sent", async () => {
  const { text, sent } = await request("business-rules/x");
  assert.match(
    text,
    /^promote REJECTED: `business-rules\/x` is not promoted: a business rule belongs to one client/,
  );
  assert.deepEqual(sent, []);
  assert.ok(!existsSync(path.join(scratch, ".xenomoon", "promotions.json")));
});

test("tools, skills, agents: a name that is not one plain name is refused; nothing is filed or sent", async () => {
  // A real file under the joined location, so only the name check can refuse it.
  mkdirSync(path.join(scratch, "tools", "sub"), { recursive: true });
  writeFileSync(path.join(scratch, "tools", "sub", "x.gd"), "extends Node\n");
  writeFileSync(path.join(scratch, "outside"), "x\n");
  const cases = /** @type {const} */ ([
    ["tools", "sub/x.gd"],
    ["tools", "../outside"],
    ["skills", "sub\\thing"],
    ["agents", "a".repeat(121)],
    ["skills", ".hidden"],
  ]);
  for (const [kind, name] of cases) {
    const { text, sent } = await request(name, kind);
    assert.match(text, /^promote REJECTED: .* is not one plain name/);
    assert.deepEqual(sent, []);
  }
  assert.ok(!existsSync(path.join(scratch, ".xenomoon", "promotions.json")));
});

test("tools: a plain name that exists project-local is filed", async () => {
  mkdirSync(path.join(scratch, "tools"), { recursive: true });
  writeFileSync(path.join(scratch, "tools", "smoke_plain.gd"), "extends Node\n");
  const { text, sent } = await request("smoke_plain.gd", "tools");
  assert.match(text, /^Filed a promotion request for tools\/smoke_plain\.gd\./);
  assert.equal(sent.length, 1);
});

test("a lesson that prepares is filed as kind library", async () => {
  createRecord(
    { root: path.join(scratch, ".claude", "library"), domainRoot: null },
    {
      kind: "findings",
      slug: "backoff-cap",
      description: "retries back off and stop after a limit",
      by: "test",
      audience: "internal",
      status: "stable",
      sections: { why: "a retry without a limit turns one slow call into a storm of calls" },
    },
  );
  const { text, sent } = await request("findings/backoff-cap");
  assert.match(text, /^Filed a promotion request for library\/findings\/backoff-cap\./);
  assert.equal(sent.length, 1);
  assert.deepEqual(
    readPromotions()
      .filter((p) => p.kind === "library")
      .map((p) => [p.kind, p.name, p.status]),
    [["library", "findings/backoff-cap", "requested"]],
  );
});
