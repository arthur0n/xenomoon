// bootstrap-target.js — which install `xenomoon install` adds a project to (#65), plus a dry
// probe of bootstrap.js itself: a temp registry, fake installs whose `install-project` script
// only records its argv, and a stub `git` that records and fails every call. No network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  bootstrapTarget,
  describeFolder,
  describeInstalls,
  explicitTarget,
  installFolder,
  parseBootstrapArgs,
} from "./bootstrap-target.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BOOTSTRAP = path.join(HERE, "bootstrap.js");
const XENOMOON = path.join(HERE, "xenomoon.js");
const CWD = "/ws";
const PROJECT = "/ws/app";
/** @typedef {import("./bootstrap-target.js").Folder} Folder */
/** `existing` is given as the Folder it describes; the decision gets it as a lazy read.
 * @param {Partial<Omit<import("./bootstrap-target.js").TargetInput, "existing">>
 *   & { existing?: Folder }} over */
const input = ({ existing = { kind: "absent" }, ...over }) => ({
  domain: "webapp",
  installs: [],
  project: PROJECT,
  folder: installFolder(CWD),
  existing: () => existing,
  known: ["webapp", "expoapp"],
  ...over,
});

/** A fake install: package.json named xenomoon whose install-project writes its argv to a marker.
 * @param {string} dir @param {Record<string, unknown> | null} cfg */
function fakeInstall(dir, cfg) {
  mkdirSync(dir, { recursive: true });
  const script = `node -e "require('fs').writeFileSync('ran.json', JSON.stringify(process.argv.slice(1)))"`;
  writeFileSync(
    path.join(dir, "package.json"),
    JSON.stringify({ name: "xenomoon", scripts: { "install-project": script } }),
  );
  if (cfg) writeFileSync(path.join(dir, ".xenomoon.json"), JSON.stringify(cfg));
  return dir;
}
const WEBAPP = { projects: { app: { dir: "/p", domain: "webapp" } } };

test("one registered copy → use it, whatever the domain given or held", () => {
  const installs = [{ dir: "/i/one", domain: "expoapp" }];
  for (const domain of ["webapp", "expoapp", null]) {
    assert.deepEqual(bootstrapTarget(input({ domain, installs })), { use: "/i/one" });
  }
  const fresh = [{ dir: "/i/fresh", domain: null }]; // a copy with no project entry yet
  assert.deepEqual(bootstrapTarget(input({ installs: fresh })), { use: "/i/fresh" });
});

test("one registered copy → use it, the destination folder is never read", () => {
  const installs = [{ dir: "/i/web", domain: "webapp" }];
  const existing = () => assert.fail("the destination folder was read");
  assert.deepEqual(bootstrapTarget({ ...input({ installs }), existing }), { use: "/i/web" });
});

test("several registered copies → refuse, listing each, naming --install=<path>", () => {
  const installs = [
    { dir: "/i/a", domain: "webapp" },
    { dir: "/i/b", domain: null },
  ];
  for (const domain of ["webapp", null]) {
    assert.deepEqual(bootstrapTarget(input({ domain, installs, interactive: true })), {
      refuse: [
        `✗ 2 framework copies are registered on this machine; one is expected:`,
        `  /i/a  (webapp)`,
        `  /i/b  (no project yet)`,
        `  Say which: xenomoon install /ws/app --install=<path>`,
      ],
    });
  }
});

test("no registered copy → create <cwd>/framework, with or without a domain in a terminal", () => {
  assert.equal(installFolder(CWD), "/ws/framework");
  const create = { create: "/ws/framework", reuse: false };
  assert.deepEqual(bootstrapTarget(input({})), create);
  assert.deepEqual(bootstrapTarget(input({ domain: null, interactive: true })), create);
});

test("the framework folder is an unregistered install of any domain → reuse it", () => {
  const reuse = { create: "/ws/framework", reuse: true };
  for (const domain of ["webapp", "expoapp", null]) {
    const existing = /** @type {const} */ ({ kind: "install", domain });
    assert.deepEqual(bootstrapTarget(input({ existing })), reuse);
  }
});

test("the framework folder is something else → refuse, never clone over it", () => {
  const r = bootstrapTarget(input({ existing: { kind: "other" } }));
  assert.deepEqual(r, {
    refuse: [
      `✗ /ws/framework is not empty and not a xenomoon install; a new framework copy would go there.`,
      `  Move that folder, or run from another directory.`,
    ],
  });
});

test("no copy, no --domain, not a terminal → refuse naming --domain before any clone", () => {
  const existing = () => assert.fail("the destination folder was read");
  const r = bootstrapTarget({ ...input({ domain: null }), existing });
  assert.ok("refuse" in r);
  assert.match(r.refuse.join("\n"), /no domain given and no terminal to ask it/);
  assert.match(r.refuse.join("\n"), /Pass --domain=<name> \(available: webapp, expoapp\)/);
});

test("an unknown domain is refused before anything is cloned", () => {
  const r = bootstrapTarget(input({ domain: "nope" }));
  assert.deepEqual(r, { refuse: [`✗ unknown domain "nope" (available: webapp, expoapp).`] });
});

test("describeInstalls: a vanished or non-install dir is left out; a half-finished copy stays", () => {
  const root = mkdtempSync(path.join(tmpdir(), "xm-bt-"));
  const half = fakeInstall(path.join(root, "half"), { domain: "webapp" }); // no project entry
  const full = fakeInstall(path.join(root, "full"), WEBAPP);
  // An older install: the root domain, entries naming none — the root names them.
  const old = fakeInstall(path.join(root, "old"), {
    domain: "expoapp",
    projects: { a: { dir: "/a" } },
  });
  const gone = path.join(root, "gone");
  assert.deepEqual(describeInstalls([half, full, old, gone, root]), [
    { dir: half, domain: null },
    { dir: full, domain: "webapp" },
    { dir: old, domain: "expoapp" },
  ]);
});

test("describeFolder and explicitTarget: a named copy is used for any domain", () => {
  const root = mkdtempSync(path.join(tmpdir(), "xm-bt-"));
  const full = fakeInstall(path.join(root, "full"), WEBAPP);
  mkdirSync(path.join(root, "empty"));
  writeFileSync(path.join(root, "file.txt"), "x");
  assert.deepEqual(describeFolder(path.join(root, "nope")), { kind: "absent" });
  assert.deepEqual(describeFolder(path.join(root, "empty")), { kind: "empty" });
  assert.deepEqual(describeFolder(root), { kind: "other" });
  assert.deepEqual(describeFolder(full), { kind: "install", domain: "webapp" });
  assert.deepEqual(explicitTarget(full, describeFolder(full)), { use: full });
  assert.deepEqual(explicitTarget(root, describeFolder(root)), {
    refuse: [`✗ not a xenomoon install: ${root}`],
  });
});

test("describeFolder on a regular file → other, no throw", () => {
  const file = path.join(mkdtempSync(path.join(tmpdir(), "xm-bt-")), "framework");
  writeFileSync(file, "");
  assert.deepEqual(describeFolder(file), { kind: "other" });
});

const IS_ROOT = process.getuid?.() === 0;

test(
  "describeFolder on a directory it cannot list → unreadable with EACCES, no throw",
  { skip: IS_ROOT && "root lists a mode-000 directory anyway" },
  () => {
    const dir = path.join(mkdtempSync(path.join(tmpdir(), "xm-bt-")), "framework");
    mkdirSync(dir);
    writeFileSync(path.join(dir, "f"), "");
    chmodSync(dir, 0o000);
    try {
      assert.deepEqual(describeFolder(dir), { kind: "unreadable", code: "EACCES" });
    } finally {
      chmodSync(dir, 0o755);
    }
  },
);

test("describeFolder on a broken symlink → unreadable with ENOENT, not absent", () => {
  const root = mkdtempSync(path.join(tmpdir(), "xm-bt-"));
  const link = path.join(root, "framework");
  symlinkSync(path.join(root, "gone"), link);
  assert.deepEqual(describeFolder(link), { kind: "unreadable", code: "ENOENT" });
});

test("no registered copy + an unreadable <cwd>/framework → refuse naming the path and the code", () => {
  const r = bootstrapTarget(input({ existing: { kind: "unreadable", code: "EACCES" } }));
  assert.deepEqual(r, {
    refuse: [
      `✗ /ws/framework cannot be read (EACCES); a new framework copy would go there.`,
      `  Move that folder, or run from another directory.`,
    ],
  });
});

test("no registered copy + a regular file at <cwd>/framework → refuse, never clone", () => {
  const cwd = mkdtempSync(path.join(tmpdir(), "xm-bt-"));
  const folder = installFolder(cwd);
  writeFileSync(folder, "x");
  const r = bootstrapTarget({ ...input({ folder }), existing: () => describeFolder(folder) });
  assert.ok("refuse" in r);
  assert.match(r.refuse.join("\n"), /framework is not empty and not a xenomoon install/);
});

test("parseBootstrapArgs: positional project, --install consumed, the rest forwarded", () => {
  assert.deepEqual(
    parseBootstrapArgs(["app", "--domain", "webapp", "--port=4100", "--install=/i"]),
    {
      projectArg: "app",
      installArg: "/i",
      domainArg: "webapp",
      forwarded: ["--domain", "webapp", "--port=4100"],
    },
  );
});

/** A sandbox for the dry probe: workspace, project, registry, stub git on PATH.
 * @param {string[]} installs registered install dirs */
function sandbox(installs = []) {
  const root = mkdtempSync(path.join(tmpdir(), "xm-bt-probe-"));
  const bin = path.join(root, "bin");
  mkdirSync(bin);
  const gitLog = path.join(root, "git.log");
  writeFileSync(path.join(bin, "git"), `#!/bin/sh\necho "$@" >> "${gitLog}"\nexit 1\n`);
  chmodSync(path.join(bin, "git"), 0o755);
  mkdirSync(path.join(root, "app"));
  const registry = path.join(root, "installs.json");
  return { root, gitLog, registry, bin, installs };
}
/** @param {ReturnType<typeof sandbox>} box @param {string[]} args @param {string} [script] */
function runBootstrap(box, args, script = BOOTSTRAP) {
  const installs = Object.fromEntries(box.installs.map((d) => [d, null]));
  writeFileSync(box.registry, JSON.stringify({ version: 1, installs }));
  /** @type {NodeJS.ProcessEnv} */ const env = {
    ...process.env,
    XENOMOON_REGISTRY: box.registry,
    PATH: `${box.bin}:${process.env.PATH}`,
  };
  delete env.XENOMOON_INSTALL;
  return spawnSync("node", [script, ...args], { cwd: box.root, env, encoding: "utf8" });
}

test("probe: the one registered copy gets a project of another domain — install-project ran, no clone", () => {
  const box = sandbox();
  box.installs.push(fakeInstall(path.join(box.root, "some-xm"), WEBAPP));
  box.installs.push(path.join(box.root, "gone")); // a vanished registered dir is ignored
  const r = runBootstrap(box, ["app", "--domain=expoapp"]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Adding .*app to the install at .*some-xm/);
  const ran = /** @type {unknown} */ (
    JSON.parse(readFileSync(path.join(box.installs[0] ?? "", "ran.json"), "utf8"))
  );
  assert.deepEqual(ran, [path.join(realpathSync(box.root), "app"), "--domain=expoapp"]);
  assert.equal(existsSync(box.gitLog), false, "git was never called");
});

test("probe: a regular FILE named framework in the cwd does not stop the registered copy", () => {
  const box = sandbox();
  box.installs.push(fakeInstall(path.join(box.root, "some-xm"), WEBAPP));
  writeFileSync(path.join(box.root, "framework"), "x");
  const r = runBootstrap(box, ["app", "--domain=webapp"]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Adding .*app to the install at .*some-xm/);
  assert.equal(existsSync(path.join(box.installs[0] ?? "", "ran.json")), true);
  assert.equal(existsSync(box.gitLog), false, "git was never called");
});

test("probe: two registered copies → exit 1, both listed, nothing ran", () => {
  const box = sandbox();
  box.installs.push(fakeInstall(path.join(box.root, "a-xm"), WEBAPP));
  box.installs.push(fakeInstall(path.join(box.root, "b-xm"), { domain: "expoapp" }));
  const r = runBootstrap(box, ["app", "--domain=webapp"]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /2 framework copies are registered on this machine/);
  assert.match(r.stderr, /--install=<path>/);
  assert.match(r.stderr, /a-xm[\s\S]*b-xm/);
  for (const d of box.installs) assert.equal(existsSync(path.join(d, "ran.json")), false);
  assert.equal(existsSync(box.gitLog), false, "git was never called");
});

test("probe: no copy registered → clones into <cwd>/framework (stub git refuses)", () => {
  const box = sandbox();
  const r = runBootstrap(box, ["app", "--domain=webapp"]);
  assert.notEqual(r.status, 0);
  const calls = readFileSync(box.gitLog, "utf8").trim().split("\n");
  const dest = path.join(realpathSync(box.root), "framework");
  // The first attempt is a plain clone; the one retry clones over HTTP/1.1.
  assert.deepEqual(calls, [
    `clone --depth 1 https://github.com/arthur0n/xenomoon.git ${dest}`,
    `-c http.version=HTTP/1.1 clone --depth 1 https://github.com/arthur0n/xenomoon.git ${dest}`,
  ]);
});

test("probe: `xenomoon install --install=<path>` reaches that copy for another domain — no clone", () => {
  const box = sandbox(); // nothing registered: without the flag this would clone framework
  const inst = fakeInstall(path.join(box.root, "named-xm"), WEBAPP);
  const r = runBootstrap(
    box,
    ["install", "app", `--install=${inst}`, "--domain=expoapp"],
    XENOMOON,
  );
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Adding .*app to the install at .*named-xm/);
  const ran = /** @type {unknown} */ (
    JSON.parse(readFileSync(path.join(inst, "ran.json"), "utf8"))
  );
  assert.deepEqual(ran, [path.join(realpathSync(box.root), "app"), "--domain=expoapp"]);
  assert.equal(existsSync(box.gitLog), false, "git was never called");
});

test("probe: no --domain, nothing registered, not a terminal → exit 1 naming --domain, nothing ran", () => {
  const box = sandbox();
  const r = runBootstrap(box, ["app"]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /Pass --domain=<name>/);
  assert.equal(existsSync(path.join(box.root, "framework")), false);
  assert.equal(existsSync(box.gitLog), false, "git was never called");
});

test("probe: one copy holding projects of two domains is still the one copy; no --domain is forwarded as none", () => {
  const box = sandbox();
  const inst = fakeInstall(path.join(box.root, "mixed-xm"), {
    projects: {
      a: { dir: "/a", domain: "webapp" },
      b: { dir: "/b", domain: "expoapp" },
    },
  });
  box.installs.push(inst);
  const r = runBootstrap(box, ["app"]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Adding .*app to the install at .*mixed-xm/);
  const ran = /** @type {unknown} */ (
    JSON.parse(readFileSync(path.join(inst, "ran.json"), "utf8"))
  );
  assert.deepEqual(ran, [path.join(realpathSync(box.root), "app")]);
  assert.equal(existsSync(box.gitLog), false, "git was never called");
});

test("probe: --install with no --domain reaches that copy, even with several registered", () => {
  const box = sandbox();
  box.installs.push(fakeInstall(path.join(box.root, "a-xm"), WEBAPP));
  const inst = fakeInstall(path.join(box.root, "b-xm"), { domain: "expoapp" });
  box.installs.push(inst);
  const r = runBootstrap(box, ["install", "app", `--install=${inst}`], XENOMOON);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Adding .*app to the install at .*b-xm/);
  assert.equal(existsSync(path.join(box.installs[0] ?? "", "ran.json")), false);
  assert.equal(existsSync(path.join(inst, "ran.json")), true);
  assert.equal(existsSync(box.gitLog), false, "git was never called");
});
