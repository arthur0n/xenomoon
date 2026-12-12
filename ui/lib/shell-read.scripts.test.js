// #170 slice 6: the reader lists each quoted-delimiter heredoc script in every text it runs (the
// lexer) and keeps every body the pre-#170 regex found (the line pass), so the spend check sees it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readShell, lexSegments } from "./shell-read.js";
import { readCommand } from "./consequential.read.js";

/** @param {string} cmd */
const scripts = (cmd) => readShell(cmd).scripts;
/** @param {string} cmd @param {string[]} intro @param {string} body */
const hasScript = (cmd, intro, body) =>
  scripts(cmd).some((s) => JSON.stringify(s) === JSON.stringify({ intro, body }));

test("F1: an interpreter heredoc inside a single-quoted eval payload is a script and spends", () => {
  for (const op of ['<<"EOF"', "<<\\EOF"]) {
    const cmd = `eval 'python3 ${op}\nimport requests\nrequests.post("https://api.openai.com/v1/x")\nEOF'`;
    assert.ok(hasScript(cmd, ["python3"], 'import requests\nrequests.post("https://api.openai.com/v1/x")'), op); // prettier-ignore
    assert.equal(readCommand(cmd).spend, true, op);
  }
});

test("`<<\\X`, `<<X\"\"` and `<<'END-1'` each give a script of their command", () => {
  assert.ok(hasScript("python3 <<\\X\nprint(1)\nX", ["python3"], "print(1)"));
  assert.ok(hasScript('python3 <<X""\nprint(1)\nX', ["python3"], "print(1)"));
  assert.ok(hasScript("python3 <<'END-1'\nprint(1)\nEND-1", ["python3"], "print(1)"));
});

test("a heredoc in single quotes as data of a non-shell command is no script, unless the old regex found it", () => {
  // `<<\X` there was never found: still not a script of echo, nor of python3, and no spend.
  const data = "echo 'python3 <<\\X\nhttps://api.openai.com/v1\nX'";
  assert.deepEqual(scripts(data), []);
  assert.equal(readCommand(data).spend, false);
  // `<<'X'` there was found by the regex: it stays, with the same intro (echo), so no spend.
  const old = "echo 'python3 <<\"X\"\nhttps://api.openai.com/v1\nX'";
  assert.ok(hasScript(old, ["echo", "python3 "], "https://api.openai.com/v1\nX'"));
  assert.equal(readCommand(old).spend, false);
});

test("`  EOF` does not end a `<<` body; `<<-` strips tabs and ends", () => {
  assert.ok(hasScript("python3 <<'EOF'\n  EOF\nimport x\nEOF", ["python3"], "  EOF\nimport x"));
  assert.ok(hasScript("python3 <<-'EOF'\n\tx\n\tEOF\necho done", ["python3"], "\tx"));
});

test("a heredoc in `$( )`, in `bash -c '…'` and in a body fed to a shell is listed with its command's argv", () => {
  const subst = "echo $(python3 -u <<'PY'\nimport x  # api.openai.com\nPY\n)";
  assert.ok(hasScript(subst, ["python3", "-u"], "import x  # api.openai.com"));
  assert.equal(readCommand(subst).spend, true);
  assert.ok(hasScript("bash -c 'node <<\"JS\"\nx()\nJS'", ["node"], "x()"));
  assert.ok(hasScript('echo "$(python3 <<\\PY\nx\nPY\n)"', ["python3"], "x"));
  assert.ok(hasScript("bash <<'SH'\npython3 <<\\PY\nx\nPY\nSH", ["python3"], "x"));
});

/** The pre-#170 `quotedHeredocs`, kept here as the oracle of the equivalence test only.
 * @param {string} cmd */
function oldQuotedHeredocs(cmd) {
  const lines = cmd.split("\n");
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    const m = /<<-?\s*(['"])([A-Za-z_][A-Za-z0-9_]*)\1/.exec(line);
    if (!m) continue;
    let j = i + 1;
    while (j < lines.length && (lines[j] ?? "").trim() !== m[2]) j++;
    const intro = lexSegments(line.split("<<")[0] ?? "").at(-1) ?? [];
    out.push({ intro, body: lines.slice(i + 1, j).join("\n") });
    i = Math.min(j, lines.length - 1);
  }
  return out;
}

test("every body the old regex found is still found, at least as long", () => {
  const inputs = [
    "python3 <<'EOF'\nimport requests\nrequests.post('https://api.openai.com/v1/x')\nEOF",
    "cat <<'EOF'\nhttps://api.openai.com/v1/x\nEOF",
    "python3 <<'EOF'\nimport openai\nEOF",
    "bash <<'EOF'\necho \"$(git commit -m fix)\"\nEOF",
    "mkdir -p h && cat > h/r.md <<'EOF'\n# Review\ncurl https://api.openai.com/v1\nEOF",
    "tee r.md <<'EOF'\npnpm eval:test\nEOF",
    "bash <<'EOF'\ncurl https://api.openai.com/v1\nEOF",
    "python3 <<'EOF'\nimport x  # api.openai.com\nEOF",
    "bash -c 'echo ok' <<'EOF'\ngit push origin main\nEOF",
    "cat <<'EOF'\ngit push\nEOF",
    'cat <<"E O"\ngit push\nE O\necho ok',
    "cat <<'EO\\\nF'\nx\nEOF\ngit push origin main\n",
    "python3 <<'EOF'\n  EOF\nimport x\nEOF",
    "python3 <<-'EOF'\n\tx\n\tEOF\necho done",
    "python3 <<'EOF'\nunterminated",
    "echo 'python3 <<\"X\"\nhttps://api.openai.com/v1\nX'",
    `eval 'python3 <<"EOF"\nrequests.post("https://api.openai.com")\nEOF'`,
    'cat <<"EOF"x\na\nEOFx\nb\nEOF',
    "a <<'A'; b <<'B'\none\nA\ntwo\nB",
    "python3 <<'EOF'",
  ];
  for (const cmd of inputs) {
    const now = scripts(cmd).map((s) => s.body);
    for (const old of oldQuotedHeredocs(cmd))
      assert.ok(
        now.some((b) => b.includes(old.body)),
        `${JSON.stringify(cmd)} lost ${JSON.stringify(old.body)}`,
      );
  }
});
