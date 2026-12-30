// checkEnv drops a hub session's variables, keeps the caller's, and every XENOMOON_ name in ui/
// is placed on one of its two lists; the three public check scripts go through the runner.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { checkEnv, SESSION_VARS, NOT_SESSION } from "./check-env.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

/** @param {readonly string[]} names @returns {Record<string, string>} */
const withValues = (names) => Object.fromEntries(names.map((n) => [n, "x"]));

test("a session env loses the 11 session names and keeps PATH and XENOMOON_DENYLIST_TERMS", () => {
  assert.equal(SESSION_VARS.length, 11); // #299: XENOMOON_PROJECT_DIR
  /** @type {Record<string, string>} */
  const env = { ...withValues(SESSION_VARS), PATH: "/bin", XENOMOON_DENYLIST_TERMS: "t" };
  const out = checkEnv(env);
  for (const name of SESSION_VARS.filter((n) => n !== "XENOMOON_DOMAIN")) {
    assert.equal(out[name], undefined, `${name} is dropped`);
  }
  assert.equal(out.XENOMOON_DOMAIN, "webapp", "the session's domain is replaced by the default");
  assert.equal(out.PATH, "/bin");
  assert.equal(out.XENOMOON_DENYLIST_TERMS, "t");
  assert.equal(env.XENOMOON_PLUGIN, "x", "the input is not changed");
});

test("without the session marker nothing is removed and DOMAIN still defaults to webapp", () => {
  /** @type {Record<string, string>} */
  const env = { ...withValues(SESSION_VARS.slice(1)), PATH: "/bin" };
  delete env.XENOMOON_DOMAIN;
  const out = checkEnv(env);
  assert.deepEqual(out, { ...env, XENOMOON_DOMAIN: "webapp" });
  assert.equal(checkEnv({ XENOMOON_DOMAIN: "expoapp" }).XENOMOON_DOMAIN, "expoapp");
});

test("the full-gate marker stays in a session's check env, so a gate inside a gate runs directly", () => {
  const out = checkEnv({ XENOMOON_PROJECT_SESSION: "1", XENOMOON_FULL_GATE: "1" });
  assert.equal(out.XENOMOON_FULL_GATE, "1");
});

/** @param {string} dir @returns {string[]} */
function sourceFiles(dir) {
  return readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((e) => e.isFile() && /\.(js|jsx|mjs)$/.test(e.name))
    .map((e) => path.join(e.parentPath, e.name))
    .filter(
      (f) =>
        !f.includes(`${path.sep}node_modules${path.sep}`) &&
        !f.includes(`${path.sep}dist${path.sep}`),
    );
}

test("every XENOMOON_ name in the source under ui/ is on SESSION_VARS or NOT_SESSION", () => {
  const placed = new Set([...SESSION_VARS, ...NOT_SESSION]);
  const missing = new Set();
  for (const file of sourceFiles(path.join(ROOT, "ui"))) {
    for (const [name] of readFileSync(file, "utf8").matchAll(/\bXENOMOON_[A-Z0-9_]*[A-Z0-9]\b/g)) {
      if (!placed.has(name)) missing.add(`${name} (${path.relative(ROOT, file)})`);
    }
  }
  assert.deepEqual(
    [...missing],
    [],
    "place each name in ui/server/cli/check-env.js: on SESSION_VARS if a hub session sets it, else on NOT_SESSION",
  );
});

test("validate, test and test:onboarding run through the runner with their :run bodies", () => {
  const raw = /** @type {unknown} */ (
    JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8"))
  );
  const { scripts } = /** @type {{ scripts: Record<string, string> }} */ (raw);
  for (const name of ["validate", "test", "test:onboarding"]) {
    assert.equal(scripts[name], `node ui/server/cli/run-checks.js ${name}:run`);
    assert.ok(scripts[`${name}:run`], `${name}:run exists`);
  }
  assert.doesNotMatch(
    scripts["validate:run"] ?? "",
    /XENOMOON_DOMAIN=|npm test|run test:onboarding(?!:run)/,
  );
});
