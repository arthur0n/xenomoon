// The term list the contamination gate accuses files with. It has to be complete enough to
// catch a real leak and narrow enough that the framework's own vocabulary survives.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseJSON } from "../../lib/json.js";
import {
  knownProjectTerms,
  namesFor,
  isUsableTerm,
  installProjectDirs,
  installTerms,
} from "./known-projects.js";
import {
  FRAMEWORK_MARKERS,
  GENERIC_TERMS,
  denylistFor,
} from "../features/promotions/contamination.js";

const SEVEN = ["api", "app", "main", "project", "site", "src", "web"];

/** Run `fn` with a fresh temp workspace, removed afterwards.
 * @param {(ws: string) => void} fn */
function inWorkspace(fn) {
  const ws = mkdtempSync(path.join(os.tmpdir(), "known-projects-"));
  try {
    fn(ws);
  } finally {
    rmSync(ws, { recursive: true, force: true });
  }
}

/** Both entry points on one folder: the denylist and the registry reader.
 * @param {string} dir @returns {{ deny: string[], known: string[] }} */
function bothFor(dir) {
  return { deny: [...denylistFor(dir)].sort(), known: knownProjectTerms({ boundProjectDir: dir }) };
}

/** A readFile that serves `<install>/.xenomoon.json` from a map; anything else is ENOENT.
 * @param {Record<string, unknown>} files install dir → parsed descriptor */
function fakeInstalls(files) {
  return (/** @type {string} */ f) => {
    const cfg = files[path.dirname(f)];
    if (cfg === undefined) throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
    return JSON.stringify(cfg);
  };
}

test("a project's folder name is a term", () => {
  assert.deepEqual(namesFor("/ws/alpha"), ["alpha"]);
  assert.deepEqual(namesFor("/ws/Alpha"), ["alpha"], "matching is case-insensitive");
});

test("every registered install contributes, not just a bound one", () => {
  // The gap this closes: the trunk binds nothing, so the old list was empty and the gate
  // passed by having nothing to look for.
  const terms = knownProjectTerms({
    installs: { "/ws/alpha-xm": "/ws/alpha", "/ws/beta-xm": "/ws/beta" },
  });
  assert.deepEqual(terms, ["alpha", "beta"]);
});

test("a bound project counts even when the registry is empty", () => {
  assert.deepEqual(knownProjectTerms({ boundProjectDir: "/ws/gamma" }), ["gamma"]);
});

test("nothing known yields no terms — and the caller must say so, not pass silently", () => {
  assert.deepEqual(knownProjectTerms({}), []);
  assert.deepEqual(knownProjectTerms(), []);
});

test("generic words are never terms", () => {
  // A project named `api` would otherwise make the gate reject the framework's own vocabulary.
  for (const generic of ["app", "web", "api", "site", "src", "main", "project"])
    assert.equal(isUsableTerm(generic), false, generic);
  assert.equal(isUsableTerm("ab"), false, "too short to be evidence");
  assert.equal(isUsableTerm("abc"), true, "3 characters is enough");
  assert.equal(isUsableTerm("alpha"), true);
});

test("generic project names are dropped from the list, not the whole list", () => {
  const terms = knownProjectTerms({
    installs: { "/ws/api-xm": "/ws/api", "/ws/alpha-xm": "/ws/alpha" },
  });
  assert.deepEqual(terms, ["alpha"]);
});

test("duplicates collapse and the order is stable", () => {
  const terms = knownProjectTerms({
    installs: { "/ws/a-xm": "/ws/zulu", "/ws/b-xm": "/ws/zulu", "/ws/c-xm": "/ws/alpha" },
  });
  assert.deepEqual(terms, ["alpha", "zulu"]);
});

test("junk registry entries are skipped rather than crashing the gate", () => {
  const terms = knownProjectTerms({
    installs: { "/ws/a-xm": null, "/ws/b-xm": "", "/ws/c-xm": 42, "/ws/d-xm": "/ws/alpha" },
  });
  assert.deepEqual(terms, ["alpha"]);
});

test("every project of every install is a term, not just the registry value", () => {
  // Rows 8-9 of #65: one install serves several projects; the registry value names one at most.
  const readFile = fakeInstalls({
    "/ws/one-xm": { projects: { a: { dir: "/ws/alpha-shop" }, b: { dir: "/ws/beta-app" } } },
    "/ws/two-xm": { projects: { c: { dir: "/ws/gamma-site" }, d: { dir: "/ws/delta-tool" } } },
  });
  const terms = knownProjectTerms({
    installs: { "/ws/one-xm": null, "/ws/two-xm": null },
    readFile,
  });
  assert.deepEqual(terms, ["alpha-shop", "beta-app", "delta-tool", "gamma-site"]);
});

test("a profile name is a term next to the project dir", () => {
  const readFile = fakeInstalls({
    "/ws/one-xm": { projects: { zebrafish: { dir: "/ws/alpha-shop" } } },
  });
  assert.deepEqual(knownProjectTerms({ installs: { "/ws/one-xm": null }, readFile }), [
    "alpha-shop",
    "zebrafish",
  ]);
});

test("a legacy registry value still counts next to the install's map", () => {
  // An install registered before the map existed must not lose its guard.
  const readFile = fakeInstalls({ "/ws/one-xm": { projects: { a: { dir: "/ws/beta-app" } } } });
  const terms = knownProjectTerms({
    installs: { "/ws/one-xm": "/ws/alpha-shop", "/ws/gone-xm": "/ws/gamma-site" },
    readFile,
  });
  assert.deepEqual(terms, ["alpha-shop", "beta-app", "gamma-site"]);
});

test("a root projectDir in an install's file counts", () => {
  const readFile = fakeInstalls({
    "/ws/one-xm": { projectDir: "/ws/alpha-shop", projects: { b: { dir: "/ws/beta-app" } } },
  });
  assert.deepEqual(knownProjectTerms({ installs: { "/ws/one-xm": null }, readFile }), [
    "alpha-shop",
    "beta-app",
  ]);
});

test("an empty registry yields no terms even when a reader is given (CI)", () => {
  assert.deepEqual(knownProjectTerms({ installs: {}, readFile: fakeInstalls({}) }), []);
});

test("installProjectDirs: every map dir (relative resolved) plus the root projectDir, deduped", () => {
  const readFile = fakeInstalls({
    "/ws/one-xm": {
      projectDir: "/ws/alpha-shop",
      projects: { a: { dir: "/ws/alpha-shop" }, b: { dir: "../beta-app" } },
    },
  });
  assert.deepEqual(installProjectDirs("/ws/one-xm", { readFile }), [
    "/ws/alpha-shop",
    "/ws/beta-app",
  ]);
});

test("installProjectDirs: no file, or an entry whose dir is not a string, gives no dirs", () => {
  assert.deepEqual(installProjectDirs("/ws/none-xm", { readFile: fakeInstalls({}) }), []);
  const bad = fakeInstalls({ "/ws/bad-xm": { projects: { a: { dir: 42 } } } });
  assert.deepEqual(installProjectDirs("/ws/bad-xm", { readFile: bad }), []);
});

test("installProjectDirs: one invalid entry does not blind the root dir or the valid entries", () => {
  const readFile = fakeInstalls({
    "/ws/one-xm": {
      projectDir: "/ws/alpha-shop",
      projects: { a: { dir: "/ws/beta-app" }, broken: { dir: 42 } },
    },
  });
  assert.deepEqual(installProjectDirs("/ws/one-xm", { readFile }), [
    "/ws/beta-app",
    "/ws/alpha-shop",
  ]);
  assert.deepEqual(knownProjectTerms({ installs: { "/ws/one-xm": null }, readFile }), [
    "alpha-shop",
    "beta-app",
    "broken",
  ]);
});

test("installProjectDirs: an entry with an invalid port or domain still contributes its dir", () => {
  const readFile = fakeInstalls({
    "/ws/one-xm": {
      projects: {
        a: { dir: "/ws/alpha-shop", port: "oops" },
        b: { dir: "/ws/beta-app", domain: 3 },
      },
    },
  });
  assert.deepEqual(installProjectDirs("/ws/one-xm", { readFile }), [
    "/ws/alpha-shop",
    "/ws/beta-app",
  ]);
});

test("installProjectDirs: invalid JSON trusts nothing", () => {
  const readFile = () => '{"projectDir": "/ws/alpha-shop",';
  assert.deepEqual(installProjectDirs("/ws/one-xm", { readFile }), []);
});

test("installTerms: denylist and business terms are the union over the install's projects", () => {
  const ws = mkdtempSync(path.join(os.tmpdir(), "known-projects-"));
  try {
    const beta = path.join(ws, "beta-app");
    mkdirSync(path.join(beta, ".claude", "library"), { recursive: true });
    const rule = "Every order over the limit needs a second approval.";
    writeFileSync(path.join(beta, ".claude", "library", "business-rules.md"), `- ${rule}\n`);
    const readFile = fakeInstalls({
      [ws]: { projects: { a: { dir: path.join(ws, "alpha-shop") }, b: { dir: beta } } },
    });
    assert.deepEqual(installTerms(ws, { readFile }), {
      denylist: ["alpha-shop", "beta-app"],
      businessTerms: [rule],
    });
    assert.deepEqual(installTerms(ws, { readFile: fakeInstalls({}) }), {
      denylist: [],
      businessTerms: [],
    });
  } finally {
    rmSync(ws, { recursive: true, force: true });
  }
});

test("99: a distinctive profile key is a term whatever its folder is called", () => {
  const readFile = fakeInstalls({
    "/ws/one-xm": { projects: { zebrafish: { dir: "/ws/gamma-site" } } },
  });
  const terms = knownProjectTerms({ installs: { "/ws/one-xm": null }, readFile });
  assert.ok(terms.includes("zebrafish"), "the key");
  assert.ok(terms.includes("gamma-site"), "the folder");
});

test("99: generic profile keys are dropped, the folders of those profiles stay", () => {
  const readFile = fakeInstalls({
    "/ws/one-xm": {
      projects: {
        app: { dir: "/ws/alpha-shop" },
        web: { dir: "/ws/beta-app" },
        api: { dir: "/ws/gamma-site" },
      },
    },
  });
  assert.deepEqual(knownProjectTerms({ installs: { "/ws/one-xm": null }, readFile }), [
    "alpha-shop",
    "beta-app",
    "gamma-site",
  ]);
});

test("86: denylistFor and knownProjectTerms give the same terms for the same folder", () => {
  inWorkspace((ws) => {
    const scoped = path.join(ws, "zebrafish");
    mkdirSync(scoped);
    writeFileSync(path.join(scoped, "package.json"), JSON.stringify({ name: "@scope/alpha-pkg" }));
    const cases = [
      [path.join(ws, "abc"), ["abc"]],
      [path.join(ws, "ab"), []],
      [scoped, ["alpha-pkg", "zebrafish"]],
      ...["core", "docs", "test", "game"].map((n) => [path.join(ws, n), [n]]),
    ];
    for (const [dir, expected] of cases) {
      const { deny, known } = bothFor(String(dir));
      assert.deepEqual(deny, expected, `denylistFor ${path.basename(String(dir))}`);
      assert.deepEqual(known, deny, `knownProjectTerms ${path.basename(String(dir))}`);
    }
  });
});

test("86: each generic word as a folder name yields no term from either entry point", () => {
  inWorkspace((ws) => {
    for (const word of SEVEN) {
      const { deny, known } = bothFor(path.join(ws, word));
      assert.deepEqual(deny, [], `denylistFor ${word}`);
      assert.deepEqual(known, [], `knownProjectTerms ${word}`);
    }
  });
});

test("86: GENERIC_TERMS is exactly the seven agreed words", () => {
  assert.deepEqual([...GENERIC_TERMS].sort(), SEVEN, "to add a word, change this list on purpose");
});

test("86: a profile alias follows the same rule as a folder name", () => {
  const readFile = fakeInstalls({
    "/ws/one-xm": {
      projects: {
        abc: { dir: "/ws/ab" },
        ab: { dir: "/ws/ab" },
        app: { dir: "/ws/ab" },
        staging: { dir: "/ws/ab" },
      },
    },
  });
  assert.deepEqual(knownProjectTerms({ installs: { "/ws/one-xm": null }, readFile }), [
    "abc",
    "staging",
  ]);
});

/** An install of two projects, written to disk: a clone of the framework (folder `fw-copy`, alias
 * `framework`, package name read from the framework's own package.json, its marker files) and an
 * ordinary project (folder `orchid-shop`, alias `zebrafish`, package `lumen-pkg`).
 * @param {string} ws @param {{ markers?: boolean }} [opts] markers: false leaves them out */
function frameworkInstall(ws, { markers = true } = {}) {
  const own = /** @type {{ name: string }} */ (
    parseJSON(readFileSync(new URL("../../../package.json", import.meta.url), "utf8"))
  );
  const clone = path.join(ws, "fw-copy");
  const shop = path.join(ws, "orchid-shop");
  mkdirSync(clone);
  mkdirSync(shop);
  writeFileSync(path.join(clone, "package.json"), JSON.stringify({ name: own.name }));
  for (const m of markers ? FRAMEWORK_MARKERS : []) {
    mkdirSync(path.dirname(path.join(clone, m)), { recursive: true });
    writeFileSync(path.join(clone, m), "");
  }
  writeFileSync(path.join(shop, "package.json"), JSON.stringify({ name: "@acme/lumen-pkg" }));
  const projects = { framework: { dir: clone }, zebrafish: { dir: shop } };
  return { own: own.name, clone, shop, readFile: fakeInstalls({ [ws]: { projects } }) };
}

test("166: a framework clone adds none of its folder, package or alias; an ordinary project adds all three", () => {
  inWorkspace((ws) => {
    const { own, readFile } = frameworkInstall(ws);
    const terms = knownProjectTerms({ installs: { [ws]: null }, readFile });
    assert.deepEqual(terms, ["lumen-pkg", "orchid-shop", "zebrafish"]);
    for (const name of ["fw-copy", "framework", own]) assert.ok(!terms.includes(name), name);
  });
});

test("166: installTerms denylist holds the ordinary project's names only", () => {
  inWorkspace((ws) => {
    const { readFile } = frameworkInstall(ws);
    assert.deepEqual([...installTerms(ws, { readFile }).denylist].sort(), [
      "lumen-pkg",
      "orchid-shop",
    ]);
  });
});

test("166: the framework's name without its marker files keeps the folder, package and alias", () => {
  inWorkspace((ws) => {
    const { own, readFile } = frameworkInstall(ws, { markers: false });
    const terms = knownProjectTerms({ installs: { [ws]: null }, readFile });
    for (const name of ["fw-copy", "framework", own.toLowerCase()])
      assert.ok(terms.includes(name), name);
  });
});

test("166: a framework clone as a registry string value or as the bound dir adds no term", () => {
  inWorkspace((ws) => {
    const { clone, shop } = frameworkInstall(ws);
    const readFile = fakeInstalls({});
    const installs = { "/gone/a": clone, "/gone/b": shop };
    assert.deepEqual(knownProjectTerms({ installs, readFile }), ["lumen-pkg", "orchid-shop"]);
    assert.deepEqual(knownProjectTerms({ boundProjectDir: clone, readFile }), []);
  });
});
