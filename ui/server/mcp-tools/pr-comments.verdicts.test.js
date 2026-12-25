// #165: the verdicts prompt (T1..Tn, the snapshot's CLAUDE.md as quoted text for the fresh agent
// only), the strict block parsing, and the per-comment merge. Both reviewers are fakes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

process.env.GAME_DIR = mkdtempSync(path.join(tmpdir(), "xeno-verdicts-"));
process.env.CODEX_ENABLED = "true";
const { runVerdicts, parseBlocks } = await import("./pr-comments.verdicts.js");

/** @param {number} n @param {string} body */
const comment = (n, body) => ({ pr: 7, commentId: `C${n}`, threadId: `T${n}`, author: n === 1 ? "alice" : "bot[bot]", path: `src/f${n}.js`, line: 10 * n, outdated: false, body, bodySha: `s${n}` }); // prettier-ignore
/** @param {number} n @param {string} verdict @param {string} inCode @param {string} fix */
const block = (n, verdict, inCode, fix) => `=== T${n} ===\nverdict: ${verdict}\nin code: ${inCode}\nfix: ${fix}\n`; // prettier-ignore

void test("the prompt lists T1..Tn and gives the fresh agent the CLAUDE.md files as quoted text", async () => {
  /** @type {Record<string, string>} */ const prompts = {};
  /** @type {Record<string, string>} */ const files = { [path.join("/snap", "CLAUDE.md")]: "Run npm test.\nNever push." }; // prettier-ignore
  await runVerdicts({
    comments: [comment(1, "rename x"), comment(2, "null check")],
    dir: "/snap",
    deps: {
      readFile: (f) => files[f] ?? null,
      fresh: async ({ prompt: p, cwd }) => ((prompts.fresh = p), assert.equal(cwd, "/snap"), { ok: true, text: "" }), // prettier-ignore
      codex: async (p, dir) => ((prompts.codex = p), assert.equal(dir, "/snap"), { ok: true, text: "" }), // prettier-ignore
    },
  });
  assert.match(prompts.fresh ?? "", /^T1: src\/f1\.js:10 by alice\n {4}rename x$/m);
  assert.match(prompts.fresh ?? "", /^T2: src\/f2\.js:20 by bot\[bot\]\n {4}null check$/m);
  assert.match(
    prompts.fresh ?? "",
    /^> Run npm test\.\n> Never push\.$/m,
    "CLAUDE.md quoted line by line",
  );
  assert.doesNotMatch(prompts.fresh ?? "", /^Run npm test\.$/m, "never as bare text");
  assert.match(prompts.codex ?? "", /^T2: /m);
  assert.doesNotMatch(prompts.codex ?? "", /Run npm test/, "Codex gets no CLAUDE.md block");
});

void test("strict parsing: a block with a wrong value, an extra line or a duplicate key is left out", () => {
  const text = [
    block(1, "valid — the name is wrong", "present", "rename x to count"),
    block(2, "maybe — no idea", "present", "none"),
    block(3, "valid — ok", "present", "none") + "extra line\n",
    block(4, "unsure — cannot tell", "already fixed", "none"),
    block(4, "valid — again", "present", "none"),
    block(5, "not valid — the check exists", "not applicable", "none"),
  ].join("");
  const b = parseBlocks(text);
  assert.deepEqual([...b.keys()], [1, 5]);
  assert.deepEqual(b.get(1), { verdict: "valid: the name is wrong", inCode: "present", fix: "rename x to count" }); // prettier-ignore
});

void test("both verdicts merge per comment; a missing block makes that comment incomplete by name", async () => {
  const fresh = block(1, "valid — wrong name", "present", "rename it") + block(2, "not valid — guarded", "already fixed", "none"); // prettier-ignore
  const codex = block(1, "valid — wrong name", "already fixed", "rename x to count");
  const v = await runVerdicts({
    comments: [comment(1, "a"), comment(2, "b")],
    dir: "/snap",
    deps: { readFile: () => null, fresh: async () => ({ ok: true, text: fresh }), codex: async () => ({ ok: true, text: codex }) }, // prettier-ignore
  });
  assert.deepEqual(v[0], { fresh: "valid: wrong name", codex: "valid: wrong name", inCode: "present / Codex: already fixed", fix: "rename x to count" }); // prettier-ignore
  assert.deepEqual(v[1], { fresh: "not valid: guarded", codex: "", inCode: "already fixed", fix: "none", incomplete: "Codex: no valid block T2" }); // prettier-ignore
});

void test("a failed reviewer run makes every comment incomplete with its reason", async () => {
  const v = await runVerdicts({
    comments: [comment(1, "a")],
    dir: "/snap",
    deps: { readFile: () => null, fresh: async () => ({ ok: false, reason: "the run was aborted" }), codex: async () => ({ ok: true, text: block(1, "unsure — unclear", "present", "none") }) }, // prettier-ignore
  });
  assert.equal(v[0]?.incomplete, "fresh agent: the run was aborted");
  assert.equal(v[0]?.codex, "unsure: unclear");
});
