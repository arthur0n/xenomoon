// #248: the plugin's hook list names only hooks that exist (the read-dedup guard is gone), the
// forced-delete refusal names the allowed way, and caveman-forge carries the shell-form lines.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs"; // prettier-ignore
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { parseJSON } from "./json.js";
import { testTempDir } from "./test-temp-dir.js";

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

test("every forced recursive delete is refused, and the refusal names the allowed way", async () => {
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
  const outs = await Promise.all(forced.map((c) => guardOut(SHELL_GUARD, c)));
  forced.forEach((command, i) => {
    const reason = /** @type {Deny} */ (parseJSON(outs[i] ?? "")).hookSpecificOutput.permissionDecisionReason; // prettier-ignore
    assert.match(reason, /rm -r PATH/, command);
    assert.match(reason, /without -f/, command);
    assert.match(reason, /ask the human/, command);
  });
  assert.equal(await guardOut(SHELL_GUARD, "rm -r /tmp/alpha-app"), "");
});

// #264: the two destructive guards read a command the way the shell does. Every command below is
// only fed to the real guard scripts as text (the hook's JSON on stdin); none is run, every path is
// made up.
const GIT_GUARD = path.join(HOOKS_DIR, "block-destructive-git.sh");

/** What the guard prints on `command` (it must exit 0).
 * @param {string} guard @param {string} command @param {NodeJS.ProcessEnv} [env] @returns {Promise<string>} */
function guardOut(guard, command, env = process.env) {
  const payload = JSON.stringify({ tool_name: "Bash", tool_input: { command } });
  return new Promise((resolve, reject) => {
    const child = spawn(BASH, [guard], { env });
    let out = "";
    child.stdout.on("data", (d) => {
      out += String(d);
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) reject(new Error(`${guard} exited ${String(code)} on ${command}`));
      else resolve(out);
    });
    child.stdin.end(payload);
  });
}

/** The guard's decision on `command`: "deny", "ask", "allow", "none", or "no-reason" (empty reason).
 * @param {string} guard @param {string} command @param {NodeJS.ProcessEnv} [env] */
async function verdict(guard, command, env) {
  const out = await guardOut(guard, command, env);
  if (!out) return "none";
  const o = /** @type {{ hookSpecificOutput: { permissionDecision: string, permissionDecisionReason: string } }} */ (parseJSON(out)).hookSpecificOutput; // prettier-ignore
  return o.permissionDecisionReason ? o.permissionDecision : "no-reason";
}

/** The commands whose decision by `guard` is not `want`, judged side by side.
 * @param {string} guard @param {string[]} cmds @param {string} want @param {NodeJS.ProcessEnv} [env] */
async function off(guard, cmds, want, env) {
  const got = await Promise.all(cmds.map((c) => verdict(guard, c, env)));
  return cmds.filter((_, i) => got[i] !== want);
}

/** @param {string} tool @returns {string} its absolute path on PATH */
function onPath(tool) {
  const dir = (process.env.PATH ?? "").split(path.delimiter).find((d) => d && existsSync(path.join(d, tool))); // prettier-ignore
  assert.ok(dir, `${tool} is not on PATH`);
  return path.join(dir, tool);
}
const BASH = onPath("bash");

/** An env whose PATH holds only the tools the guards use, `with` among jq and node.
 * @param {string[]} withTools @returns {NodeJS.ProcessEnv} */
function envWith(withTools) {
  const bin = testTempDir("guard-bin-");
  for (const t of ["cat", "dirname", "head", "grep", "sed", ...withTools]) symlinkSync(onPath(t), path.join(bin, t)); // prettier-ignore
  return { HOME: process.env.HOME, PATH: bin };
}

/** One discarding git written as a single quoted word inside a harmless line. */
const BAD = "'git -C . reset --hard'";
/** The forms the guards missed before #264 (kinds A and B: git guard; C, D, E: shell guard). */
const MISSED_GIT = [
  "git -C . reset --hard",
  "git -C . restore --staged a.txt",
  "git -c core.x=y reset --hard",
  "git --git-dir=.git --work-tree=. checkout -- a.txt",
  "git --no-pager clean -fd",
  "/usr/bin/git -C . clean -fd",
  "rtk git -C . stash",
  "A=1 git -C . reset --hard",
  "xargs git -C . checkout --",
  "find . -exec git -C {} clean -fd \\;",
  "ssh host 'git -C . reset --hard'",
  "bash -c 'git -C . reset --hard'",
  'echo "$(git -C . reset --hard)"',
  "git switch -f main",
  "git switch --force main",
  "git -C . switch --discard-changes main",
];
const MISSED_SHELL = [
  "rm -r --force /tmp/alpha-app",
  "rm --force -R /tmp/alpha-app",
  "rm --recursive -f /tmp/alpha-app",
  "rm -f --recursive -v /tmp/alpha-app",
  "rm --rec -f /tmp/alpha-app",
  "echo x > /dev/disk9 2>/dev/null",
  "cat a.img 2>/dev/null > /dev/disk9",
  "tee /dev/disk9 < a.img",
  "cat a.img | tee /dev/disk9",
  "cp a.img /dev/disk9",
  "mv a.img /dev/disk9",
];
/** Forms refused before #264 (the old tests and each raw pattern, plain, behind a program, chained). */
const TODAY_GIT = ["git reset", "git reset --hard", "git checkout .", "git restore .", "git stash", "git stash pop", "git stash list", "git clean -fd", "rtk git reset --hard", "cd x && git reset --hard", "git status && git stash", "ssh host 'git reset --hard'", "echo x | sh -c 'git stash pop'", 'bash -c "git clean -fd"', "python x.py 'git reset --hard'", "git checkout -- a.txt; ls"]; // prettier-ignore
const TODAY_SHELL = ["rm -rf /tmp/alpha-app", "rm -fr /tmp/alpha-app", "rm -Rf /tmp/alpha-app", "rm -r -f /tmp/alpha-app", "rm --recursive --force /tmp/alpha-app", "rtk rm -rf /tmp/alpha-app", "rm -rF /tmp/alpha-app", "dd if=a.img of=/dev/disk9", "mkfs /dev/disk9", "mkfs.ext4 /dev/disk9", "shred a.txt", "truncate -s 0 a.txt", "echo x > /dev/disk9", "cat a.img >/dev/rdisk9", "ssh host 'dd if=a.img of=/dev/disk9'", "ssh host 'rm -rf /tmp/alpha-app'", "echo 'shred a.txt' | sh", "echo 'rm -rf /tmp/alpha-app' | sh", "x=1; rm -rf /tmp/alpha-app"]; // prettier-ignore
/** The dangerous words of both guards' raw patterns, as one text. */
const WORDS = "git reset --hard; git stash; rm -rf /tmp/alpha-app; dd if=a.img of=/dev/disk9; mkfs /dev/disk9; shred a.txt; truncate -s 0 a.txt; echo x > /dev/disk9"; // prettier-ignore
const Q = `'${WORDS}'`;
/** The plain forms (the only way out of the raw patterns), each with the words in quotes; and two
 * harmless device lines no pattern refuses. Each was refused before #264 and passes now. */
const TEXT = [
  `echo ${Q}`,
  `echo "${WORDS}"`,
  `printf ${Q}`,
  `grep -F ${Q} notes.txt`,
  `grep -inF --include=x.md "${WORDS}" -- notes.txt`,
  `git commit -m ${Q}`,
  `issuekit comment 5 --body ${Q}`,
  `rtk grep -F ${Q} notes.txt`,
  `rtk proxy echo ${Q}`,
  `rtk git commit -m ${Q}`,
  `rtk issuekit comment 5 --body ${Q}`,
  "tee /dev/stderr",
  "echo x > /dev/stderr 2>/dev/null",
];
/** The same words outside the plain forms, one row per kind: refused exactly as before #264 (each
 * line was refused by the raw patterns then, so this is also main parity for harmless text). */
const STILL_REFUSED = [
  `echo "$(echo ${Q})"`,
  `echo "\`echo ${Q}\`"`,
  `echo ${Q} | sh`,
  `eval ${Q}`,
  `echo ${Q} | xargs -0 sh -c`,
  `echo ${WORDS.replaceAll(";", "")}`,
  `echo 'git reset '"--hard; rm -rf /tmp/alpha-app; dd if=a.img of=/dev/disk9; mkfs /dev/disk9; shred a.txt; truncate -s 0 a.txt; echo x > /dev/disk9"`, // prettier-ignore
  `echo ${Q} > notes.txt`,
  `echo ${Q}; ls`,
  `printf -v x ${Q}`,
  `git log --grep ${Q}`,
  `cat <<'EOF'\n${WORDS}\nEOF`,
  // An option off the plain form's list: amend kind, file kind, reuse kind, hook skip, echo, issuekit.
  `git commit --amend -m ${Q}`,
  `git commit -F notes.txt -m ${Q}`,
  `git commit -c a=b -m ${Q}`,
  `git commit --no-verify -m ${Q}`,
  `echo -x ${Q}`,
  `issuekit attempt 5 --from-file notes.json --note ${Q}`,
];
/** Lines that must stay refused although their dangerous part is only a quoted word. */
const NOT_TEXT = [
  `git -c a=b log --grep ${BAD}`,
  `git -C . -c a=b log --grep ${BAD}`,
  `git --git-dir=.git log --grep ${BAD}`,
  `git --git-dir .git log --grep ${BAD}`,
  `git -P log --grep ${BAD}`,
  `git --exec-path=x log --grep ${BAD}`,
  `git -C. log --grep ${BAD}`,
  `rtk -v grep -F ${BAD} notes.txt`,
  `rtk proxy -v grep -F ${BAD} notes.txt`,
  `rtk proxy -- grep -F ${BAD} notes.txt`,
  `rtk proxy rtk grep -F ${BAD} notes.txt`,
  `proxy grep -F ${BAD} notes.txt`,
  `command grep -F ${BAD} notes.txt`,
  `git -C . grep -Oless ${BAD}`,
  `rtk proxy ${BAD}`,
  "rtk proxy git -C . reset --hard",
  `grep -F ${BAD} notes.txt | sh -c ${BAD}`,
  `grep -F ${BAD} notes.txt; git -C . reset --hard`,
  `ssh host ${BAD}`,
  // Not delivered: a program on the line could run the text.
  "grep -F 'git reset --hard' notes.txt; python x.py",
  "npm run x -- 'git reset --hard'",
];

test("every hook script parses", () => {
  const scripts = readdirSync(HOOKS_DIR).filter((f) => f.endsWith(".sh")).map((f) => path.join(HOOKS_DIR, f)); // prettier-ignore
  const r = spawnSync(BASH, ["-c", 'for f; do bash -n "$f" 2>&1 || echo "BAD $f"; done', "_", ...scripts], { encoding: "utf8" }); // prettier-ignore
  assert.equal(r.stdout, "");
  assert.ok(scripts.includes(GIT_GUARD) && scripts.includes(SHELL_GUARD));
});

test("the missed forms are refused by the right guard, and every form refused before still is", async () => {
  const got = await Promise.all([
    off(GIT_GUARD, [...MISSED_GIT, ...TODAY_GIT], "deny"),
    off(SHELL_GUARD, [...MISSED_SHELL, ...TODAY_SHELL], "deny"),
  ]);
  assert.deepEqual(got, [[], []]);
});

test("a plain text form passes both guards; the same words in any other form, options, wrappers and programs stay refused", async () => {
  // The same lines with a forced delete as the quoted word, for the shell guard.
  const notText = NOT_TEXT.filter((c) => c.includes(BAD)).map((c) => c.replaceAll(BAD, "'rm -rf /tmp/alpha-app'")); // prettier-ignore
  const got = await Promise.all([
    off(GIT_GUARD, TEXT, "none"),
    off(SHELL_GUARD, TEXT, "none"),
    off(GIT_GUARD, NOT_TEXT, "deny"),
    off(SHELL_GUARD, notText, "deny"),
    off(GIT_GUARD, STILL_REFUSED, "deny"),
    off(SHELL_GUARD, STILL_REFUSED, "deny"),
  ]);
  assert.deepEqual(got, [[], [], [], [], [], []]);
});

test("a device-write redirect inside a quoted substitution or an expanding here-document is refused (the last security review)", async () => {
  const write = "cat a.img > /dev/disk9";
  const cmds = [`echo "$(${write})"`, `echo "\`${write}\`"`, `cat <<X\n$(${write})\nX`];
  assert.deepEqual(await off(SHELL_GUARD, cmds, "deny"), []);
});

test("a git read with an unvetted option, ANSI-C quoting or a here-document opened in a parameter expansion is left to the raw patterns", async () => {
  const got = await Promise.all([
    off(GIT_GUARD, ["git -C . grep -iO'git reset --hard' notes.txt", "git -C . grep --ope='git reset --hard' notes.txt"], "deny"), // prettier-ignore
    off(GIT_GUARD, ["echo $'\\'' ; git reset --hard #'", "echo ${x:-a<<X}\ngit reset --hard"], "deny"), // prettier-ignore
    off(SHELL_GUARD, ["echo $'\\'' ; rm -rf /tmp/alpha-app #'", "echo ${x:-a<<X}\nrm -rf /tmp/alpha-app"], "deny"), // prettier-ignore
  ]);
  assert.deepEqual(got, [[], [], []]);
});

test("without jq node reads the command; without node the raw patterns alone; with neither each guard asks", async () => {
  const noJq = envWith(["node"]);
  const noNode = envWith(["jq"]);
  const neither = envWith([]);
  const got = await Promise.all([
    off(GIT_GUARD, ["git -C . reset --hard", "git reset --hard", "git stash list"], "deny", noJq),
    off(SHELL_GUARD, ["rm -r --force /tmp/alpha-app", "cp a.img /dev/disk9"], "deny", noJq),
    off(GIT_GUARD, ["grep -F 'git reset --hard' notes.txt"], "none", noJq),
    off(GIT_GUARD, ["git reset --hard", "grep -F 'git reset --hard' notes.txt"], "deny", noNode),
    off(GIT_GUARD, ["git -C . reset --hard"], "none", noNode),
    off(SHELL_GUARD, ["rm -rf /tmp/alpha-app", "echo x > /dev/disk9 2>/dev/null", "echo 'rm -rf x'"], "deny", noNode), // prettier-ignore
    off(GIT_GUARD, ["git status", "git reset --hard"], "ask", neither),
    off(SHELL_GUARD, ["ls", "rm -rf /tmp/alpha-app"], "ask", neither),
  ]);
  assert.deepEqual(got, [[], [], [], [], [], [], [], []]);
});

/** An env with jq and a stand-in `node` that runs `body` (exit 1, no output, or not the facts).
 * @param {string} body @returns {NodeJS.ProcessEnv} */
function envBrokenNode(body) {
  const env = envWith(["jq"]);
  const node = path.join(String(env.PATH), "node");
  writeFileSync(node, `#!${BASH}\n${body}\n`);
  chmodSync(node, 0o755);
  return env;
}

/** A reader answer with every field false and the line called text. */
const FACTS = '{"git":false,"del":false,"device":false,"text":true}';

test("node there but the reader fails: the raw patterns still refuse, every other line asks", async () => {
  // Exit 1, no output, not JSON, a wrong type, two records, a cut-off record.
  const bodies = ["exit 1", "exit 0", "echo nonsense", `echo '${FACTS.replace("false", '"no"')}'`, `echo '${FACTS}'; echo '${FACTS}'`, `echo '${FACTS.slice(0, -4)}'`]; // prettier-ignore
  const envs = bodies.map(envBrokenNode);
  const got = await Promise.all(
    envs.flatMap((env) => [
      off(GIT_GUARD, ["git reset --hard", "grep -F 'git reset --hard' notes.txt"], "deny", env),
      off(GIT_GUARD, ["git status", "git -C . reset --hard"], "ask", env),
      off(SHELL_GUARD, ["rm -rf /tmp/alpha-app", "echo x > /dev/disk9 2>/dev/null"], "deny", env),
      off(SHELL_GUARD, ["ls", "cp a.img /dev/disk9"], "ask", env),
    ]),
  );
  assert.deepEqual(got, Array(4 * bodies.length).fill([]));
});

test("a line that only prints text naming a device write passes; a real device write is refused", async () => {
  const quoted = "echo 'x > /dev/disk9 2>/dev/null'";
  const got = await Promise.all([
    off(SHELL_GUARD, [quoted, `grep -F ${quoted.slice(5)} notes.txt`], "none"),
    off(SHELL_GUARD, ["echo x > /dev/disk9 2>/dev/null", `${quoted} > /dev/disk9`], "deny"),
  ]);
  assert.deepEqual(got, [[], []]);
});

const SHELL_LINES = [
  "## Shell commands (macOS: zsh, BSD tools)",
  "- Quote a glob: `--include='*.js'`. List with `find DIR -name 'x*'`: in zsh a glob with no match stops the command.",
  '- A command in `$VAR` does not run in zsh. Use a function: `ik() { node <issuekit path> "$@"; }`. Nested quotes: put the script in a file.',
  "- Edit in place: macOS `sed -i '' 's/a/b/' FILE`, Linux `sed -i 's/a/b/' FILE`.",
  "- The git remote is usually `origin`. Another name: check `git remote -v` first.",
  "- `issuekit <verb> <N> --repo owner/name`: verb first, `--repo` when you are outside the project folder. To read an issue: `show`, not `view`.",
  "- Never force a delete (`-f`), never delete a worktree, unless a flow step says so. A folder with `-f` in its name is refused too: ask the human. A scratch folder you made: `rm -r PATH`.",
];

// #254: the per-step "write short" note is gone; the rule has one home, the skill every agent preloads.
test("the step-note hook and its hooks.json entry are gone; every agent preloads the terse rule", () => {
  assert.equal(existsSync(path.join(HOOKS_DIR, "caveman-reminder.sh")), false);
  assert.doesNotMatch(readFileSync(HOOKS_JSON, "utf8"), /caveman-reminder|"matcher": "\*"/);
  const agentsDir = path.join(PLUGIN, "agents");
  const agents = readdirSync(agentsDir).filter((f) => f.endsWith(".md"));
  assert.ok(agents.length > 0);
  for (const agent of agents) {
    const text = readFileSync(path.join(agentsDir, agent), "utf8");
    const frontmatter = text.split("\n---\n")[0] ?? "";
    assert.match(
      frontmatter,
      /^skills:([^\n]*[ ,]|[^\n]*(\n {2}- [^\n]*)*\n {2}- )caveman-forge(?=,|$)/m,
      agent,
    );
  }
});

test("caveman-forge holds the shell-form lines word for word", () => {
  const skill = readFileSync(SKILL, "utf8");
  const block = [SHELL_LINES[0], "", ...SHELL_LINES.slice(1)].join("\n");
  assert.ok(skill.includes(block));
});
