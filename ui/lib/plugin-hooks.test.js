// #248: the plugin's hook list names only hooks that exist (the read-dedup guard is gone), the
// forced-delete refusal names the allowed way, and caveman-forge carries the shell-form lines.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { parseJSON } from "./json.js";

const PLUGIN = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "plugin");
const HOOKS_DIR = path.join(PLUGIN, "hooks");
const HOOKS_JSON = path.join(HOOKS_DIR, "hooks.json");
const SHELL_GUARD = path.join(HOOKS_DIR, "block-destructive-shell.sh");
const SKILL = path.join(PLUGIN, "skills", "caveman-forge", "SKILL.md");

/** @typedef {{ description: string, hooks: Record<string, { hooks: { command: string }[] }[]> }} HooksFile */
/** @typedef {{ hookSpecificOutput: { permissionDecisionReason: string } }} Deny */

/** @returns {HooksFile} */
function hooksFile() {
  return /** @type {HooksFile} */ (parseJSON(readFileSync(HOOKS_JSON, "utf8")));
}

test("hooks.json parses and every hook it names exists on disk; the read-dedup guard is gone", () => {
  const file = hooksFile();
  const commands = Object.values(file.hooks).flatMap((groups) =>
    groups.flatMap((g) => g.hooks.map((h) => h.command)),
  );
  assert.ok(commands.length > 0);
  for (const command of commands) {
    const m = /\$\{CLAUDE_PLUGIN_ROOT\}\/hooks\/([^"]+)"/.exec(command);
    const file = m?.[1];
    assert.ok(file, `unexpected hook command: ${command}`);
    assert.ok(existsSync(path.join(HOOKS_DIR, file)), `hook file missing: ${file}`);
  }
  assert.equal(existsSync(path.join(HOOKS_DIR, "read-dedup.sh")), false);
  assert.doesNotMatch(readFileSync(HOOKS_JSON, "utf8"), /read-dedup/);
});

/** @param {string} command */
function runShellGuard(command) {
  const r = spawnSync("bash", [SHELL_GUARD], {
    input: JSON.stringify({ tool_name: "Bash", tool_input: { command } }),
    encoding: "utf8",
  });
  assert.equal(r.status, 0);
  return r.stdout;
}

test("every forced recursive delete is refused, and the refusal names the allowed way", () => {
  const forced = [
    "rm -rf /tmp/alpha-app",
    "rm -fr /tmp/alpha-app",
    "rm -Rf /tmp/alpha-app",
    "rm -r -f /tmp/alpha-app",
    "rm -f -r /tmp/alpha-app",
    "rm --recursive --force /tmp/alpha-app",
    "rm --force --recursive /tmp/alpha-app",
    "rtk rm -rf /tmp/alpha-app",
  ];
  for (const command of forced) {
    const out = runShellGuard(command);
    const reason = /** @type {Deny} */ (parseJSON(out)).hookSpecificOutput.permissionDecisionReason;
    assert.match(reason, /rm -r PATH/, command);
    assert.match(reason, /without -f/, command);
    assert.match(reason, /ask the human/, command);
  }
  assert.equal(runShellGuard("rm -r /tmp/alpha-app"), "");
});

const SHELL_LINES = [
  "## Shell commands (macOS: zsh, BSD tools)",
  "- Quote a glob: `--include='*.js'`. List with `find DIR -name 'x*'`: in zsh a glob with no match stops the command.",
  '- A command in `$VAR` does not run in zsh. Use a function: `ik() { node <issuekit path> "$@"; }`. Nested quotes: put the script in a file.',
  "- Edit in place: macOS `sed -i '' 's/a/b/' FILE`, Linux `sed -i 's/a/b/' FILE`.",
  "- The git remote is usually `origin`. Another name: check `git remote -v` first.",
  "- `issuekit <verb> <N> --repo owner/name`: verb first, `--repo` when you are outside the project folder. To read an issue: `show`, not `view`.",
  "- Never force a delete (`-f`), never delete a worktree. A folder with `-f` in its name is refused too: ask the human. A scratch folder you made: `rm -r PATH`.",
];

// #254: the per-step "write short" note is gone; the rule stays at the start of every agent prompt.
test("the step-note hook and its hooks.json entry are gone; every agent keeps the terse rule", () => {
  assert.equal(existsSync(path.join(HOOKS_DIR, "caveman-reminder.sh")), false);
  assert.doesNotMatch(readFileSync(HOOKS_JSON, "utf8"), /caveman-reminder|"matcher": "\*"/);
  const agentsDir = path.join(PLUGIN, "agents");
  const agents = readdirSync(agentsDir).filter((f) => f.endsWith(".md"));
  assert.ok(agents.length > 0);
  for (const agent of agents) {
    const text = readFileSync(path.join(agentsDir, agent), "utf8");
    assert.match(text, /\*\*Terse output — house style, from your first line\.\*\*/, agent);
  }
});

test("caveman-forge holds the shell-form lines word for word", () => {
  const skill = readFileSync(SKILL, "utf8");
  const block = [SHELL_LINES[0], "", ...SHELL_LINES.slice(1)].join("\n");
  assert.ok(skill.includes(block));
});
