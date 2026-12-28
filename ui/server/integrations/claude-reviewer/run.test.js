// #272: the Claude reviewer runs Fable, and repeats once with Opus only on an SDK usage-limit
// text; every result names the model. The fresh run is a fake; no model is started.
import { test } from "node:test";
import assert from "node:assert/strict";
import { BEAT_MS, CLAUDE_CAP_MS, MIN_OPUS_MS, isUsageLimit, reviewerEnv, runClaudeReview } from "./run.js"; // prettier-ignore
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
const LIMIT = { ok: /** @type {const} */ (false), reason: "the fresh agent ended with an error: Fable 5 requires usage credits", sdkError: "Fable 5 requires usage credits", usageLimit: true }; // prettier-ignore

void test("Fable answers: one run, in the repo, with the git tool and Codex's 40 min cap", async () => {
  /** @type {FreshInput[]} */
  const calls = [];
  const r = await runClaudeReview({ prompt: "ATTACK", cwd: "/repo/alpha-app" }, { now: () => 0, fresh: fake({ fable: { ok: true, text: "TOTAL: 0 findings", model: "claude-fable-5-2" } }, calls) }); // prettier-ignore
  assert.deepEqual(r, { ok: true, text: "TOTAL: 0 findings", model: "claude-fable-5-2" });
  assert.equal(calls.length, 1);
  const c = calls[0];
  assert.equal(c?.cwd, "/repo/alpha-app");
  assert.equal(c?.deadlineMs, CLAUDE_CAP_MS);
  assert.equal(CLAUDE_CAP_MS, 40 * 60_000);
  assert.ok(c?.prompt.endsWith("\n\nATTACK"), "the same prompt Codex gets, after the preamble");
  assert.deepEqual(c?.allow, [GIT_TOOL]);
  assert.ok(c?.mcpServers && GIT_SERVER in c.mcpServers);
});

/** A clock the fake run moves: each run takes `spent[model]` ms. @param {Record<string, number>} spent */
function clockRig(spent) {
  let t = 0;
  /** @type {FreshInput[]} */
  const calls = [];
  /** @type {Fresh} */
  const fresh = async (input) => {
    calls.push(input);
    t += spent[String(input.model)] ?? 0;
    return input.model === "fable" ? LIMIT : { ok: true, text: "T", model: "" };
  };
  return { calls, fresh, now: () => t };
}

void test("one deadline for both (F8): Opus gets the time Fable left, and is not started under 2 min", async () => {
  const a = clockRig({ fable: 15 * 60_000 });
  const r = await runClaudeReview({ prompt: "P", cwd: "/r" }, a);
  assert.equal(r.ok, true);
  assert.deepEqual(a.calls.map((c) => c.deadlineMs), [40 * 60_000, 25 * 60_000]); // prettier-ignore
  const b = clockRig({ fable: 19 * 60_000 });
  await runClaudeReview({ prompt: "P", cwd: "/r", capMs: 20 * 60_000 }, b);
  assert.deepEqual(b.calls.map((c) => c.deadlineMs), [20 * 60_000], "the verdicts' 20 min: 1 min left, no Opus"); // prettier-ignore
  const c = clockRig({ fable: 38 * 60_000 + 1 });
  const late = await runClaudeReview({ prompt: "P", cwd: "/r" }, c);
  assert.equal(c.calls.length, 1, "no Opus run");
  assert.equal(late.ok, false);
  assert.match(/** @type {{ reason: string }} */ (late).reason, /fable hit its usage limit.*claude-opus-5-6 not started: 120s left of the 40 min limit/); // prettier-ignore
  assert.equal(MIN_OPUS_MS, 2 * 60_000);
});

void test("a progress beat every 20 s while Claude reviews (F15), naming the model now running; stopped at the end", async () => {
  /** @type {{ fn: () => void, ms: number, stopped: boolean }} */
  const timer = { fn: () => {}, ms: 0, stopped: false };
  const every = (/** @type {() => void} */ fn, /** @type {number} */ ms) => ((timer.fn = fn), (timer.ms = ms), () => { timer.stopped = true; }); // prettier-ignore
  /** @type {{ model: string, seconds: number }[]} */
  const beats = [];
  let t = 0;
  /** @type {Fresh} */
  const fresh = async (input) => {
    t += 20_000;
    timer.fn();
    return input.model === "fable" ? LIMIT : { ok: true, text: "T", model: "" };
  };
  await runClaudeReview({ prompt: "P", cwd: "/r", onBeat: (b) => void beats.push(b) }, { fresh, every, now: () => t }); // prettier-ignore
  assert.equal(timer.ms, BEAT_MS);
  assert.equal(BEAT_MS, 20_000);
  assert.deepEqual(beats, [{ model: "fable", seconds: 20 }, { model: "claude-opus-5-6", seconds: 40 }], "the asked model (sdkModel)"); // prettier-ignore
  assert.equal(timer.stopped, true);
});

void test("a beat that throws is dropped: it never escapes the timer and the review goes on (fix round 1)", async () => {
  /** @type {() => void} */
  let tick = () => {};
  const every = (/** @type {() => void} */ fn) => ((tick = fn), () => {});
  let thrown = 0;
  /** @type {Fresh} */
  const fresh = async () => {
    assert.doesNotThrow(() => {
      tick();
    }, "the timer callback never throws");
    return { ok: true, text: "T", model: "m" };
  };
  const onBeat = () => {
    thrown += 1;
    throw new Error("the feed is gone");
  };
  const r = await runClaudeReview({ prompt: "P", cwd: "/r", onBeat }, { fresh, every, now: () => 0 }); // prettier-ignore
  assert.deepEqual(r, { ok: true, text: "T", model: "m" });
  assert.equal(thrown, 1, "the beat ran");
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
  const both = await runClaudeReview({ prompt: "P", cwd: "/r" }, { fresh: fake({ fable: LIMIT, opus: { ok: false, reason: "x: You've hit your limit", sdkError: "You've hit your limit", usageLimit: true } }, [] ) }); // prettier-ignore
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
