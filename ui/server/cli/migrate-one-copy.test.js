// migrate-one-copy (#146): a copy installed the old way (oldInstall below replays what the old
// installCapabilities copied, on a temp framework tree built from domains/webapp + plugin/library)
// is migrated to one framework copy.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { writeInstallOutput } from "../core/install-output.js";
import { migrateOneCopy } from "./migrate-one-copy.js";
import { checkRoots } from "../features/library/library-io.js";
import { execFileSync } from "node:child_process";
import { resolveProjectDomain } from "../core/project-domain.js";

/** Env without the caller's GIT_* (a hook run would point git at the real repo). */
const gitFreeEnv = Object.fromEntries(
  Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")),
);

const REPO = fileURLToPath(new URL("../../../", import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "migrate-one-copy-test-"));
after(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

const hook = (/** @type {string} */ name) => ({
  matcher: "Bash",
  hooks: [{ type: "command", command: `bash "\${CLAUDE_PLUGIN_ROOT}/hooks/${name}.sh"` }],
});
const CORE_HOOK = hook("core");
const PACK_HOOK = hook("pack");
const HAND_HOOK = hook("hand");

/** @param {string} file @param {unknown} data */
const writeJSON = (file, data) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2) + "\n");
};
/** @param {string} file @returns {unknown} */
const readJSON = (file) => /** @type {unknown} */ (JSON.parse(fs.readFileSync(file, "utf8")));

/** Every file under `src`, copied to `dst`; each written path pushed to `out`. A kind index CORE
 * already has is left alone, as the old installer merged it. @param {string} src @param {string} dst
 * @param {string[]} out */
function copyPack(src, dst, out) {
  for (const f of fs.readdirSync(src, { recursive: true, withFileTypes: true })) {
    if (!f.isFile()) continue;
    const to = path.join(dst, path.relative(src, path.join(f.parentPath, f.name)));
    if (f.name === "index.md" && fs.existsSync(to)) continue;
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(path.join(f.parentPath, f.name), to);
    out.push(to);
  }
}

/** What the old installCapabilities left in `plugin/`: pack agents/skills/library and hook
 * scripts copied, hooks.json merged, orchestrator.md copied, the generated files, the manifest
 * naming the pack, indexes rebuilt, the descriptor baked. @param {string} dir @param {string} pack */
function oldInstall(dir, pack) {
  const plugin = path.join(dir, "plugin");
  const src = path.join(dir, "domains", pack, "plugin");
  /** @type {string[]} */
  const written = [];
  for (const sub of ["agents", "skills", "library"])
    if (fs.existsSync(path.join(src, sub)))
      copyPack(path.join(src, sub), path.join(plugin, sub), written);
  for (const f of fs.readdirSync(path.join(src, "hooks")))
    if (f !== "hooks.json") {
      fs.copyFileSync(path.join(src, "hooks", f), path.join(plugin, "hooks", f));
      written.push(path.join(plugin, "hooks", f));
    }
  const hooksFile = path.join(plugin, "hooks", "hooks.json");
  const base = /** @type {{ hooks: Record<string, unknown[]> }} */ (readJSON(hooksFile));
  const add = /** @type {{ hooks: Record<string, unknown[]> }} */ (
    readJSON(path.join(src, "hooks", "hooks.json"))
  );
  for (const [ev, list] of Object.entries(add.hooks))
    base.hooks[ev] = [...(base.hooks[ev] ?? []), ...list];
  writeJSON(hooksFile, base);
  fs.copyFileSync(
    path.join(dir, "domains", pack, "orchestrator.md"),
    path.join(plugin, "orchestrator.md"),
  );
  written.push(path.join(plugin, "orchestrator.md"));
  for (const g of ["issuekit-path.generated", "framework-root.generated"]) {
    fs.writeFileSync(path.join(plugin, "hooks", g), `${dir}\n`);
    written.push(path.join(plugin, "hooks", g));
  }
  writeInstallOutput(plugin, written);
  const file = path.join(plugin, ".gitignore");
  const text = fs.readFileSync(file, "utf8");
  fs.writeFileSync(file, `# Files the '${pack}' pack install wrote into this tree.\n${text}`);
  checkRoots([path.join(plugin, "library")], true);
  const cfgFile = path.join(dir, ".xenomoon.json");
  writeJSON(cfgFile, {
    .../** @type {object} */ (readJSON(cfgFile)),
    domainDescriptor: { name: pack },
  });
}

let n = 0;
/** A framework tree with the webapp pack installed the old way. @returns {string} */
function installedCopy() {
  const dir = path.join(tmp, `fw-${n++}`);
  fs.cpSync(path.join(REPO, "domains", "webapp"), path.join(dir, "domains", "webapp"), {
    recursive: true,
  });
  fs.cpSync(path.join(REPO, "plugin", "library"), path.join(dir, "plugin", "library"), {
    recursive: true,
  });
  writeJSON(path.join(dir, "plugin", "hooks", "hooks.json"), {
    description: "core",
    hooks: { PreToolUse: [CORE_HOOK] },
  });
  writeJSON(path.join(dir, "domains", "webapp", "plugin", "hooks", "hooks.json"), {
    hooks: { PreToolUse: [PACK_HOOK], Stop: [PACK_HOOK] },
  });
  fs.writeFileSync(path.join(dir, "domains", "webapp", "plugin", "hooks", "pack.sh"), "exit 0\n");
  writeJSON(path.join(dir, ".xenomoon.json"), {
    domain: "webapp",
    projects: { a: { dir: "/a" }, b: { dir: "/b", domain: "expoapp" } },
  });
  oldInstall(dir, "webapp");
  const hooksFile = path.join(dir, "plugin", "hooks", "hooks.json");
  const merged = /** @type {{ hooks: { PreToolUse: unknown[] } }} */ (readJSON(hooksFile));
  merged.hooks.PreToolUse.push(HAND_HOOK);
  writeJSON(hooksFile, merged);
  return dir;
}

/** Every file under `dir`, relative path → content. @param {string} dir */
function snapshot(dir) {
  /** @type {Record<string, string>} */
  const out = {};
  for (const f of fs.readdirSync(dir, { recursive: true, withFileTypes: true }))
    if (f.isFile()) {
      const abs = path.join(f.parentPath, f.name);
      out[path.relative(dir, abs)] = fs.readFileSync(abs, "utf8");
    }
  return out;
}

test("pack copies go, generated files stay, hooks.json and the config are put back", () => {
  const dir = installedCopy();
  const plugin = path.join(dir, "plugin");
  assert.ok(fs.existsSync(path.join(plugin, "skills", "webapp-uat", "SKILL.md")));
  const r = migrateOneCopy({ frameworkDir: dir });
  assert.equal(r.pack, "webapp");
  for (const gone of [
    "skills/webapp-uat",
    "skills/domain-conventions",
    "orchestrator.md",
    "library/sources/skill-sources.md",
    "hooks/pack.sh",
  ])
    assert.ok(!fs.existsSync(path.join(plugin, gone)), gone);
  assert.deepEqual(r.setAside, []);
  assert.ok(r.removed.includes("orchestrator.md") && r.removed.includes("hooks/pack.sh"));
  for (const kept of ["hooks/framework-root.generated", "hooks/issuekit-path.generated"])
    assert.ok(fs.existsSync(path.join(plugin, kept)), kept);
  const manifest = fs.readFileSync(path.join(plugin, ".gitignore"), "utf8");
  assert.match(manifest, /^\/hooks\/issuekit-path\.generated$/m);
  assert.doesNotMatch(manifest, /skills\/webapp-uat|orchestrator\.md|skill-sources/);
  assert.deepEqual(readJSON(path.join(plugin, "hooks", "hooks.json")), {
    description: "core",
    hooks: { PreToolUse: [CORE_HOOK, HAND_HOOK] },
  });
  assert.equal(r.hookEntriesDropped, 2);
  assert.doesNotMatch(
    fs.readFileSync(path.join(plugin, "library", "sources", "index.md"), "utf8"),
    /skill-sources/,
  );
  assert.deepEqual(r.libraryErrors, []);
  assert.deepEqual(checkRoots([path.join(plugin, "library")], false).errors, []);
  const cfg = /** @type {Record<string, unknown>} */ (readJSON(path.join(dir, ".xenomoon.json")));
  assert.ok(!("domain" in cfg) && !("domainDescriptor" in cfg));
  assert.deepEqual(cfg.projects, {
    a: { dir: "/a", domain: "webapp" },
    b: { dir: "/b", domain: "expoapp" },
  });
  assert.deepEqual(r.config.projectsTagged, ["a"]);
  assert.equal(r.nothingToDo, false);
});

test("a local edit, or a copy whose pack source is gone, is set aside with its content", () => {
  const dir = installedCopy();
  const plugin = path.join(dir, "plugin");
  const edited = path.join(plugin, "skills", "domain-conventions", "SKILL.md");
  fs.appendFileSync(edited, "\nmy local rule\n");
  const text = fs.readFileSync(edited, "utf8");
  fs.rmSync(path.join(dir, "domains", "webapp", "plugin", "skills", "webapp-uat"), {
    recursive: true,
  });
  const uat = fs.readFileSync(path.join(plugin, "skills", "webapp-uat", "SKILL.md"), "utf8");
  const r = migrateOneCopy({ frameworkDir: dir });
  const migrated = path.join(plugin, ".xenomoon", "migrated", "skills");
  assert.equal(
    fs.readFileSync(path.join(migrated, "domain-conventions", "SKILL.md"), "utf8"),
    text,
  );
  assert.equal(fs.readFileSync(path.join(migrated, "webapp-uat", "SKILL.md"), "utf8"), uat);
  assert.ok(!fs.existsSync(edited));
  assert.deepEqual(r.setAside.sort(), [
    ".xenomoon/migrated/skills/domain-conventions/SKILL.md",
    ".xenomoon/migrated/skills/webapp-uat/SKILL.md",
  ]);
});

test("a second run changes nothing and says so", () => {
  const dir = installedCopy();
  migrateOneCopy({ frameworkDir: dir });
  const before = snapshot(dir);
  const r = migrateOneCopy({ frameworkDir: dir });
  assert.equal(r.nothingToDo, true);
  assert.deepEqual(snapshot(dir), before);
});

test("a copy that never had a pack installed is a no-op", () => {
  const dir = path.join(tmp, "trunk");
  fs.cpSync(path.join(REPO, "plugin", "library"), path.join(dir, "plugin", "library"), {
    recursive: true,
  });
  writeJSON(path.join(dir, "plugin", "hooks", "hooks.json"), { hooks: { Stop: [CORE_HOOK] } });
  const before = snapshot(dir);
  const r = migrateOneCopy({ frameworkDir: dir });
  assert.equal(r.pack, null);
  assert.equal(r.nothingToDo, true);
  assert.deepEqual(snapshot(dir), before);
});

test("an old single-project copy (root projectDir, no entry for it) still resolves its domain", () => {
  const dir = installedCopy();
  const project = path.join(dir, "old-project");
  fs.mkdirSync(project);
  writeJSON(path.join(dir, ".xenomoon.json"), {
    domain: "webapp",
    domainDescriptor: { name: "webapp" },
    projectDir: project,
  });
  const r = migrateOneCopy({ frameworkDir: dir });
  assert.equal(r.config.rootDomainKept, true);
  const cfg = /** @type {Record<string, unknown>} */ (readJSON(path.join(dir, ".xenomoon.json")));
  assert.equal(cfg.domain, "webapp");
  assert.ok(!("domainDescriptor" in cfg));
  const bound = resolveProjectDomain({ frameworkDir: dir, projectDir: project, env: {} });
  assert.equal(bound.name, "webapp");
  assert.equal(migrateOneCopy({ frameworkDir: dir }).nothingToDo, true);
});

test("with no manifest, untracked pack copies still go and a tracked file is never touched", () => {
  const dir = installedCopy();
  const plugin = path.join(dir, "plugin");
  fs.rmSync(path.join(plugin, ".gitignore"));
  const edited = path.join(plugin, "skills", "domain-conventions", "SKILL.md");
  fs.appendFileSync(edited, "\nmy local rule\n");
  const tracked = path.join(plugin, "skills", "webapp-uat", "SKILL.md");
  const trackedText = fs.readFileSync(tracked, "utf8");
  const git = (/** @type {string[]} */ ...a) =>
    execFileSync("git", ["-C", dir, ...a], { stdio: "ignore", env: gitFreeEnv });
  git("init", "-q");
  git("add", "plugin/skills/webapp-uat/SKILL.md", "plugin/hooks/hooks.json");
  const r = migrateOneCopy({ frameworkDir: dir });
  assert.equal(fs.readFileSync(tracked, "utf8"), trackedText);
  const pack = path.join(dir, "domains", "webapp", "plugin");
  for (const f of fs.readdirSync(pack, { recursive: true, withFileTypes: true })) {
    if (!f.isFile()) continue;
    const rel = path.relative(pack, path.join(f.parentPath, f.name));
    if (rel === path.join("skills", "webapp-uat", "SKILL.md") || rel.endsWith("hooks.json"))
      continue;
    const copy = path.join(plugin, rel);
    const seededKept = r.kept.some((k) => k.path === rel.split(path.sep).join("/"));
    assert.ok(!fs.existsSync(copy) || seededKept, `pack copy left: ${rel}`);
  }
  assert.ok(!fs.existsSync(path.join(plugin, "orchestrator.md")));
  assert.ok(r.setAside.includes(".xenomoon/migrated/skills/domain-conventions/SKILL.md"));
  assert.ok(r.removed.includes("orchestrator.md"));
  assert.equal(r.nothingToDo, false);
  assert.equal(migrateOneCopy({ frameworkDir: dir }).nothingToDo, true);
});

test("a manifest-listed file that git tracks is kept, identical to the pack or not", () => {
  const dir = installedCopy();
  const plugin = path.join(dir, "plugin");
  const tracked = path.join(plugin, "skills", "webapp-uat", "SKILL.md");
  const trackedText = fs.readFileSync(tracked, "utf8");
  const git = (/** @type {string[]} */ ...a) =>
    execFileSync("git", ["-C", dir, ...a], { stdio: "ignore", env: gitFreeEnv });
  git("init", "-q");
  git("add", "-f", "plugin/skills/webapp-uat/SKILL.md"); // -f: the manifest ignores it
  const r = migrateOneCopy({ frameworkDir: dir });
  assert.equal(fs.readFileSync(tracked, "utf8"), trackedText);
  assert.ok(r.kept.some((k) => k.path === "skills/webapp-uat/SKILL.md"));
  assert.ok(!r.removed.includes("skills/webapp-uat/SKILL.md"));
});
