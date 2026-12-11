// domain-resolver — the optional `browser` descriptor field ("chrome" is the only accepted value),
// and the real `framework` pack: it loads, drives no browser, and names nobody's repo or machine.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { availableDomains, loadDomain } from "./domain-resolver.js";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "domain-resolver-test-"));
after(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

/** A temp framework dir holding one scratch pack "p" whose domain.json is the minimal valid one
 *  plus `extra`. @param {string} id @param {Record<string, unknown>} extra @returns {string} */
function scratchFramework(id, extra) {
  const dir = path.join(tmp, id);
  fs.mkdirSync(path.join(dir, "domains/p"), { recursive: true });
  fs.writeFileSync(
    path.join(dir, "domains/p/domain.json"),
    JSON.stringify({
      engine: { name: "node", projectFile: "package.json" },
      inventory: { scenes: [], scripts: [".js"] },
      plugin: "domains/p/plugin",
      orchestrator: "domains/p/orchestrator.md",
      ...extra,
    }),
  );
  return dir;
}

test('the real web pack declares browser "chrome" through the real loader', () => {
  assert.equal(loadDomain("webapp").browser, "chrome");
});

test("a pack with no browser yields a descriptor with no browser key at all", () => {
  const real = loadDomain("expoapp");
  assert.equal(Object.hasOwn(real, "browser"), false);
  const scratch = loadDomain("p", scratchFramework("absent", {}));
  assert.equal(Object.hasOwn(scratch, "browser"), false);
});

test('a browser other than "chrome" is refused with an error naming the field', () => {
  const dir = scratchFramework("firefox", { browser: "firefox" });
  assert.throws(
    () => loadDomain("p", dir),
    (e) => {
      assert.ok(e instanceof Error);
      assert.equal(e.message, 'domain "p": domain.json missing/invalid fields: browser ("chrome")');
      return true;
    },
  );
});

test("the framework pack loads, is listed, drives no browser and writes nothing into the project", () => {
  assert.ok(availableDomains().includes("framework"));
  const d = loadDomain("framework");
  assert.equal(Object.hasOwn(d, "browser"), false);
  assert.equal(d.materializeIntoProject, false);
  assert.equal(d.starter, null);
  assert.equal(d.engine.projectFile, "package.json");
});

test("each framework pack command runs a script the repo's package.json has", () => {
  /** @type {unknown} */
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
  const { scripts } = /** @type {{ scripts: Record<string, string> }} */ (pkg);
  const commands = Object.values(loadDomain("framework").commands);
  assert.ok(commands.includes("npm run validate"), "the gate is one of the commands");
  for (const cmd of commands) {
    const script = /^npm (?:run (\S+)|(test))$/.exec(cmd);
    assert.ok(script, `"${cmd}" is not an npm script call`);
    assert.ok(Object.hasOwn(scripts, script[1] ?? script[2] ?? ""), `no script for "${cmd}"`);
  }
});

// The skill-scope drift check lives only as a script (top-level code), so it is spawned once.
test("the skill-scope check passes with the framework pack as the domain", () => {
  const run = spawnSync(process.execPath, [path.join(ROOT, "ui/server/cli/gen-skill-scope.js")], {
    cwd: ROOT,
    env: { ...process.env, XENOMOON_DOMAIN: "framework" },
    encoding: "utf8",
  });
  assert.equal(run.status, 0, run.stderr || run.stdout);
});

test("the framework pack names no repo, machine path or remote, and never runs framework-fix", () => {
  const d = loadDomain("framework");
  const files = [path.join("domains", "framework", "domain.json"), d.orchestrator];
  for (const rel of files) {
    const text = fs.readFileSync(path.join(ROOT, rel), "utf8");
    assert.doesNotMatch(text, /github\.com|\/Users\/|\/home\/|~\/|\borigin\b/, rel);
    assert.doesNotMatch(text, /framework-fix (?:start|submit)/, rel);
    // Every a/b token starts at a top folder of this repo; an owner/repo would not.
    for (const [token] of text.matchAll(/(?<![\w/.~-])(?:[\w.-]+\/)+[\w.-]+/g)) {
      const top = token.split("/")[0] ?? "";
      assert.ok(fs.existsSync(path.join(ROOT, top)), `${rel}: "${token}" is not a path here`);
    }
  }
});
