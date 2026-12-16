import { test } from "node:test";
import assert from "node:assert/strict";
import {
  designAllowsInstall,
  matchInstall,
  parseDesignPackages,
  parseInstall,
} from "./design-packages.js";

test("parseDesignPackages: named changes and malformed words", () => {
  const rows = [
    [
      "node:fs; package: add dev vitest@3.2.4, package: remove normal left-pad@1.3.0",
      [
        { op: "add", kind: "dev", name: "vitest", version: "3.2.4" },
        { op: "remove", kind: "normal", name: "left-pad", version: "1.3.0" },
      ],
      0,
    ],
    [
      "package: version normal @scope/name@1.2.3",
      [{ op: "version", kind: "normal", name: "@scope/name", version: "1.2.3" }],
      0,
    ],
    ["no package, only free text: vitest 3.2.4", [], 0],
    ["package: add dev x@^1", [], 1],
    ["package: add dev x@latest", [], 1],
    ["package: add dev x@1.x", [], 1],
    ["package: add dev x", [], 1],
    ["package: bump dev x@1.2.3", [], 1],
    ["package: add prod x@1.2.3", [], 1],
    // Full SemVer 2.0.0: a leading zero or an empty prerelease part is malformed.
    ["package: add dev x@01.2.3", [], 1],
    ["package: add dev x@1.2.3-alpha..1", [], 1],
    ["package: add dev x@1.2.3-01", [], 1],
    [
      "package: add dev x@1.2.3-alpha.1+build.5",
      [{ op: "add", kind: "dev", name: "x", version: "1.2.3-alpha.1+build.5" }],
      0,
    ],
  ];
  for (const [line, changes, bad] of rows) {
    const external = /** @type {string} */ (line);
    const got = parseDesignPackages(external);
    assert.deepEqual(got.changes, changes, external);
    assert.equal(got.malformed.length, bad, external);
  }
  const [why] = parseDesignPackages("package: add dev x@^1").malformed;
  assert.match(why ?? "", /x@\^1 is not an exact version.*package: add\|remove\|version/);
});

test("parseInstall: each manager's dev and exact flags, scoped names, version changes", () => {
  const pkg = { devDependencies: { old: "1.0.0" } };
  const rows = [
    ["npm i -D -E x@1.2.3", "dev", true, "add"],
    ["rtk pnpm add -D -E x@1.2.3", "dev", true, "add"],
    ["yarn add --dev --exact x@1.2.3", "dev", true, "add"],
    ["bun add -d -E x@1.2.3", "dev", true, "add"],
    ["npm install --save-exact @scope/name@1.2.3", "normal", true, "add"],
    ["npm i -D -E old@2.0.0", "dev", true, "version"],
    ["yarn remove x", "normal", false, "remove"],
  ];
  for (const [cmd, kind, exact, op] of rows) {
    const r = parseInstall(/** @type {string} */ (cmd), pkg);
    assert.ok(r.readable, String(cmd));
    if (!r.readable) continue;
    assert.equal(r.exact, exact, String(cmd));
    assert.equal(r.changes[0]?.kind, kind, String(cmd));
    assert.equal(r.changes[0]?.op, op, String(cmd));
    assert.deepEqual(r.otherFlags, [], String(cmd));
  }
  const scoped = parseInstall("npm i -E @scope/name@1.2.3");
  assert.equal(scoped.readable && scoped.changes[0]?.name, "@scope/name");
  for (const cmd of ["pnpm -C web add -E x@1.2.3", "npm update", "FOO=1 npm i -E x@1.2.3", "ls x"])
    assert.equal(parseInstall(cmd).readable, false, cmd);
});

test("parseInstall: only no wrapper, rtk or rtk proxy; any other word before the manager is not read", () => {
  assert.equal(parseInstall("rtk proxy npm i -D -E x@1.2.3").readable, true);
  const wrapped = [
    "env -C /elsewhere npm i -D -E x@1.2.3",
    "env --chdir=/elsewhere npm i -D -E x@1.2.3",
    "rtk env -C /elsewhere npm i -D -E x@1.2.3",
    "npx npm i -D -E x@1.2.3",
    "sudo npm i -D -E x@1.2.3",
    "time npm i -D -E x@1.2.3",
    "nice npm i -D -E x@1.2.3",
    "command npm i -D -E x@1.2.3",
    "exec npm i -D -E x@1.2.3",
    "xargs npm i -D -E x@1.2.3",
  ];
  for (const cmd of wrapped) {
    const r = parseInstall(cmd);
    assert.equal(r.readable, false, cmd);
    assert.equal(designAllowsInstall(cmd, "package: add dev x@1.2.3", {}).ok, false, cmd);
  }
});

test("matchInstall: a folder or workspace flag after the manager is never allowed", () => {
  const design = "package: add dev x@1.2.3";
  for (const cmd of [
    "npm --prefix /elsewhere i -D -E x@1.2.3",
    "npm i -D -E --prefix /elsewhere x@1.2.3",
    "npm i -D -E --prefix=/elsewhere x@1.2.3",
    "pnpm --dir /elsewhere add -D -E x@1.2.3",
    "pnpm add -D -E -C /elsewhere x@1.2.3",
    "yarn --cwd /elsewhere add -D -E x@1.2.3",
    "npm i -D -E -w web x@1.2.3",
    "npm i -D -E --workspace=web x@1.2.3",
  ])
    assert.equal(designAllowsInstall(cmd, design, {}).ok, false, cmd);
  assert.equal(designAllowsInstall("npm i -D -E x@1.2.3", design, {}).ok, true);
});

const PKG = {
  dependencies: { keep: "1.0.0", gone: "2.0.0" },
  devDependencies: { tool: "3.0.0", both: "1.0.0" },
  peerDependencies: { both: "1.0.0" },
};
const DESIGN = [
  "package: add dev x@1.2.3 package: add normal @scope/y@2.0.0 package: version normal keep@1.1.0",
  "package: remove normal gone@2.0.0 package: remove dev tool@3.0.0 package: remove dev both@1.0.0",
].join(" ");

test("matchInstall: the Design's name, exact version and kind, closed flag list", () => {
  const rows = [
    ["npm i -D -E x@1.2.3", true, null],
    ["pnpm add -D -E x@1.2.3", true, null],
    ["yarn add --dev --exact x@1.2.3", true, null],
    ["bun add -d -E x@1.2.3", true, null],
    ["npm i -E @scope/y@2.0.0", true, null],
    ["npm i -E keep@1.1.0", true, null],
    ["npm i -D -E x@1.2.3 z@1.0.0", false, /z is not named/],
    ["npm i -D x@1.2.3", false, /exact flag/],
    ["npm i -D -E x@^1.2.3", false, /x@\^1\.2\.3 has no exact version/],
    ["npm i -D -E x@01.2.3", false, /x@01\.2\.3 has no exact version/],
    ["npm i -D -E x@1.2.3-alpha..1", false, /has no exact version/],
    ["npm i -D -E --force x@1.2.3", false, /--force is not allowed/],
    ["npm i -E x@1.2.3", false, /x as a dev dependency, the command saves it as normal/],
    ["npm i -D -E x@1.2.4", false, /names x@1\.2\.3, the command installs x@1\.2\.4/],
    ["npm i -E keep@1.2.0", false, /keep@1\.1\.0/],
    [
      "npm i -D -E tool@3.1.0",
      false,
      /names a removal of tool, the command makes a version change/,
    ],
    ["npm install", false, /names no package/],
    ["npm update", false, /does not add or remove/],
    ["yarn remove gone", true, null],
    ["npm uninstall -D tool", true, null],
    ["npm uninstall both", false, /both is in devDependencies and peerDependencies/],
    ["npm uninstall keep", false, /A removal of keep is not named/],
  ];
  for (const [cmd, ok, why] of rows) {
    const got = designAllowsInstall(/** @type {string} */ (cmd), DESIGN, PKG);
    assert.equal(got.ok, ok, `${cmd}: ${JSON.stringify(got)}`);
    if (!got.ok && why instanceof RegExp) assert.match(got.why, why, String(cmd));
  }
});

test("matchInstall: a removal with another version than the Design or package.json asks", () => {
  const read = parseInstall("pnpm remove gone");
  const design = [{ op: "remove", kind: "normal", name: "gone", version: "2.0.0" }];
  const other = { dependencies: { gone: "2.1.0" } };
  const got = matchInstall(read, /** @type {any} */ (design), other);
  assert.deepEqual(got, {
    ok: false,
    why: "The Design names gone@2.0.0, package.json has gone@2.1.0.",
  });
  const cmd = designAllowsInstall("npm rm gone@1.0.0", DESIGN, PKG);
  assert.equal(cmd.ok, false);
});
