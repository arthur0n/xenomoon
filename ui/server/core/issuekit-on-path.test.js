// #202 D13: every agent runs `issuekit <verb>` by name. A plugin's `bin/` comes after the user's own
// PATH (code.claude.com/docs/en/plugins/components, "Executables"), so an older global copy would
// win; the SessionStart hook puts the plugin's `bin/` first in the file the CLI sources before
// every Bash command, a sub-agent's too.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs"; // prettier-ignore
import { join } from "node:path";
import { testTempDir } from "../../lib/test-temp-dir.js";
import { FRAMEWORK_PLUGIN_DIR, ISSUEKIT, getIssuekitBlock } from "./config.js";

/** The registered SessionStart commands, run as the CLI runs them. @param {string} [envFile] */
function startSession(envFile) {
  /** @type {unknown} */
  const parsed = JSON.parse(
    readFileSync(join(FRAMEWORK_PLUGIN_DIR, "hooks", "hooks.json"), "utf8"),
  );
  const cfg = /** @type {{ hooks: { SessionStart?: { hooks: { command: string }[] }[] } }} */ (
    parsed
  );
  const commands = (cfg.hooks.SessionStart ?? []).flatMap((e) => e.hooks.map((h) => h.command));
  assert.ok(commands.length > 0, "hooks.json registers a SessionStart hook");
  /** @type {Record<string, string | undefined>} */
  const env = { PATH: process.env.PATH, CLAUDE_PLUGIN_ROOT: FRAMEWORK_PLUGIN_DIR };
  if (envFile) env.CLAUDE_ENV_FILE = envFile;
  return commands.map((c) =>
    execFileSync("bash", ["-c", c], { env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }),
  );
}

test("after the session start `issuekit` runs this install's copy, also with an older one first on PATH", () => {
  const dir = testTempDir("xm-issuekit-on-path-");
  const old = join(dir, "old");
  mkdirSync(old);
  writeFileSync(join(old, "issuekit"), "#!/bin/sh\necho OLD COPY\n");
  chmodSync(join(old, "issuekit"), 0o755);
  const envFile = join(dir, "env.sh");
  writeFileSync(envFile, "export KEPT=1\n");
  startSession(envFile);
  const run = (/** @type {string} */ cmd) =>
    execFileSync("bash", ["-c", `. "$F"; ${cmd}`], {
      cwd: dir,
      env: { PATH: `${old}:${process.env.PATH}`, F: envFile },
      encoding: "utf8",
    });
  assert.equal(run("command -v issuekit").trim(), join(FRAMEWORK_PLUGIN_DIR, "bin", "issuekit"));
  assert.equal(run("echo $KEPT").trim(), "1", "what another hook wrote stays");
  const shipped = execFileSync("node", [ISSUEKIT, "--help"], { cwd: dir, encoding: "utf8" });
  assert.equal(run("issuekit --help"), shipped);
});

test("a session start without CLAUDE_ENV_FILE does nothing and does not fail", () => {
  assert.deepEqual(startSession().join(""), "");
});

test("the orchestrator is told the command is on every agent's PATH, and no path to paste", () => {
  assert.ok(existsSync(ISSUEKIT));
  const block = getIssuekitBlock();
  assert.match(block, /`issuekit` is on the PATH of every agent/);
  assert.doesNotMatch(block, /issuekit\.js|node /);
});

const BIN = join(FRAMEWORK_PLUGIN_DIR, "bin", "issuekit");
/** @param {string} file @param {string} [cwd] */
const help = (file, cwd) => spawnSync(file, ["--help"], { cwd, encoding: "utf8" });

/** A copied plugin folder: the command and, when given, the path the installer recorded.
 * @param {string} [recorded] @returns {string} the copied command */
function copiedPlugin(recorded) {
  const dir = testTempDir("xm-issuekit-copy-");
  mkdirSync(join(dir, "bin"));
  mkdirSync(join(dir, "hooks"));
  const bin = join(dir, "bin", "issuekit");
  copyFileSync(BIN, bin);
  chmodSync(bin, 0o755);
  if (recorded) writeFileSync(join(dir, "hooks", "issuekit-path.generated"), `${recorded}\n`);
  return bin;
}

test("the command finds the CLI in place, through symlinks and from a copied plugin folder", () => {
  const dir = testTempDir("xm-issuekit-links-");
  symlinkSync(FRAMEWORK_PLUGIN_DIR, join(dir, "plugin"));
  symlinkSync(BIN, join(dir, "issuekit"));
  symlinkSync("issuekit", join(dir, "relative"));
  const want = help(ISSUEKIT, dir).stdout;
  assert.match(want, /issuekit/);
  for (const file of [
    BIN,
    join(dir, "plugin", "bin", "issuekit"),
    join(dir, "issuekit"),
    join(dir, "relative"),
    copiedPlugin(ISSUEKIT),
  ]) {
    const r = help(file, dir);
    assert.equal(r.status, 0, `${file}: ${r.stderr}`);
    assert.equal(r.stdout, want, file);
  }
});

test("with no CLI to find the command says so in one line and fails", () => {
  for (const bin of [copiedPlugin(), copiedPlugin("/gone/issuekit.js")]) {
    const r = help(bin);
    assert.equal(r.status, 1);
    assert.equal(r.stdout, "");
    assert.match(r.stderr, /^issuekit: [^\n]*not found[^\n]*\n$/);
  }
});

test("full-gate (#337) finds its CLI in place, through a symlink and from a copied plugin folder", () => {
  const FG = join(FRAMEWORK_PLUGIN_DIR, "bin", "full-gate");
  const dir = testTempDir("xm-full-gate-bin-");
  symlinkSync(FG, join(dir, "full-gate"));
  mkdirSync(join(dir, "copy", "bin"), { recursive: true });
  mkdirSync(join(dir, "copy", "hooks"));
  copyFileSync(FG, join(dir, "copy", "bin", "full-gate"));
  writeFileSync(join(dir, "copy", "hooks", "issuekit-path.generated"), `${ISSUEKIT}\n`);
  for (const file of [FG, join(dir, "full-gate"), join(dir, "copy", "bin", "full-gate")]) {
    const r = spawnSync("bash", [file, "--help"], { cwd: dir, encoding: "utf8" });
    assert.equal(r.status, 0, `${file}: ${r.stderr}`);
    assert.equal(r.stdout, "usage: full-gate <the gate's command and its words>\n", file);
  }
  const lost = join(dir, "lost", "bin");
  mkdirSync(lost, { recursive: true });
  copyFileSync(FG, join(lost, "full-gate"));
  const r = spawnSync("bash", [join(lost, "full-gate"), "--help"], { encoding: "utf8" });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /^full-gate: [^\n]*not found[^\n]*\n$/);
});

test("the note on a refusal says to run it by name, with the path as fallback", () => {
  const note = execFileSync(
    "bash",
    ["-c", '. "$CLAUDE_PLUGIN_ROOT/hooks/issuekit-path.sh"; issuekit_note'],
    {
      env: { PATH: process.env.PATH, CLAUDE_PLUGIN_ROOT: FRAMEWORK_PLUGIN_DIR },
      encoding: "utf8",
    },
  );
  assert.match(note, /Run `issuekit` by name, or by its path: `node '.*issuekit\.js'`/);
  assert.doesNotMatch(note, /older/);
});
