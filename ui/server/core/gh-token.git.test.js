// applyProjectGithubIdentity: the GIT_CONFIG_* list stays valid over every call sequence, and
// no failure path leaks the token. Sibling of gh-token.test.js; injected runner, never real gh.
import { test } from "node:test";
import assert from "node:assert/strict";
import { applyProjectGithubIdentity } from "./gh-token.js";

/** @typedef {Record<string, string | undefined>} Env */
/** @typedef {[string, string]} Pair */

const OURS = /** @type {Pair[]} */ ([
  ["credential.helper", ""],
  ["credential.helper", "!gh auth git-credential"],
]);
const FOREIGN = /** @type {Pair[]} */ ([
  ["core.pager", "cat"],
  ["user.name", "someone"],
]);
const okRun = () => ({ status: 0, stdout: "synthetic-project-token\n" });
const failRun = () => ({ status: 1, stdout: "" });

/** @param {Pair[]} pairs @param {Env} [extra] @param {string} [count] */
function envOf(pairs, extra = {}, count = String(pairs.length)) {
  /** @type {Env} */
  const env = { PATH: "/bin", ...extra, GIT_CONFIG_COUNT: count };
  pairs.forEach(([k, v], i) => {
    env[`GIT_CONFIG_KEY_${i}`] = k;
    env[`GIT_CONFIG_VALUE_${i}`] = v;
  });
  return env;
}

/** Assert the list is valid and return it: contiguous 0..count-1, no orphan key or value.
 * @param {Env} env @returns {Pair[]} */
function readValid(env) {
  const count = env.GIT_CONFIG_COUNT === undefined ? 0 : Number(env.GIT_CONFIG_COUNT);
  assert.ok(Number.isInteger(count) && count >= 0, `count is ${env.GIT_CONFIG_COUNT}`);
  const indices = Object.keys(env)
    .map((k) => /^GIT_CONFIG_(?:KEY|VALUE)_(\d+)$/.exec(k))
    .filter((m) => m !== null)
    .map((m) => Number(m[1]));
  assert.ok(
    indices.every((i) => i < count),
    `an orphan GIT_CONFIG_KEY/VALUE beyond count ${count}`,
  );
  return Array.from({ length: count }, (_, i) => {
    const k = env[`GIT_CONFIG_KEY_${i}`];
    const v = env[`GIT_CONFIG_VALUE_${i}`];
    assert.ok(k !== undefined && v !== undefined, `hole at index ${i}`);
    return /** @type {Pair} */ ([k, v]);
  });
}

/** @type {[string, () => { env: Env, foreign: Pair[] }][]} */
const starts = [
  ["no count", () => ({ env: { PATH: "/bin" }, foreign: [] })],
  ["count 0", () => ({ env: { PATH: "/bin", GIT_CONFIG_COUNT: "0" }, foreign: [] })],
  ["count 2, two foreign", () => ({ env: envOf(FOREIGN), foreign: FOREIGN })],
  [
    "our pair in the middle of foreign pairs",
    () => {
      const [a, b] = /** @type {[Pair, Pair]} */ (FOREIGN);
      return { env: envOf([a, ...OURS, b], { XENOMOON_GH_IDENTITY: "acme-a" }), foreign: FOREIGN };
    },
  ],
];

/** Each step: what it does and the list expected after it (`foreign` plus ours, or not).
 * @type {[string, ((e: Env) => void)[], boolean[]][]} */
const sequences = [
  ["apply", [(e) => apply(e, "acme-a")], [true]],
  ["apply, apply", [(e) => apply(e, "acme-a"), (e) => apply(e, "acme-a")], [true, true]],
  [
    "apply, remove block, apply",
    [(e) => apply(e, "acme-a"), (e) => apply(e, null), (e) => apply(e, "acme-a")],
    [true, false, true],
  ],
  ["apply as A, apply as B", [(e) => apply(e, "acme-a"), (e) => apply(e, "acme-b")], [true, true]],
  [
    "apply, lookup fails",
    [
      (e) => apply(e, "acme-a"),
      (e) => {
        assert.throws(() => apply(e, "acme-a", failRun), /not logged in/);
      },
    ],
    [true, false],
  ],
];

/** @param {Env} env @param {string | null} user @param {() => import("./gh-token.js").GhResult} [run] */
function apply(env, user, run = okRun) {
  return applyProjectGithubIdentity({
    projectDir: "/p",
    env,
    run,
    readSettings: () => (user === null ? null : { user }),
  });
}

for (const [startName, start] of starts)
  for (const [seqName, steps, withOurs] of sequences)
    test(`git config list: start "${startName}", sequence "${seqName}" stays valid, foreign pairs kept once in order`, () => {
      const { env, foreign } = start();
      steps.forEach((step, n) => {
        step(env);
        const expected = withOurs[n] ? [...foreign, ...OURS] : foreign;
        assert.deepEqual(readValid(env), expected, `after step ${n + 1}`);
        assert.equal(env.XENOMOON_GH_IDENTITY !== undefined, withOurs[n]);
        assert.equal(env.GH_TOKEN !== undefined, withOurs[n]);
        assert.equal(env.PATH, "/bin");
      });
    });

// Malformed starting envs. git refuses a count that is not a non-negative integer ("bogus count",
// exit 128) and stops on a missing key or value (git-config(1) ENVIRONMENT); empty means 0.

/** Apply twice, then remove the block, checking the list after each step.
 * @param {Env} env @param {Pair[]} kept the foreign pairs that survive */
function applyTwiceThenRemove(env, kept) {
  apply(env, "acme-a");
  assert.deepEqual(readValid(env), [...kept, ...OURS], "first call");
  apply(env, "acme-a");
  assert.deepEqual(readValid(env), [...kept, ...OURS], "second call");
  apply(env, null);
  assert.deepEqual(readValid(env), kept, "no block");
}

for (const count of ["abc", "-1", "1.5"])
  test(`a count git refuses ("${count}") keeps the foreign pairs from index 0, then a correct count`, () => {
    applyTwiceThenRemove(envOf([["core.pager", "cat"]], {}, count), [["core.pager", "cat"]]);
  });

test("an empty count is 0 for git: the inert pair at index 0 is not turned on", () => {
  applyTwiceThenRemove(envOf([["core.pager", "cat"]], {}, ""), []);
});

test("count 3 with two pairs: the missing pair is dropped, the list is contiguous and the count right", () => {
  const env = envOf(FOREIGN, {}, "3");
  apply(env, "acme-a");
  assert.equal(env.GIT_CONFIG_COUNT, "4");
  applyTwiceThenRemove(env, FOREIGN);
});

test("a foreign pair equal to ours stays: only the last occurrence (ours) is replaced, calls are stable", () => {
  const env = envOf(OURS);
  for (let n = 1; n <= 3; n++)
    assert.deepEqual((apply(env, "acme-a"), readValid(env)), [...OURS, ...OURS], `call ${n}`);
  apply(env, null);
  assert.deepEqual(readValid(env), OURS, "no block: the foreign pair is left");
});

/** Run `fn` while stdout and stderr writes are captured.
 * @param {() => void} fn @returns {string} everything written */
function captureWrites(fn) {
  const out = process.stdout.write;
  const err = process.stderr.write;
  let seen = "";
  /** @param {unknown} chunk */
  const grab = (chunk) => {
    seen += String(chunk);
    return true;
  };
  process.stdout.write = /** @type {typeof process.stdout.write} */ (grab);
  process.stderr.write = /** @type {typeof process.stderr.write} */ (grab);
  try {
    fn();
  } catch {
    // the throw is checked by the caller
  } finally {
    process.stdout.write = out;
    process.stderr.write = err;
  }
  return seen;
}

const TOKEN = "synthetic-project-token";
const withToken = (/** @type {string} */ code) =>
  Object.assign(new Error(`spawnSync gh ${code} ${TOKEN}`), { code, stderr: TOKEN });

/** @type {[string, import("./gh-token.js").GhResult & { stderr?: string } | null][]} */
const leakCases = [
  ["lookup fails, stderr and stdout carry the token", { status: 1, stdout: TOKEN, stderr: TOKEN }],
  ["timeout", { status: null, stdout: TOKEN, stderr: TOKEN, error: withToken("ETIMEDOUT") }],
  ["gh not found", { status: null, stdout: TOKEN, error: withToken("ENOENT") }],
  ["empty stdout, stderr carries the token", { status: 0, stdout: "", stderr: TOKEN }],
  ["settings throw", null],
];

for (const [name, result] of leakCases)
  test(`no leak (${name}): message, String, stack, JSON and the process streams stay clean`, () => {
    const settingsError = Object.assign(new Error("settings.json: bad block"), { token: TOKEN });
    const readSettings = result
      ? () => ({ user: "acme-a" })
      : () => {
          throw settingsError;
        };
    // The env already holds a token from an earlier call: the cleanup must not print it either.
    const env = envOf([], {});
    apply(env, "acme-a");
    assert.equal(env.GH_TOKEN, TOKEN);
    /** @type {unknown} */
    let caught;
    const written = captureWrites(() => {
      try {
        applyProjectGithubIdentity({
          projectDir: "/p",
          env,
          run: () => result ?? okRun(),
          readSettings,
        });
      } catch (e) {
        caught = e;
        throw e;
      }
    });
    assert.ok(caught instanceof Error, "must throw an Error");
    /** @type {[string, string][]} */
    const texts = [
      ["message", caught.message],
      ["String(err)", String(caught)],
      ["err.stack", caught.stack ?? ""],
      ["JSON.stringify(err)", JSON.stringify(caught)],
      ["stdout/stderr writes", written],
    ];
    for (const [label, text] of texts) assert.ok(!text.includes(TOKEN), `${label} holds the token`);
    assert.equal(written, "", "the function writes nothing");
  });
