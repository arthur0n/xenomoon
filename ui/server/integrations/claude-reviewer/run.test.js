// #272: the Claude reviewer runs Fable, and repeats once with Opus only on an SDK usage-limit
// text; every result names the model. The fresh run is a fake; no model is started.
import { test } from "node:test";
import assert from "node:assert/strict";
import { CLAUDE_CAP_MS, isUsageLimit, reviewerEnv, runClaudeReview } from "./run.js";
import { GIT_SERVER, GIT_TOOL } from "./git-tool.js";

/** @typedef {NonNullable<NonNullable<Parameters<typeof runClaudeReview>[1]>["fresh"]>} Fresh */
/** @typedef {Parameters<Fresh>[0]} FreshInput */

/** A fake fresh run answering from `answers` by model, recording each call.
 * @param {Record<string, Awaited<ReturnType<Fresh>>>} answers @param {FreshInput[]} calls @returns {Fresh} */
const fake = (answers, calls) => async (input) => {
  calls.push(input);
  const a = answers[String(input.model)];
  assert.ok(a, `no answer for ${input.model}`);
  return a;
};

/** A failed run whose raw SDK error is a usage-limit text (fresh-agent's reason wraps it). */
const LIMIT = { ok: /** @type {const} */ (false), reason: "the fresh agent ended with an error: Fable 5 requires usage credits", sdkError: "Fable 5 requires usage credits" }; // prettier-ignore

void test("Fable answers: one run, in the repo, with the git tool, the read boundary and Codex's 40 min cap", async () => {
  /** @type {FreshInput[]} */
  const calls = [];
  const r = await runClaudeReview({ prompt: "ATTACK", cwd: "/repo/alpha-app" }, { fresh: fake({ fable: { ok: true, text: "TOTAL: 0 findings", model: "claude-fable-5-2" } }, calls) }); // prettier-ignore
  assert.deepEqual(r, { ok: true, text: "TOTAL: 0 findings", model: "claude-fable-5-2" });
  assert.equal(calls.length, 1);
  const c = calls[0];
  assert.equal(c?.cwd, "/repo/alpha-app");
  assert.equal(c?.deadlineMs, CLAUDE_CAP_MS);
  assert.equal(CLAUDE_CAP_MS, 40 * 60_000);
  assert.ok(c?.prompt.endsWith("\n\nATTACK"), "the same prompt Codex gets, after the preamble");
  assert.deepEqual(c?.allow, [GIT_TOOL]);
  assert.ok(c?.mcpServers && GIT_SERVER in c.mcpServers);
  assert.equal(c?.hooks?.PreToolUse?.[0]?.matcher, "Read|Grep|Glob");
});

void test("a caller's cap (the comment verdicts' 20 min) is the deadline of every run", async () => {
  /** @type {FreshInput[]} */
  const calls = [];
  const fresh = fake({ fable: LIMIT, opus: { ok: true, text: "T", model: "" } }, calls); // prettier-ignore
  await runClaudeReview({ prompt: "P", cwd: "/r", capMs: 20 * 60_000 }, { fresh });
  assert.deepEqual(
    calls.map((c) => c.deadlineMs),
    [20 * 60_000, 20 * 60_000],
  );
});

void test("a usage-limit text from Fable: repeated once with Opus, and the result names Opus", async () => {
  /** @type {FreshInput[]} */
  const calls = [];
  const r = await runClaudeReview({ prompt: "P", cwd: "/r" }, { fresh: fake({ fable: LIMIT, opus: { ok: true, text: "T", model: "" } }, calls) }); // prettier-ignore
  assert.deepEqual(
    calls.map((c) => c.model),
    ["fable", "opus"],
  );
  assert.deepEqual(r, { ok: true, text: "T", model: "claude-opus-5-6" }, "the asked id when the run reported none"); // prettier-ignore
});

void test("any other Fable failure is not retried; Opus at its limit too fails naming both", async () => {
  /** @type {FreshInput[]} */
  const calls = [];
  const other = await runClaudeReview({ prompt: "P", cwd: "/r" }, { fresh: fake({ fable: { ok: false, reason: "timed out after 40 min" } }, calls) }); // prettier-ignore
  assert.equal(calls.length, 1, "no Opus run");
  assert.deepEqual(other, { ok: false, reason: "fable: timed out after 40 min", model: "fable" });
  const both = await runClaudeReview({ prompt: "P", cwd: "/r" }, { fresh: fake({ fable: LIMIT, opus: { ok: false, reason: "x: You've hit your limit", sdkError: "You've hit your limit" } }, [] ) }); // prettier-ignore
  assert.equal(both.ok, false);
  assert.match(/** @type {{ reason: string }} */ (both).reason, /fable hit its usage limit.*claude-opus-5-6 hit its usage limit/); // prettier-ignore
  assert.equal(isUsageLimit("You're out of extra usage"), true);
  assert.equal(isUsageLimit("timed out"), false);
});

void test("a failure that only quotes a usage-limit sentence is not retried (fix round 1, finding 1)", async () => {
  /** @type {FreshInput[]} */
  const calls = [];
  const quoted = "the fresh agent ended with an error: tool output said You've hit your limit";
  const r = await runClaudeReview({ prompt: "P", cwd: "/r" }, { fresh: fake({ fable: { ok: false, reason: quoted, sdkError: "tool output said You've hit your limit" } }, calls) }); // prettier-ignore
  assert.equal(calls.length, 1, "no Opus run");
  assert.equal(r.ok, false);
  const wrappedOnly = await runClaudeReview({ prompt: "P", cwd: "/r" }, { fresh: fake({ fable: { ok: false, reason: LIMIT.reason } }, calls) }); // prettier-ignore
  assert.equal(calls.length, 2, "a reason without the raw SDK text starts no Opus run");
  assert.equal(wrappedOnly.ok, false);
  assert.equal(isUsageLimit("Error: You've hit your limit"), false);
});

void test("the reviewer's environment drops credential-named variables, keeps the plan sign-in (finding 2)", async () => {
  /** @type {FreshInput[]} */
  const calls = [];
  const env = { PATH: "/bin", HOME: "/h", KEYCHAIN_PATH: "/k", OPENAI_API_KEY: "dummy", GH_TOKEN: "dummy", AWS_SECRET_ACCESS_KEY: "dummy", PGPASSWORD: "dummy", GOOGLE_APPLICATION_CREDENTIALS: "dummy", npm_config_authtoken: "dummy", ANTHROPIC_API_KEY: "dummy", ANTHROPIC_BASE_URL: "dummy", CLAUDE_CODE_OAUTH_TOKEN: "dummy-plan", CLAUDE_CODE_SESSION_ACCESS_TOKEN: "dummy-session" }; // prettier-ignore
  await runClaudeReview({ prompt: "P", cwd: "/r" }, { env, fresh: fake({ fable: { ok: true, text: "T", model: "m" } }, calls) }); // prettier-ignore
  assert.deepEqual(calls[0]?.env, { PATH: "/bin", HOME: "/h", KEYCHAIN_PATH: "/k", CLAUDE_CODE_OAUTH_TOKEN: "dummy-plan", CLAUDE_CODE_SESSION_ACCESS_TOKEN: "dummy-session" }); // prettier-ignore
  assert.deepEqual(reviewerEnv({ A: "1" }), { A: "1" });
  // fix round 2: authentication names too (dummy names on an injected object only).
  const auth = { npm_config__auth: "dummy", HTTP_AUTHORIZATION: "dummy", BASIC_AUTH_USER: "dummy", PROXY_AUTH: "dummy", GIT_AUTHOR_NAME: "t", CLAUDE_CODE_OAUTH_TOKEN: "dummy-plan" }; // prettier-ignore
  assert.deepEqual(reviewerEnv(auth), { GIT_AUTHOR_NAME: "t", CLAUDE_CODE_OAUTH_TOKEN: "dummy-plan" }); // prettier-ignore
});
