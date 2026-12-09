import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { hookModules, hookRows, marketplaceRows, moduleRows, rootRow } from "./doctor-hooks.js";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

/** @param {(dir: string) => void | Promise<void>} fn */
async function inTemp(fn) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "doctor-hooks-"));
  try {
    await fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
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
