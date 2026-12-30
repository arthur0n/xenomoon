// The lines of the health check (#343): "?" never fails, --read-only writes nothing, and each line
// says what it looked at. Every outside read and write is injected; temp folders only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs"; // prettier-ignore
import path from "node:path";
import { testTempDir } from "../../lib/test-temp-dir.js";
import { loadWorkspace } from "../../lib/workspace.js";
import { readOnlyFlag, markOf, nodeMeets, nodeRow, printRows, projectPresentRow, unchecked } from "./doctor-row.js"; // prettier-ignore
import { ghRow, integrationRow, promotionsLine, registryRow, scaffoldRow } from "./doctor-tools.js"; // prettier-ignore
import { runDoctor } from "./doctor-checks.run.js";
import { checkHermes, hermesWarnings } from "../integrations/hermes/hermes-check.js";
import { checkKimi } from "../integrations/kimi/kimi-check.js";

/** @param {string} root @param {Record<string, string>} files */
function tree(root, files) {
  for (const [f, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
    writeFileSync(path.join(root, f), text);
  }
}

/** Every file and folder under `root` with its size and time. @param {string} root @returns {string[]} */
function snapshot(root) {
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .map((e) => path.join(e.parentPath, e.name))
    .map((p) => `${p} ${statSync(p).size} ${statSync(p).mtimeMs}`)
    .sort();
}

test('"?" could not check never fails the check; a hard fail does', () => {
  const lines = /** @type {string[]} */ ([]);
  const q = unchecked("the thing", "why");
  assert.equal(markOf(q), "?");
  assert.equal(q.label, "could not check the thing: why");
  assert.equal(
    printRows([{ ...q, hard: true }], (l) => lines.push(l)),
    0,
  );
  assert.equal(
    printRows([{ ok: false, hard: true, label: "x" }], (l) => lines.push(l)),
    1,
  );
  assert.deepEqual(lines, ["  ? could not check the thing: why", "  ✗ x"]);
});

test("the read-only option: --read-only and --read-only=true; any other form is refused", () => {
  assert.deepEqual(readOnlyFlag(["--read-only"], {}), { readOnly: true });
  assert.deepEqual(readOnlyFlag(["x", "--read-only=true"], {}), { readOnly: true });
  assert.deepEqual(readOnlyFlag(["--project=a"], {}), { readOnly: false });
  for (const bad of ["--read-only=false", "--read-only=1", "--readonly", "--read_only"]) {
    const r = readOnlyFlag([bad], {});
    assert.ok("refuse" in r, bad);
    assert.match(r.refuse, /write --read-only for a run that writes nothing/);
  }
});

test("the read-only option: `npm run doctor <folder> --read-only` without `--` reaches doctor only as npm_config_read_only, and counts", () => {
  assert.deepEqual(readOnlyFlag(["/w/alpha-app"], { npm_config_read_only: "true" }), { readOnly: true }); // prettier-ignore
  const r = readOnlyFlag(["/w/alpha-app"], { npm_config_read_only: "false" });
  assert.ok("refuse" in r && /write --read-only/.test(r.refuse));
});

test("the read-only option: npm passes --read-only=false as an empty npm_config_read_only, which is refused; only an absent one is not asked", () => {
  const r = readOnlyFlag(["/w/alpha-app"], { npm_config_read_only: "" });
  assert.ok("refuse" in r, "an empty variable is npm's false");
  assert.match(r.refuse, /"--read-only=false" is not an option/);
  assert.deepEqual(readOnlyFlag(["/w/alpha-app"], {}), { readOnly: false });
});

test("project present: the hub's rule, so a project of several repos passes; a broken list says so", () => {
  const dir = testTempDir("dr-present-");
  assert.equal(projectPresentRow(dir, "package.json", loadWorkspace).ok, false);
  tree(dir, { ".xenomoon/workspace.json": JSON.stringify({ version: 1, repos: [{ name: "x", path: "x" }] }) }); // prettier-ignore
  mkdirSync(path.join(dir, "x", ".git"), { recursive: true });
  const multi = projectPresentRow(dir, "package.json", loadWorkspace);
  assert.equal(multi.ok, true, multi.label);
  writeFileSync(path.join(dir, ".xenomoon", "workspace.json"), "{ nope");
  assert.match(projectPresentRow(dir, "package.json", loadWorkspace).label, /is broken/);
});

test("node: each full range counts, not the major only", () => {
  assert.equal(nodeMeets("24.1.0", ">=24.3"), false);
  assert.equal(nodeMeets("24.3.0", ">=24.3 <26"), true);
  assert.equal(nodeMeets("26.0.0", ">=24 <26"), false);
  assert.equal(nodeMeets("22.9.0", "^20 || ^22"), true);
  assert.equal(nodeMeets("24.0.0", "lts"), null);
  const row = nodeRow("24.1.0", [{ where: "the framework", range: ">=24" }, { where: "x", range: ">=24.3" }]); // prettier-ignore
  assert.equal(row.ok, false);
  assert.match(row.label, /does not meet x \(>=24\.3\)/);
  assert.equal(nodeRow("24.1.0", [{ where: "x", range: "lts" }]).unknown, true);
});

test("GitHub: gh's own JSON answer against the project's account; an older gh is could-not-check", () => {
  const hosts = (/** @type {string} */ login) => ({ status: 0, stdout: JSON.stringify({ hosts: { "github.com": [{ state: "success", active: true, login }] } }), stderr: "" }); // prettier-ignore
  assert.equal(ghRow(hosts("acme"), { user: "acme" }).ok, true);
  const other = ghRow(hosts("someone"), { user: "acme" });
  assert.equal(other.ok, false);
  assert.match(other.label, /no working login for acme, the project's account/);
  assert.match(ghRow(hosts("someone"), { user: null }).label, /logged in as someone \(the project names no account\)/); // prettier-ignore
  const old = ghRow({ status: 1, stdout: "", stderr: "unknown flag: --json" }, { user: "acme" });
  assert.equal(old.unknown, true);
  assert.match(old.label, /older than 2\.82/);
  assert.equal(ghRow({ status: null, stdout: "", stderr: "", missing: true }, { user: null }).ok, false); // prettier-ignore
});

test("helpers: own warnings show, a read-only gap is could-not-check, not-ready stays", () => {
  const hermes = { id: "hermes", label: "Hermes" };
  const warned = integrationRow(
    hermes,
    { ok: true },
    hermesWarnings({ tools: ["web", "terminal"] }),
  );
  assert.equal(warned.ok, false);
  assert.match(warned.label, /MACHINE ACCESS ENABLED: terminal/);
  assert.match(integrationRow({ id: "codex", label: "Codex" }, { ok: true, verbDrift: "drift!" }).label, /drift!/); // prettier-ignore
  const gap = integrationRow(hermes, { ok: true, unchecked: ["the Nous login (why)"] });
  assert.equal(gap.unknown, true);
  assert.match(integrationRow(hermes, { ok: false, error: "down" }).label, /NOT ready — down/);
});

test("Hermes and Kimi in read-only start no program: the login is could-not-check", async () => {
  /** @type {typeof globalThis.fetch} */
  const fakeFetch = async (url) => {
    const models = typeof url === "string" && url.endsWith("/v1/models");
    return new Response(models ? JSON.stringify({ data: [{ id: "m" }] }) : "{}", { status: models ? 200 : 404 }); // prettier-ignore
  };
  let logins = 0;
  const loginState = async () => {
    logins += 1;
    return /** @type {const} */ ({ state: "logged in", message: "", command: "" });
  };
  const deps = { fetch: fakeFetch, loginState, readOnly: true };
  const v = await checkHermes({ apiUrl: "http://example.invalid:1", apiKey: "k" }, 1000, deps);
  assert.equal(v.ok, true, "a remote gateway: no login to read");
  const local = await checkHermes({ apiUrl: "http://127.0.0.1:1", apiKey: "k", profile: "p" }, 1000, deps); // prettier-ignore
  assert.equal(logins, 0);
  assert.match((local.unchecked ?? []).join(" "), /the Nous login/);
  let probes = 0;
  const k = await checkKimi(10, { readVersion: () => ({ status: 0, version: "1", text: "" }), probe: async () => { probes += 1; return { acpOk: true, authOk: true }; }, readOnly: true }); // prettier-ignore
  assert.equal(probes, 0);
  assert.match((k.unchecked ?? []).join(" "), /Kimi login/);
});

test("approved lessons: no 'reject them', and the command names the project folder", () => {
  const line = promotionsLine({ requested: 1, appliable: 1, dead: 1, projectDir: "/w/alpha-app" }) ?? ""; // prettier-ignore
  assert.match(line, /npm run promote -- --pending '?\/w\/alpha-app'?/);
  assert.doesNotMatch(line, /reject/);
  assert.equal(promotionsLine({ requested: 0, appliable: 0, dead: 0, projectDir: "/w" }), null);
});

test("install list and scaffolds: a failed write says so; read-only writes nothing", () => {
  assert.match(registryRow({ readOnly: false, register: () => false, count: () => 2 }).label, /NOT registered/); // prettier-ignore
  assert.equal(registryRow({ readOnly: false, register: () => true, count: () => 1 }).ok, true);
  const fail = () => {
    throw new Error("a write in a read-only run");
  };
  assert.equal(registryRow({ readOnly: true, register: fail, count: () => 0 }).unknown, true);
  assert.equal(scaffoldRow({ readOnly: true, ensure: fail, missing: () => ["a"] }).unknown, true);
  assert.equal(scaffoldRow({ readOnly: true, ensure: fail, missing: () => [] }).ok, true);
});

/** A framework, its plugin and a project in one temp tree. */
function fixture() {
  const root = testTempDir("dr-run-");
  tree(root, {
    "fw/package.json": JSON.stringify({ name: "xenomoon", engines: { node: ">=24" } }),
    "fw/plugin/.claude-plugin/plugin.json": "{}",
    "fw/plugin/agents/a.md": "x",
    "fw/plugin/skills/s/SKILL.md": "x",
    "fw/plugin/skills/not-a-skill/notes.md": "x",
    "fw/ui/server/cli/issuekit.js": "",
    "alpha-app/package.json": JSON.stringify({ engines: { node: ">=24" } }),
    "alpha-app/.issuekit.json": "{}",
  });
  const fw = path.join(root, "fw");
  return {
    root,
    ctx: {
      projectDir: path.join(root, "alpha-app"),
      frameworkDir: fw,
      frameworkPluginDir: path.join(fw, "plugin"),
      domainPluginDir: path.join(fw, "domains", "framework", "plugin"),
      domain: { name: "framework", label: "Framework", populated: true, materializeIntoProject: false }, // prettier-ignore
      projectFile: "package.json",
      resAssetMount: "x-shared-assets",
      issuekit: path.join(fw, "ui", "server", "cli", "issuekit.js"),
      readOnly: true,
      nodeVersion: "24.1.0",
    },
  };
}

test("--read-only: no write function is called and no file changes; the removed lines are gone", async () => {
  const { root, ctx } = fixture();
  const before = snapshot(root);
  /** @type {string[]} */
  const writes = [];
  /** @type {unknown[]} */
  const helperOpts = [];
  const write = (/** @type {string} */ what) => () => {
    writes.push(what);
    throw new Error(`${what} in a read-only run`);
  };
  const deps = {
    prepare: write("prepare"),
    ensureLibrary: write("ensureLibrary"),
    register: write("register"),
    readRegistry: (/** @type {{ repair: boolean }} */ o) => (helperOpts.push(o), {}),
    run: (/** @type {string} */ cmd) => (cmd === "gh" ? { status: 0, stdout: JSON.stringify({ hosts: { "github.com": [{ state: "success", active: true, login: "acme" }] } }), stderr: "" } : { status: 1, stdout: "", stderr: "" }), // prettier-ignore
    resolveCommand: () => null,
    agents: [{ id: "kimi", label: "Kimi", publicConfig: () => ({ enabled: true }), check: (/** @type {unknown} */ _b, /** @type {unknown} */ o) => (helperOpts.push(o), { ok: false, unchecked: ["x"] }) }], // prettier-ignore
    hookRows: async () => [],
    hooksOff: () => null,
    testFindings: () => ({ uncapped: [], unknown: [] }),
    promotions: () => ({ requested: 0, approved: 0, appliable: 0 }),
    orphanLines: () => [],
    githubAccount: () => ({ user: "acme" }),
    loadWorkspace,
  };
  const { rows } = await runDoctor(ctx, deps);
  assert.deepEqual(writes, []);
  assert.deepEqual(snapshot(root), before);
  assert.deepEqual(helperOpts, [{ readOnly: true }, { repair: false }]);
  const text = rows.map((r) => r.label).join("\n");
  assert.doesNotMatch(text, /write-grants|package scripts|toolchain/);
  assert.match(text, /plugin capabilities \(1 agents, 1 skills; the framework pack has no plugin folder\)/); // prettier-ignore
  assert.match(text, /could not check the install registration/);
  assert.match(text, /gh logged in as acme, the project's account/);
  assert.equal(rows.filter((r) => !r.ok && r.hard).length, 0, text);
  ctx.readOnly = false;
  /** @type {string[]} */
  const made = [];
  const normal = { ...deps, prepare: () => made.push("prepare"), ensureLibrary: () => (made.push("ensure"), []), register: () => (made.push("register"), true) }; // prettier-ignore
  await runDoctor(ctx, normal);
  assert.deepEqual(
    made,
    ["prepare", "ensure", "register"],
    "without the option all works as today",
  );
  assert.equal(readFileSync(path.join(root, "alpha-app", ".issuekit.json"), "utf8"), "{}");
});

test("node: the range of each workspace and first-level subfolder package counts, named by its folder; node_modules never", async () => {
  const { root, ctx } = fixture();
  tree(root, {
    "alpha-app/package.json": JSON.stringify({ engines: { node: ">=24" }, workspaces: ["packages/*"] }), // prettier-ignore
    "alpha-app/packages/api/package.json": JSON.stringify({ engines: { node: ">=22 <23" } }),
    "alpha-app/site/package.json": JSON.stringify({ engines: { node: "^20" } }),
    "alpha-app/node_modules/dep/package.json": JSON.stringify({ engines: { node: "^18" } }),
    "alpha-app/node_modules/package.json": JSON.stringify({ engines: { node: "^16" } }),
  });
  const node = await nodeLineOf(ctx);
  assert.equal(node?.ok, false, node?.label);
  assert.match(node?.label ?? "", /does not meet .*packages\/api \(>=22 <23\)/);
  assert.match(node?.label ?? "", /does not meet .*site \(\^20\)/);
  assert.doesNotMatch(node?.label ?? "", /\^18|\^16/);
});

test("node: a `dir/**` workspaces entry finds a package deeper than one level", async () => {
  const { root, ctx } = fixture();
  tree(root, {
    "alpha-app/package.json": JSON.stringify({ engines: { node: ">=24" }, workspaces: ["packages/**"] }), // prettier-ignore
    "alpha-app/packages/group/api/package.json": JSON.stringify({ engines: { node: "^20" } }),
    "alpha-app/packages/a/b/c/d/package.json": JSON.stringify({ engines: { node: "^18" } }),
    "alpha-app/packages/e/f/g/h/i/package.json": JSON.stringify({ engines: { node: "^16" } }),
  });
  const node = await nodeLineOf(ctx);
  assert.equal(node?.ok, false, node?.label);
  assert.match(node?.label ?? "", /does not meet .*packages\/group\/api \(\^20\)/);
  assert.match(node?.label ?? "", /packages\/a\/b\/c\/d \(\^18\)/, "four levels deep counts");
  assert.doesNotMatch(node?.label ?? "", /\^16/, "five levels deep does not");
});

test("node: a workspace or subfolder that is a link to a folder outside the project is never read", async () => {
  const { root, ctx } = fixture();
  const outside = testTempDir("dr-outside-");
  tree(outside, { "api/package.json": JSON.stringify({ engines: { node: "^20" } }) });
  tree(root, { "alpha-app/package.json": JSON.stringify({ engines: { node: ">=24" }, workspaces: ["packages/**", "packages/*", "packages/api"] }) }); // prettier-ignore
  symlinkSync(outside, path.join(root, "alpha-app", "packages"));
  symlinkSync(path.join(outside, "api"), path.join(root, "alpha-app", "linked"));
  const node = await nodeLineOf(ctx);
  assert.equal(node?.ok, true, node?.label);
  assert.doesNotMatch(node?.label ?? "", /\^20/);
});

/** The Node line of a full run with no outside effects.
 * @param {ReturnType<typeof fixture>["ctx"]} ctx */
async function nodeLineOf(ctx) {
  const deps = {
    prepare: () => {},
    ensureLibrary: () => [],
    register: () => true,
    readRegistry: () => ({}),
    run: () => ({ status: 1, stdout: "", stderr: "" }),
    resolveCommand: () => null,
    agents: [],
    hookRows: async () => [],
    hooksOff: () => null,
    testFindings: () => ({ uncapped: [], unknown: [] }),
    promotions: () => ({ requested: 0, approved: 0, appliable: 0 }),
    orphanLines: () => [],
    githubAccount: () => ({ user: null }),
    loadWorkspace,
  };
  const { rows } = await runDoctor(ctx, deps);
  return rows.find((r) => r.label.startsWith("node "));
}
