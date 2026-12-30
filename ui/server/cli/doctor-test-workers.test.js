// The test-workers row of doctor (#336, #343): per test command, the variable in front, then its
// option, then its file; warns on no cap, silent on a cap, "could not check" with the reason,
// never blocks. Temp projects only; the file list is given, except in the git cases.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { testTempDir } from "../../lib/test-temp-dir.js";
import { testWorkersRows, testWorkerFindings } from "./doctor-test-workers.js";
import { jestConfigLimit, vitestConfigLimit } from "./doctor-test-workers.config.js";

const CAP = `import { availableParallelism } from "node:os";
export default defineConfig({
  test: {
    // Test runs share one machine: 4 workers from 8 cores up.
    ...(availableParallelism() >= 8 ? { maxWorkers: 4 } : {}),
  },
});
`;
const NO_CAP = `export default defineConfig({ test: { environment: "node" } });\n`;

/** Write `files` (relative path -> text) under `dir`; the list a fake git gives back.
 * @param {string} dir @param {Record<string, string>} files @returns {string[]} */
function project(dir, files) {
  for (const [f, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    writeFileSync(path.join(dir, f), text);
  }
  return Object.keys(files);
}

/** The findings of a one-repo project made of `files`. @param {string} name
 * @param {Record<string, string>} files */
function findings(name, files) {
  const dir = testTempDir(name);
  const list = project(dir, files);
  return testWorkerFindings(dir, { listFiles: () => list });
}

/** A Vitest config whose test block holds `body`. @param {string} body */
const vitest = (body) => `export default defineConfig({ test: { ${body} } });`;

test("a project with no cap: its config and its node --test script are named", () => {
  const found = findings("tw-nocap-", {
    "package.json": JSON.stringify({ scripts: { test: "vitest run", unit: "node --test a.test.js" } }), // prettier-ignore
    "vitest.config.js": NO_CAP,
  });
  assert.deepEqual(found, { uncapped: ["vitest.config.js", 'package.json script "unit"'], unknown: [] }); // prettier-ignore
  const rows = testWorkersRows(found);
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.ok, false);
  assert.equal(rows[0]?.hard, false, "a warning, never a block");
  assert.match(rows[0]?.label ?? "", /no cap of 4 from 8 cores up in vitest\.config\.js/);
});

test("a capped project: nothing found, no row", () => {
  const found = findings("tw-capped-", {
    "package.json": JSON.stringify({ scripts: { test: "vitest run", unit: "node --test $(node scripts/test-concurrency.js) a.test.js" } }), // prettier-ignore
    "vitest.config.js": CAP,
  });
  assert.deepEqual(found, { uncapped: [], unknown: [] });
  assert.deepEqual(testWorkersRows(found), []);
});

test("a file: only whole numbers up to 4 cap; comments, 50% and 25 do not; one worker does", () => {
  const n = (/** @type {string} */ body) => vitestConfigLimit(vitest(body), 4);
  assert.equal(Number.isNaN(/** @type {{ n: number }} */ (n(`maxWorkers: "50%"`)).n), true);
  assert.deepEqual(n(`/* maxWorkers: 4 */`), { kind: "none", pool: "forks" });
  assert.equal(/** @type {{ n: number }} */ (n(`maxWorkers: 2`)).n, 2);
  assert.equal(/** @type {{ n: number }} */ (n(`maxWorkers: 25`)).n, 25);
  assert.equal(/** @type {{ n: number }} */ (n(`fileParallelism: false`)).n, 1);
  assert.equal(/** @type {{ n: number }} */ (vitestConfigLimit(CAP, 4)).n, 4, "the skill's core-count form"); // prettier-ignore
});

test("a file: a quoted key counts, the last value wins, a key outside `test` does not", () => {
  assert.equal(/** @type {{ n: number }} */ (vitestConfigLimit(`export default { test: { "maxWorkers": 2 } };`, 4)).n, 2); // prettier-ignore
  assert.equal(/** @type {{ n: number }} */ (jestConfigLimit(`{ "maxWorkers": 3 }`)).n, 3);
  assert.equal(/** @type {{ n: number }} */ (vitestConfigLimit(vitest(`maxWorkers: 2, maxWorkers: 8`), 4)).n, 8); // prettier-ignore
  assert.equal(vitestConfigLimit(`export default { maxWorkers: 2, test: { environment: "node" } };`, 4).kind, "none"); // prettier-ignore
});

test("a file: only the runner's own level counts; a place that cannot be followed is could-not-check", () => {
  const n = (/** @type {import("./doctor-test-workers.config.js").Limit} */ l) => (l.kind === "value" ? l.n : l.kind); // prettier-ignore
  assert.equal(n(vitestConfigLimit(vitest(`globals: { maxWorkers: 2 }, maxWorkers: 8`), 4)), 8);
  assert.equal(n(vitestConfigLimit(vitest(`env: { maxWorkers: 2 }`), 4)), "none");
  assert.equal(n(jestConfigLimit(`module.exports = { maxWorkers: 8, globals: { maxWorkers: 2 } };`)), 8); // prettier-ignore
  assert.equal(n(jestConfigLimit(`const helper = { maxWorkers: 2 };\nmodule.exports = { testEnvironment: "node" };`)), "none"); // prettier-ignore
  const named = jestConfigLimit(`const config = { maxWorkers: 2 };\nmodule.exports = config;`);
  assert.equal(n(named), "unknown");
  assert.match(String(/** @type {{ why?: string }} */ (named).why), /exported config is config, which cannot be followed/); // prettier-ignore
  assert.equal(n(jestConfigLimit(`export default defineConfig({ maxWorkers: 3 });`)), 3);
  assert.equal(n(vitestConfigLimit(vitest(`other: { poolOptions: { forks: { maxForks: 2 } } }, poolOptions: { forks: { maxForks: 8 } }`), 3)), 8); // prettier-ignore
  const lost = vitestConfigLimit(vitest(`...pick({ maxWorkers: 2 })`), 4);
  assert.equal(lost.kind, "unknown");
  assert.match(String(/** @type {{ why?: string }} */ (lost).why), /cannot be followed/);
});

test("a script that forwards arguments: a worker option among them is judged, else could-not-check", () => {
  const scripts = {
    test: "vitest run --maxWorkers=2",
    unit: "jest --maxWorkers=2",
    a: "npm test -- --maxWorkers=8",
    b: "pnpm run unit -- --maxWorkers=2",
    c: "npm run unit -- a.test.js",
    d: "yarn run unit -- -i",
    build: "vite build",
    bundle: "npm run build -- --x",
    missing: "npm run nowhere -- --x",
  };
  const found = findings("tw-fwd-", { "package.json": JSON.stringify({ scripts }) });
  assert.deepEqual(found.uncapped, ['package.json script "a"']);
  assert.deepEqual(found.unknown, ['package.json script "c" (it forwards arguments to unit)']);
});

test("a file: a conditional, computed or borrowed limit and several projects are could-not-check", () => {
  const why = (/** @type {string} */ src) => {
    const l = vitestConfigLimit(src, 4);
    return l.kind === "unknown" ? l.why : `not unknown: ${l.kind}`;
  };
  assert.match(why(vitest(`...(process.env.CI ? { maxWorkers: 2 } : {})`)), /only under a condition/); // prettier-ignore
  assert.match(why(vitest(`maxWorkers: workers`)), /computed/);
  assert.match(why(vitest(`projects: ["a", "b"]`)), /several projects inside/);
  assert.match(why(`export default mergeConfig(base, defineConfig({ test: {} }));`), /another file/); // prettier-ignore
});

test("projects inside: a top limit holds for plain entries, none anywhere warns, an entry that decides is could-not-check", () => {
  const n = (/** @type {import("./doctor-test-workers.config.js").Limit} */ l) => (l.kind === "value" ? l.n : l.kind); // prettier-ignore
  assert.equal(n(jestConfigLimit(`module.exports = { maxWorkers: 4, projects: [{ displayName: "a", maxWorkers: 9 }, "pkg/b"] };`)), 4); // prettier-ignore
  assert.equal(
    n(jestConfigLimit(`module.exports = { projects: [{ displayName: "a" }] };`)),
    "none",
  );
  const inline = `projects: [{ test: { name: "a" } }, defineProject({ test: { name: "b" } })]`;
  assert.equal(n(vitestConfigLimit(vitest(`maxWorkers: 4, ${inline}`), 4)), 4);
  assert.equal(n(vitestConfigLimit(vitest(inline), 4)), "none");
  const own = vitestConfigLimit(
    vitest(`maxWorkers: 4, projects: [{ test: { maxWorkers: 9 } }]`),
    4,
  );
  assert.match(String(/** @type {{ why?: string }} */ (own).why), /several projects inside: an entry sets its own limit/); // prettier-ignore
  const found = findings("tw-projects-", {
    "package.json": JSON.stringify({ scripts: { test: "vitest run" } }),
    "vitest.config.js": vitest(inline),
  });
  assert.deepEqual(found, { uncapped: ["vitest.config.js"], unknown: [] });
});

test("projects inside, no top limit: one entry with none warns; every entry with its own is judged by the worst", () => {
  const n = (/** @type {import("./doctor-test-workers.config.js").Limit} */ l) => (l.kind === "value" ? l.n : l.kind); // prettier-ignore
  const a = `{ test: { name: "a" } }`;
  const one = `{ test: { name: "b", maxWorkers: 1 } }`;
  assert.equal(n(vitestConfigLimit(vitest(`projects: [${a}, ${one}]`), 4)), "none");
  assert.equal(n(vitestConfigLimit(vitest(`projects: [${one}, ${a}]`), 4)), "none");
  const two = `defineProject({ test: { name: "c", fileParallelism: false } })`;
  assert.equal(n(vitestConfigLimit(vitest(`projects: [${one}, ${two}]`), 4)), 1);
  const nine = `{ test: { maxWorkers: 9 } }`;
  assert.equal(n(vitestConfigLimit(vitest(`projects: [${one}, ${nine}]`), 4)), 9);
  assert.equal(n(vitestConfigLimit(vitest(`projects: [${nine}, ${one}]`), 4)), 9);
  const bad = `{ test: { maxWorkers: "50%" } }`;
  assert.equal(n(vitestConfigLimit(vitest(`projects: [${bad}, ${one}]`), 4)), NaN);
  const found = findings("tw-mixed-", {
    "package.json": JSON.stringify({ scripts: { test: "vitest run" } }),
    "vitest.config.js": vitest(`projects: [${a}, ${one}]`),
  });
  assert.deepEqual(found, { uncapped: ["vitest.config.js"], unknown: [] });
});

test("projects inside: extends true in any spacing inherits the root, it is no other config", () => {
  for (const e of ["extends : true", "extends:  true", "extends:true"]) {
    const l = vitestConfigLimit(vitest(`maxWorkers: 4, projects: [{ ${e}, test: { name: "a" } }]`), 4); // prettier-ignore
    assert.equal(/** @type {{ n?: number }} */ (l).n, 4, e);
  }
  const path = vitestConfigLimit(vitest(`maxWorkers: 4, projects: [{ extends: "./b.js", test: {} }]`), 4); // prettier-ignore
  assert.match(String(/** @type {{ why?: string }} */ (path).why), /extends another config/);
});

test("projects inside: extends false inherits nothing, so the top limit does not hold for that entry", () => {
  const n = (/** @type {import("./doctor-test-workers.config.js").Limit} */ l) => (l.kind === "value" ? l.n : l.kind); // prettier-ignore
  for (const e of ["extends : false", "extends:false"])
    assert.equal(n(vitestConfigLimit(vitest(`maxWorkers: 4, projects: [{ ${e}, test: { name: "a" } }]`), 4)), "none", e); // prettier-ignore
  const own = `{ extends: false, test: { maxWorkers: 2 } }`;
  assert.equal(n(vitestConfigLimit(vitest(`maxWorkers: 4, projects: [${own}, { test: {} }]`), 4)), 4); // prettier-ignore
  assert.equal(n(vitestConfigLimit(vitest(`maxWorkers: 1, projects: [${own}]`), 4)), 2);
  assert.equal(n(vitestConfigLimit(vitest(`projects: [${own}]`), 4)), 2);
});

test("projects inside: only the entry's own extends key counts, not one in data nested in it", () => {
  const n = (/** @type {import("./doctor-test-workers.config.js").Limit} */ l) => (l.kind === "value" ? l.n : l.kind); // prettier-ignore
  for (const nested of [
    `{ extends: true, test: { provide: { extends: false } } }`,
    `{ test: { provide: { extends: false } }, extends: true }`,
  ])
    assert.equal(n(vitestConfigLimit(vitest(`maxWorkers: 4, projects: [${nested}]`), 4)), 4, nested); // prettier-ignore
  const path = `{ test: { name: "a", provide: { extends: "./b.js" } } }`;
  assert.equal(n(vitestConfigLimit(vitest(`maxWorkers: 4, projects: [${path}]`), 4)), 4);
});

test("a jest or vitest bin file started by node is read as that runner, with its --config", () => {
  const scripts = {
    a: "node --env-file=.env.test ./node_modules/jest/bin/jest.js --config cfg/j.cjs",
    b: "node ./node_modules/vitest/vitest.mjs run --config cfg/v.js",
  };
  const found = findings("tw-bin-", {
    "package.json": JSON.stringify({ scripts }),
    "cfg/j.cjs": `module.exports = { maxWorkers: "50%" };`,
    "cfg/v.js": vitest("maxWorkers: 9"),
  });
  assert.deepEqual(found, { uncapped: ["cfg/j.cjs", "cfg/v.js"], unknown: [] });
});

test("a command that changes folder: a literal folder of the repo is read there, any other is could-not-check", () => {
  const scripts = {
    t: "cd api && npx vitest run",
    w: "cd web && vitest run",
    u: "cd $DIR && vitest run",
    v: "cd ../.. && vitest run",
  };
  const found = findings("tw-cd-", {
    "package.json": JSON.stringify({ scripts }),
    "api/package.json": "{}",
    "api/vitest.config.js": CAP,
    "web/vitest.config.js": NO_CAP,
  });
  assert.deepEqual(found.uncapped, ["web/vitest.config.js"]);
  assert.deepEqual(found.unknown, [
    'package.json script "u" (the command changes folder first (to $DIR))',
    'package.json script "v" (the command changes folder first (to ../.., outside the repo))',
  ]);
});

test("a test script that names another test script is read through it; a program file alone is could-not-check", () => {
  const scripts = {
    test: "node ui/server/cli/run-checks.js test:run",
    "test:run": "env -u X node --import ./loader.js --test $(node scripts/test-concurrency.js) $(find ui -name '*.test.js') && node ui/a.check.js", // prettier-ignore
    "test:onboarding": "node ui/server/cli/run-checks.js test:onboarding:run",
    "test:onboarding:run": "node ui/onboarding.check.js",
  };
  const found = findings("tw-names-", { "package.json": JSON.stringify({ scripts }) });
  assert.deepEqual(found, {
    uncapped: [],
    unknown: [
      'package.json script "test:onboarding" (it starts test:onboarding:run: a program file starts the tests)', // prettier-ignore
      'package.json script "test:onboarding:run" (a program file starts the tests)',
    ],
  });
});

test("test scripts that name each other in a circle, with no runner, are could-not-check", () => {
  const scripts = { test: "node runner.js test:other", "test:other": "node runner.js test" };
  const found = findings("tw-circle-", { "package.json": JSON.stringify({ scripts }) });
  assert.deepEqual(found.unknown, [
    'package.json script "test" (the test scripts call each other in a circle (test → test:other → test))', // prettier-ignore
    'package.json script "test:other" (the test scripts call each other in a circle (test:other → test → test:other))', // prettier-ignore
  ]);
});

test("projects inside: a spread or a computed value in an entry, also nested, is could-not-check under a top limit", () => {
  const why = (/** @type {string} */ entry) =>
    String(/** @type {{ why?: string }} */ (vitestConfigLimit(vitest(`maxWorkers: 4, projects: [${entry}]`), 4)).why); // prettier-ignore
  assert.match(why(`{ test: { ...limits } }`), /an entry has a spread inside/);
  assert.match(why(`{ test: { pool: { deep: { ...more } } } }`), /an entry has a spread inside/);
  assert.match(why(`{ test: limits }`), /an entry has a value computed in code/);
  assert.match(why(`defineProject({ test: { pool: pick() } })`), /computed in code/);
  assert.match(why(`configure({ test: { maxWorkers: 4 } })`), /an entry comes from code/);
  assert.match(why(`mergeConfig({ test: { maxWorkers: 4 } })`), /an entry comes from code/);
  const wrapped = vitestConfigLimit(vitest(`projects: [configure({ test: { maxWorkers: 4 } })]`), 4); // prettier-ignore
  assert.match(String(/** @type {{ why?: string }} */ (wrapped).why), /an entry comes from code/);
  const kept = vitestConfigLimit(vitest(`maxWorkers: 4, projects: [defineConfig({ test: {} })]`), 4); // prettier-ignore
  assert.equal(/** @type {{ n?: number }} */ (kept).n, 4);
});

test("projects inside: code where no limit can come from (exclude, include, name, plugins) keeps the top limit", () => {
  const entry = `{ plugins: [react()], test: { name: pick(), exclude: [...configDefaults.exclude, 'x'], include: [\`\${root}/**\`], environment: env } }`; // prettier-ignore
  const l = vitestConfigLimit(vitest(`maxWorkers: 4, projects: [${entry}]`), 4);
  assert.equal(/** @type {{ n: number }} */ (l).n, 4);
  const why = (/** @type {string} */ e) =>
    String(/** @type {{ why?: string }} */ (vitestConfigLimit(vitest(`maxWorkers: 4, projects: [${e}]`), 4)).why); // prettier-ignore
  assert.match(why(`{ ...shared }`), /spread inside/);
  assert.match(why(`{ test }`), /computed in code/);
});

test("projects inside: no top limit and plain entries with none warns, also with code in exclude", () => {
  const entry = `{ test: { name: "unit", exclude: [...configDefaults.exclude, "e2e/**"] } }`;
  assert.equal(vitestConfigLimit(vitest(`projects: [${entry}]`), 4).kind, "none");
  const found = findings("tw-nolimit-", {
    "package.json": JSON.stringify({ scripts: { test: "vitest run" } }),
    "vitest.config.js": `export default defineConfig({ test: { exclude: [...configDefaults.exclude], projects: [${entry}] } });`, // prettier-ignore
  });
  assert.deepEqual(found, { uncapped: ["vitest.config.js"], unknown: [] });
  const provide = `{ test: { name: "b", provide: { ...metadata } } }`;
  assert.equal(vitestConfigLimit(vitest(`projects: [${provide}]`), 4).kind, "none");
});

test("a package-manager call sent to another package or folder is not this package's script: no circle, no line", () => {
  const scripts = {
    test: "pnpm --filter alpha-app test",
    "test:a": "pnpm -F alpha-app run test",
    "test:b": "npm test -w packages/x",
    "test:c": "npm run test --workspace=packages/x",
    "test:d": "yarn workspace alpha-app test",
    "test:e": "pnpm -r test",
    "test:f": "pnpm -C packages/x test",
    "test:g": "npm --prefix packages/x test",
  };
  const found = findings("tw-away-", { "package.json": JSON.stringify({ scripts }) });
  assert.deepEqual(found, { uncapped: [], unknown: [] });
});

test("a script reached by the walk is followed through its package-manager call to any script of the package", () => {
  const scripts = {
    test: "npm run test:unit",
    "test:unit": "npm run unit",
    unit: "vitest run --maxWorkers=4",
    "test:b": "npm run test:build",
    "test:build": "npm run build",
    build: "vite build",
  };
  const found = findings("tw-reached-", { "package.json": JSON.stringify({ scripts }) });
  assert.deepEqual(found, {
    uncapped: [],
    unknown: [
      'package.json script "test:b" (it starts test:build: it starts build, which runs no test tool)', // prettier-ignore
    ],
  });
});

test("a call to a script that is no test script is not followed; the script's own program file is named", () => {
  const scripts = { "test:smoke": "npm run build && node smoke.test.js", build: "node build.js" };
  const found = findings("tw-build-", { "package.json": JSON.stringify({ scripts }) });
  assert.deepEqual(found.unknown, ['package.json script "test:smoke" (a program file starts the tests)']); // prettier-ignore
});

test("test scripts that call each other through the package manager are followed like a bare name", () => {
  const scripts = {
    test: "npm run test:other",
    "test:other": "npm run test",
    "test:a": "yarn unit",
    unit: "vitest run --maxWorkers=2",
    "test:b": "pnpm run build",
    build: "vite build",
  };
  const found = findings("tw-pmcircle-", { "package.json": JSON.stringify({ scripts }) });
  assert.deepEqual(found.unknown, [
    'package.json script "test" (the test scripts call each other in a circle (test → test:other → test))', // prettier-ignore
    'package.json script "test:other" (the test scripts call each other in a circle (test:other → test → test:other))', // prettier-ignore
  ]);
  assert.deepEqual(found.uncapped, []);
});

test("projects inside: only a plain literal entry is read; a parenthesised value, a shorthand or a template with ${ is could-not-check", () => {
  const why = (/** @type {string} */ entry) =>
    String(/** @type {{ why?: string }} */ (vitestConfigLimit(vitest(`maxWorkers: 4, projects: [${entry}]`), 4)).why); // prettier-ignore
  assert.match(why(`{ test: (limits) }`), /an entry has a value computed in code/);
  assert.match(why(`{ test: { limits } }`), /an entry has a value computed in code/);
  assert.match(why("{ test: { pool: `a-${x}` } }"), /an entry has a value computed in code/);
  const plain =
    "{ test: { name: `a`, include: [\"src/**\", 'x'], retry: -1, ui: false, x: null } }";
  assert.equal(/** @type {{ n: number }} */ (vitestConfigLimit(vitest(`maxWorkers: 4, projects: [${plain}]`), 4)).n, 4); // prettier-ignore
});

test("a command that changes folder through a link out of the repo, or into node_modules, is could-not-check", () => {
  const dir = testTempDir("tw-cdreal-");
  const outside = testTempDir("tw-cdout-");
  writeFileSync(path.join(outside, "vitest.config.js"), NO_CAP);
  symlinkSync(outside, path.join(dir, "out"));
  const scripts = { a: "cd out && vitest run", b: "cd node_modules/x && vitest run", c: "cd f.txt && vitest run" }; // prettier-ignore
  const list = project(dir, { "package.json": JSON.stringify({ scripts }), "node_modules/x/vitest.config.js": NO_CAP, "f.txt": "" }); // prettier-ignore
  const found = testWorkerFindings(dir, { listFiles: () => list });
  assert.deepEqual(found.unknown, [
    'package.json script "a" (the command changes folder first (to out, outside the repo))',
    'package.json script "b" (the command changes folder first (to node_modules/x, inside node_modules))', // prettier-ignore
    'package.json script "c" (the command changes folder first (to f.txt, which is no folder))',
  ]);
  assert.deepEqual(found.uncapped, []);
});

test("a test script that starts a shell file and names no runner is could-not-check", () => {
  const scripts = {
    test: "sh ./scripts/test.sh",
    "test:e2e": "./run-tests.sh --ci",
    lint: "./lint.sh",
  };
  const found = findings("tw-shell-", { "package.json": JSON.stringify({ scripts }) });
  assert.deepEqual(found.unknown, [
    'package.json script "test" (a shell file starts the tests)',
    'package.json script "test:e2e" (a shell file starts the tests)',
  ]);
});

test("Vitest by version: up to 3 the pool option wins over maxWorkers; from 4 it is ignored", () => {
  const src = vitest(`maxWorkers: 2, poolOptions: { forks: { maxForks: 8 } }`);
  assert.equal(/** @type {{ n: number }} */ (vitestConfigLimit(src, 3)).n, 8);
  assert.equal(/** @type {{ n: number }} */ (vitestConfigLimit(src, 4)).n, 2);
  assert.equal(vitestConfigLimit(src, null).kind, "unknown", "the version could not be read");
  const threads = vitest(`pool: "threads", poolOptions: { threads: { maxThreads: 2 }, forks: { maxForks: 9 } }`); // prettier-ignore
  assert.equal(/** @type {{ n: number }} */ (vitestConfigLimit(threads, 3)).n, 2);
});

test("a command: the variable in front wins over the option, the option over the file", () => {
  const pkg = (/** @type {Record<string, string>} */ scripts, vitestVersion = "4.1.12") =>
    JSON.stringify({ devDependencies: { vitest: vitestVersion }, scripts });
  const cfg = { "cfg/v.js": vitest("maxWorkers: 2") };
  const uncappedCfg = { "cfg/v.js": vitest("maxWorkers: 9") };
  assert.deepEqual(findings("tw-env-", { "package.json": pkg({ t: "VITEST_MAX_WORKERS=8 vitest run -c cfg/v.js" }), ...cfg }).uncapped, ['package.json script "t"']); // prettier-ignore
  assert.deepEqual(findings("tw-env3-", { "package.json": pkg({ t: "VITEST_MAX_FORKS=2 vitest run -c cfg/v.js" }, "^3.2.7"), ...uncappedCfg }).uncapped, []); // prettier-ignore
  assert.deepEqual(findings("tw-opt-", { "package.json": pkg({ t: "vitest run --maxWorkers=2 --config cfg/v.js" }), ...uncappedCfg }).uncapped, []); // prettier-ignore
  assert.deepEqual(findings("tw-file-", { "package.json": pkg({ t: "vitest run --config cfg/v.js" }), ...uncappedCfg }).uncapped, ["cfg/v.js"]); // prettier-ignore
});

test("a command: jest options, a missing file, a folder change and a program file", () => {
  const scripts = {
    a: "jest -i",
    b: "jest --maxWorkers=25%",
    c: "vitest run -i --config nowhere.js",
    d: "cd sub && vitest run",
    test: "node scripts/run-tests.js",
  };
  const found = findings("tw-cmd-", { "package.json": JSON.stringify({ scripts }) });
  assert.deepEqual(found.uncapped, ['package.json script "b"']);
  assert.deepEqual(found.unknown, [
    "nowhere.js (the config file nowhere.js is missing)",
    'package.json script "d" (the command changes folder first (to sub, which is missing))',
    'package.json script "test" (a program file starts the tests)',
  ]);
  const rows = testWorkersRows(found);
  assert.equal(rows[1]?.unknown, true);
  assert.match(rows[1]?.label ?? "", /^could not check test workers: nowhere\.js/);
});

test("jest: a jest key with no cap is named; a jest.config.json with a cap is not", () => {
  const found = findings("tw-jest-", {
    "package.json": JSON.stringify({ jest: { testEnvironment: "node" }, scripts: { test: "jest" } }), // prettier-ignore
    "pkg/b/package.json": JSON.stringify({ scripts: { test: "jest --runInBand", t2: "jest" } }),
    "pkg/b/jest.config.json": JSON.stringify({ maxWorkers: 2 }),
  });
  assert.deepEqual(found, { uncapped: ["package.json (jest)"], unknown: [] });
});

test("a workspace: every repo is read and named; a broken list or a repo with no file list is could-not-check", () => {
  const dir = testTempDir("tw-ws-");
  const list = path.join(dir, ".xenomoon", "workspace.json");
  project(dir, { ".xenomoon/workspace.json": JSON.stringify({ version: 1, repos: [ { name: "x", path: "x" }, { name: "y", path: "y" } ] }) }); // prettier-ignore
  /** @type {Record<string, string[] | null>} */
  const lists = {
    [path.join(dir, "x")]: project(path.join(dir, "x"), { "package.json": "{}", "vite.config.js": "export default { plugins: [] };", "vitest.config.ts": CAP }), // prettier-ignore
    [path.join(dir, "y")]: project(path.join(dir, "y"), { "package.json": "{}", "vite.config.js": NO_CAP }), // prettier-ignore
  };
  const listFiles = (/** @type {string} */ d) => lists[d] ?? null;
  assert.deepEqual(testWorkerFindings(dir, { listFiles }), { uncapped: ["y/vite.config.js"], unknown: [] }); // prettier-ignore
  lists[path.join(dir, "y")] = null;
  assert.match(testWorkerFindings(dir, { listFiles }).unknown[0] ?? "", /^y \(its file list could not be read/); // prettier-ignore
  writeFileSync(list, "{ not json");
  assert.match(testWorkerFindings(dir, { listFiles }).unknown[0] ?? "", /^the repo list \.xenomoon\/workspace\.json/); // prettier-ignore
});

test("git: a folder that is no repo is could-not-check; a repo is read from its tracked files", () => {
  assert.equal(testWorkerFindings(testTempDir("tw-nogit-")).unknown.length, 1);
  const dir = testTempDir("tw-git-");
  project(dir, { "package.json": "{}", "vitest.config.js": NO_CAP, "jest.config.js": NO_CAP });
  const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
  for (const args of [
    ["init", "-q"],
    ["add", "package.json", "vitest.config.js"],
  ])
    assert.equal(spawnSync("git", args, { cwd: dir, env }).status, 0);
  assert.deepEqual(testWorkerFindings(dir), { uncapped: ["vitest.config.js"], unknown: [] }, "untracked jest.config.js unseen"); // prettier-ignore
});
