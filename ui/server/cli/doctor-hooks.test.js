import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { testTempDir } from "../../lib/test-temp-dir.js";
import {
  hookModules,
  hookRows,
  marketplaceRows,
  moduleRows,
  rootRow,
  shellModules,
  terminalRoute,
} from "./doctor-hooks.js";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

/** @param {(dir: string) => void | Promise<void>} fn */
async function inTemp(fn) {
  await fn(testTempDir("doctor-hooks-"));
}

test("hookModules reads direct imports and local loaders out of hook sources, once each", () => {
  const a = [
    '/** @type {typeof import("../../ui/lib/types.js")} */',
    'const m = await import(path.join(root, "ui", "lib", "consequential.issue.js"));',
    'const load = (...p) => import(path.join(FRAMEWORK_DIR, "ui", ...p));',
    'await load("server", "features", "tasks", "flow-task.js");',
    'const deny = path.join(FRAMEWORK_DIR, "ui", "server", "cli", "issuekit.js");',
  ].join("\n");
  const b = [
    "async function lib(name) {",
    '  const { FRAMEWORK_DIR } = await import("./project-policy.mjs");',
    '  return import(path.join(FRAMEWORK_DIR, "ui", "lib", name));',
    "}",
    'await lib("git-identity.js");',
    'await import(path.join(await root(), "ui", "lib", "consequential.issue.js"));',
  ].join("\n");
  const got = hookModules([
    { file: "a.mjs", src: a },
    { file: "b.mjs", src: b },
  ]).map((m) => `${m.rel.join("/")}<-${m.hook}`);
  assert.deepEqual(got, [
    "ui/lib/consequential.issue.js<-a.mjs",
    "ui/server/features/tasks/flow-task.js<-a.mjs",
    "ui/lib/git-identity.js<-b.mjs",
  ]);
});

test("rootRow is a hard fail naming both roots when the hooks resolve another framework", () => {
  assert.equal(rootRow(REPO, REPO).ok, true);
  const r = rootRow("/old/xenomoon", REPO);
  assert.equal(r.ok, false);
  assert.equal(r.hard, true);
  assert.match(r.label, /\/old\/xenomoon/);
  assert.ok(r.label.includes(REPO));
});

test("moduleRows hard-fails a missing and a failing module, naming module and hook", async () => {
  await inTemp(async (root) => {
    mkdirSync(path.join(root, "ui", "lib"), { recursive: true });
    writeFileSync(path.join(root, "ui", "lib", "boom.js"), "throw new Error('kaput');\n");
    writeFileSync(path.join(root, "ui", "lib", "fine.js"), "export const x = 1;\n");
    const rows = await moduleRows(root, [
      { hook: "consequential-gate.mjs", rel: ["ui", "lib", "consequential.issue.js"] },
      { hook: "shell-read.mjs", rel: ["ui", "lib", "boom.js"] },
      { hook: "shell-read.mjs", rel: ["ui", "lib", "fine.js"] },
    ]);
    assert.equal(rows.length, 2);
    assert.ok(rows.every((r) => !r.ok && r.hard));
    const [miss, fail] = rows;
    assert.ok(miss && fail);
    assert.match(
      miss.label,
      /missing: ui\/lib\/consequential\.issue\.js .*hooks\/consequential-gate\.mjs/,
    );
    assert.match(fail.label, /fails to import: ui\/lib\/boom\.js .*hooks\/shell-read\.mjs.*kaput/);
  });
});

test("hookRows on this repo: the hooks' root is this framework and every hook module loads", async () => {
  await inTemp(async (home) => {
    const rows = await hookRows(REPO, home);
    assert.equal(rows.length, 2, rows.map((r) => r.label).join("\n"));
    assert.ok(rows.every((r) => r.ok));
    assert.match(String(rows[1]?.label), /hook modules load \(\d+ /);
  });
});

test("marketplaceRows warns on a xenomoon marketplace install with its uninstall command", async () => {
  await inTemp((home) => {
    assert.deepEqual(marketplaceRows(home), []);
    const dir = path.join(home, ".claude", "plugins");
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "installed_plugins.json"), "{not json");
    assert.deepEqual(marketplaceRows(home), []);
    const plugins = { "xenomoon@xenomoon-forge": [{}], "impeccable@impeccable": [{}] };
    writeFileSync(
      path.join(dir, "installed_plugins.json"),
      JSON.stringify({ version: 2, plugins }),
    );
    const rows = marketplaceRows(home);
    assert.equal(rows.length, 1);
    const [row] = rows;
    assert.ok(row);
    assert.equal(row.ok, false);
    assert.equal(row.hard, false);
    assert.match(row.label, /`\/plugin uninstall xenomoon@xenomoon-forge`/);
  });
});

test("terminalRoute prints claude with attribution off and the framework and the domain plugin dirs", () => {
  const lines = terminalRoute("/x/plugin", {
    name: "webapp",
    domainPluginDir: "/x/domains/webapp/plugin",
  });
  assert.equal(
    lines[1],
    `    claude --settings '{"attribution":{"commit":""}}' --plugin-dir /x/plugin --plugin-dir /x/domains/webapp/plugin`,
  );
  assert.match(lines[0] ?? "", /the webapp domain plugin/);
  assert.ok(!lines.join("\n").includes("marketplace"));
});

test("terminalRoute quotes a path with spaces", () => {
  const lines = terminalRoute("/my dir/plugin", {
    name: "webapp",
    domainPluginDir: "/my dir/domains/webapp/plugin",
  });
  assert.equal(
    lines[1],
    `    claude --settings '{"attribution":{"commit":""}}' --plugin-dir '/my dir/plugin' --plugin-dir '/my dir/domains/webapp/plugin'`,
  );
});

test("terminalRoute without a domain prints the framework plugin only and says so", () => {
  const lines = terminalRoute("/x/plugin", null);
  assert.equal(
    lines[1],
    `    claude --settings '{"attribution":{"commit":""}}' --plugin-dir /x/plugin`,
  );
  assert.match(lines[0] ?? "", /domain is not set/);
});

test("terminalRoute: a pack with no plugin folder names only the framework plugin and says so", () => {
  const lines = terminalRoute("/x/plugin", { name: "framework", domainPluginDir: null });
  assert.equal(
    lines[1],
    `    claude --settings '{"attribution":{"commit":""}}' --plugin-dir /x/plugin`,
  );
  assert.match(lines[0] ?? "", /the framework domain has no plugin folder/);
});

test("shell hooks are read: a framework file they name is looked for, a missing one is a hard row", async () => {
  await inTemp(async (fw) => {
    const hooksDir = path.join(fw, "plugin", "hooks");
    const src = [
      '# node "$(dirname "$0")/../../ui/lib/commented.js"',
      'node "$(dirname "$0")/../../ui/lib/route.js"',
      'node "$FRAMEWORK_DIR/ui/server/cli/run.js"',
      'node "$(dirname "$0")/../../ui/lib/route.js"',
    ].join("\n");
    const mods = shellModules([{ file: "a.sh", src }], hooksDir);
    assert.deepEqual(mods.map((m) => m.rel.join("/")), ["ui/lib/route.js", "ui/server/cli/run.js"]); // prettier-ignore
    mkdirSync(path.join(fw, "ui", "lib"), { recursive: true });
    mkdirSync(path.join(fw, "ui", "server", "cli"), { recursive: true });
    writeFileSync(path.join(fw, "ui", "server", "cli", "run.js"), "throw new Error('ran');\n");
    const rows = await moduleRows(fw, mods);
    assert.equal(rows.length, 1);
    assert.match(
      rows[0]?.label ?? "",
      /missing: ui\/lib\/route\.js \(named by plugin hooks\/a\.sh\)/,
    );
    writeFileSync(path.join(fw, "ui", "lib", "route.js"), "");
    const ok = await moduleRows(fw, mods);
    assert.ok(ok[0]?.ok, "a file a shell hook runs is looked for, never imported");
  });
});

test("hookModules: a loader that is defined but never called adds no module", () => {
  const src = [
    'const load = (...p) => import(path.join(FRAMEWORK_DIR, "ui", ...p));',
    "async function lib(name) {",
    '  return import(path.join(FRAMEWORK_DIR, "ui", "lib", name));',
    "}",
    '// await lib("commented.js");',
  ].join("\n");
  assert.deepEqual(hookModules([{ file: "x.mjs", src }]), []);
});

test("hookModules on the real hooks lists the loader-loaded families, once each", () => {
  const dir = path.join(REPO, "plugin", "hooks");
  const hooks = readdirSync(dir)
    .filter((f) => f.endsWith(".mjs"))
    .map((file) => ({ file, src: readFileSync(path.join(dir, file), "utf8") }));
  const keys = hookModules(hooks).map((m) => m.rel.join("/"));
  assert.equal(new Set(keys).size, keys.length);
  assert.equal(keys.length, 28); // #333: records-gate.js; #151: issuekit-push.js and repo-sync.js; #76: library-paths.js; #179: package-gate.js; #197: consequential.track.js; #217: flow-task.holds.js; #265: issue-ref.js; #264: consequential.destroy.js; #299: framework-code.js; #334: own-folder-changes.js
  assert.ok(
    keys.some((k) => k.endsWith("flow-task.js")),
    "flow-task",
  );
  assert.ok(
    keys.some((k) => k.endsWith("git-identity.js")),
    "git-identity",
  );
  assert.ok(
    keys.some((k) => /consequential\.read/.test(k)),
    "consequential.read",
  );
});

test("marketplaceRows reads a flat file and survives a null or non-object body", async () => {
  await inTemp((home) => {
    const dir = path.join(home, ".claude", "plugins");
    mkdirSync(dir, { recursive: true });
    const file = path.join(dir, "installed_plugins.json");
    writeFileSync(file, JSON.stringify({ "xenomoon@m": [{}] }));
    assert.equal(marketplaceRows(home).length, 1);
    for (const body of ["null", "42", '"x"', "[]"]) {
      writeFileSync(file, body);
      assert.deepEqual(marketplaceRows(home), [], body);
    }
  });
});

test("hookRows: hooks that resolve another root give a hard root row naming both", async () => {
  await inTemp(async (fw) => {
    const hooks = path.join(fw, "plugin", "hooks");
    mkdirSync(hooks, { recursive: true });
    writeFileSync(path.join(hooks, "project-policy.mjs"), 'export const FRAMEWORK_DIR = "/old/xenomoon";\n'); // prettier-ignore
    const rows = await hookRows(fw, path.join(fw, "nohome"));
    const [root, mods] = rows;
    assert.ok(root && mods);
    assert.equal(root.ok, false);
    assert.equal(root.hard, true);
    assert.ok(root.label.includes("/old/xenomoon") && root.label.includes(fw));
    assert.equal(mods.ok, true);
  });
});

test("hookRows: a project-policy that fails to import is one hard row, marketplace rows still follow", async () => {
  await inTemp(async (fw) => {
    const hooks = path.join(fw, "plugin", "hooks");
    mkdirSync(hooks, { recursive: true });
    writeFileSync(path.join(hooks, "project-policy.mjs"), "throw new Error('nope');\n");
    const home = path.join(fw, "home");
    mkdirSync(path.join(home, ".claude", "plugins"), { recursive: true });
    writeFileSync(path.join(home, ".claude", "plugins", "installed_plugins.json"), JSON.stringify({ plugins: { "xenomoon@m": [{}] } })); // prettier-ignore
    const rows = await hookRows(fw, home);
    assert.equal(rows.length, 2);
    assert.ok(!rows[0]?.ok && rows[0]?.hard);
    assert.match(rows[0]?.label ?? "", /cannot resolve the framework root.*nope/);
    assert.equal(rows[1]?.hard, false);
  });
});

test("hookRows: a non-absolute hook root is one hard row, never an OK module row", async () => {
  await inTemp(async (fw) => {
    const hooks = path.join(fw, "plugin", "hooks");
    mkdirSync(hooks, { recursive: true });
    writeFileSync(path.join(hooks, "project-policy.mjs"), 'export const FRAMEWORK_DIR = ".";\n');
    const rows = await hookRows(fw, path.join(fw, "nohome"));
    assert.equal(rows.length, 1);
    assert.ok(!rows[0]?.ok && rows[0]?.hard);
    assert.match(rows[0]?.label ?? "", /"\.", which is not an absolute path/);
  });
});

test("moduleRows imports the hooks' own plain-path specifier: a relative root fails as it does in the hooks", async () => {
  const before = process.cwd();
  process.chdir(REPO);
  try {
    const rows = await moduleRows(".", [
      { hook: "h.mjs", rel: ["ui", "lib", "project-settings.js"] },
    ]);
    assert.equal(rows.length, 1);
    assert.ok(!rows[0]?.ok && rows[0]?.hard);
    assert.match(rows[0]?.label ?? "", /fails to import: ui\/lib\/project-settings\.js/);
  } finally {
    process.chdir(before);
  }
});
