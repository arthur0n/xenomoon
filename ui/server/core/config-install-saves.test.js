// saveHermesConfig / saveCodexConfig / saveKimiConfig keep the file's other keys and refuse on
// an unreadable file. config.js resolves its install from its own location, so it runs from a
// temp copy of the files it imports, in ONE child process whose JSON result the tests assert on.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseJSON } from "../../lib/json.js";

const SRC_UI = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const COPIED = [
  "server/core/config.js",
  "server/core/domain-resolver.js",
  "server/core/project-domain.js",
  "server/core/project-dir.js",
  "server/core/plugin-dirs.js",
  "server/cli/project-entry.js",
  "server/cli/validate-path.js",
  "server/cli/port-pick.js",
  "server/cli/install-registry.js",
  "server/cli/profiles.js",
  "lib/port.js",
  "lib/install-config.js",
  "lib/file-lock.js",
  "server/integrations/hermes/hermes-profile.js",
  "lib/json.js",
  "lib/shell.js",
  "lib/project-paths.js",
  "lib/workspace.js",
  "lib/git-identity.facts.js", // workspace.js reads a child's git remote with its runGit (#279)
  "lib/linked-worktrees.js",
  "lib/project-settings.js",
  "lib/ways-of-working.js",
  "lib/stop-points.js",
  "lib/question-preset.js",
  "lib/issue-ref.js",
  "lib/flow-key.js",
];

const BASE = {
  domain: "webapp",
  domainDescriptor: { name: "webapp", engine: { name: "web", projectFile: "package.json" } },
  port: 3117,
  projects: { alpha: { dir: "/w/alpha", port: 3117 } },
  hermes: { enabled: false, apiKey: "secret", profile: "prof", model: "m1" },
  codex: { enabled: false, roles: ["c"] },
  kimi: { enabled: false, roles: ["k"] },
};

// Runs every case against the copy; argv: project dir, install root, base config JSON.
const CHILD = `
import { writeFileSync, readFileSync } from "node:fs";
const [, , project, root, baseText] = process.argv;
const file = root + "/.xenomoon.json";
writeFileSync(file, baseText);
const cfg = await import(root + "/ui/server/core/config.js");
const saves = {
  hermes: () => cfg.saveHermesConfig({ enabled: true, apiKey: "", profile: "", model: "m2" }),
  codex: () => cfg.saveCodexConfig({ enabled: true }),
  kimi: () => cfg.saveKimiConfig({ roles: ["r2"] }),
};
const out = { saved: {}, refused: {} };
for (const key of Object.keys(saves)) {
  writeFileSync(file, baseText);
  const result = saves[key]();
  out.saved[key] = { result, config: JSON.parse(readFileSync(file, "utf8")) };
}
for (const [label, text] of [["empty", ""], ["invalid", "{ not json"]]) {
  out.refused[label] = {};
  for (const key of Object.keys(saves)) {
    writeFileSync(file, text);
    const result = saves[key]();
    out.refused[label][key] = { result, text: readFileSync(file, "utf8") };
  }
}
console.log(JSON.stringify(out));
`;

let ws = "";
/** @typedef {Record<string, unknown>} Cfg */
/** @typedef {{ result: { ok?: true, error?: string }, config: Cfg }} Saved */
/** @typedef {{ result: { ok?: true, error?: string }, text: string }} Refused */
/** @type {{ saved: Record<string, Saved>, refused: Record<string, Record<string, Refused>> }} */
let run;

before(() => {
  ws = mkdtempSync(path.join(tmpdir(), "xm-config-saves-"));
  for (const rel of COPIED) {
    mkdirSync(path.dirname(path.join(ws, "ui", rel)), { recursive: true });
    cpSync(path.join(SRC_UI, rel), path.join(ws, "ui", rel));
  }
  // config.js reads the project's descriptor from domains/<name>/domain.json.
  mkdirSync(path.join(ws, "domains", "webapp"), { recursive: true });
  cpSync(
    path.join(SRC_UI, "..", "domains", "webapp", "domain.json"),
    path.join(ws, "domains", "webapp", "domain.json"),
  );
  const project = path.join(ws, "site");
  mkdirSync(project);
  const script = path.join(ws, "child.mjs");
  writeFileSync(script, CHILD);
  const r = spawnSync(
    process.execPath,
    [script, project, ws, JSON.stringify(BASE, null, 2) + "\n"],
    { encoding: "utf8", env: { ...process.env, GAME_DIR: "" } },
  );
  assert.equal(r.status, 0, r.stderr);
  // The child's import may log; the result is the last line.
  run = /** @type {typeof run} */ (parseJSON(r.stdout.trim().split("\n").pop() ?? ""));
});
after(() => {
  rmSync(ws, { recursive: true, force: true });
});

for (const key of /** @type {const} */ (["hermes", "codex", "kimi"])) {
  test(`save ${key}: ok, and projects, domain, descriptor, port and the other blocks stay`, () => {
    const { result, config } = /** @type {Saved} */ (run.saved[key]);
    assert.deepEqual(result, { ok: true });
    for (const k of Object.keys(BASE).filter((k) => k !== key))
      assert.deepEqual(config[k], /** @type {any} */ (BASE)[k], k);
    assert.notDeepEqual(config[key], /** @type {any} */ (BASE)[key]);
  });
}

test("saveHermesConfig: an empty apiKey and an empty profile keep the saved ones", () => {
  const hermes = /** @type {Cfg} */ (/** @type {Saved} */ (run.saved.hermes).config.hermes);
  assert.equal(hermes.apiKey, "secret");
  assert.equal(hermes.profile, "prof");
  assert.equal(hermes.model, "m2");
  assert.equal(hermes.enabled, true);
});

for (const label of ["empty", "invalid"]) {
  for (const key of ["hermes", "codex", "kimi"]) {
    test(`save ${key}: an ${label} file gives { error } and stays byte-identical`, () => {
      const { result, text } = /** @type {Refused} */ (
        /** @type {Record<string, Refused>} */ (run.refused[label])[key]
      );
      assert.equal(typeof result.error, "string");
      assert.match(result.error ?? "", /\.xenomoon\.json/);
      assert.equal(text, label === "empty" ? "" : "{ not json");
    });
  }
}

// One framework copy, projects of several domains: DOMAIN comes from the project's entry in the
// copy's `projects` map (#146), never from the baked `domainDescriptor`. DOMAIN is computed once
// per process, so each project is its own child process; one child per test at most.
const DOMAIN_CHILD = `
const cfg = await import(process.argv[3] + "/ui/server/core/config.js");
console.log(JSON.stringify({ name: cfg.DOMAIN.name, engine: cfg.DOMAIN.engine.name }));
`;

/** A temp framework copy with domains `x` and `y` and the given `.xenomoon.json` text.
 * @param {string} configText @returns {string} */
function frameworkWith(configText) {
  const root = mkdtempSync(path.join(tmpdir(), "xm-config-domain-"));
  for (const rel of COPIED) {
    mkdirSync(path.dirname(path.join(root, "ui", rel)), { recursive: true });
    cpSync(path.join(SRC_UI, rel), path.join(root, "ui", rel));
  }
  for (const name of ["x", "y"]) {
    mkdirSync(path.join(root, "domains", name), { recursive: true });
    writeFileSync(
      path.join(root, "domains", name, "domain.json"),
      JSON.stringify({
        name,
        engine: { name: `engine-${name}`, projectFile: "package.json" },
        inventory: { scenes: [], scripts: [".js"] },
        plugin: `domains/${name}/plugin`,
        orchestrator: `domains/${name}/orchestrator.md`,
      }),
    );
  }
  mkdirSync(path.join(root, "pa"));
  mkdirSync(path.join(root, "pb"));
  writeFileSync(path.join(root, ".xenomoon.json"), configText);
  writeFileSync(path.join(root, "child.mjs"), DOMAIN_CHILD);
  return root;
}

/** DOMAIN of a server process started for `project`. @param {string} root @param {string} project */
function domainOf(root, project) {
  const r = spawnSync(process.execPath, [path.join(root, "child.mjs"), project, root], {
    encoding: "utf8",
    env: { ...process.env, GAME_DIR: "", XENOMOON_DOMAIN: "" },
  });
  assert.equal(r.status, 0, r.stderr);
  return /** @type {{ name: string, engine: string }} */ (
    parseJSON(r.stdout.trim().split("\n").pop() ?? "")
  );
}

test("DOMAIN: two projects of two domains in one .xenomoon.json each get their own entry's domain", () => {
  const root = frameworkWith(
    JSON.stringify({
      projects: {
        a: { dir: "pa", domain: "x" },
        b: { dir: "pb", domain: "y" },
      },
    }),
  );
  try {
    assert.deepEqual(domainOf(root, path.join(root, "pa")), { name: "x", engine: "engine-x" });
    assert.deepEqual(domainOf(root, path.join(root, "pb")), { name: "y", engine: "engine-y" });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("DOMAIN: a baked domainDescriptor naming another domain does not change a project that has an entry", () => {
  const root = frameworkWith(
    JSON.stringify({
      domain: "y",
      domainDescriptor: { name: "y", engine: { name: "engine-y", projectFile: "package.json" } },
      projects: { a: { dir: "pa", domain: "x" } },
    }),
  );
  try {
    assert.deepEqual(domainOf(root, path.join(root, "pa")), { name: "x", engine: "engine-x" });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
