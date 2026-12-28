// weekly-health.js (#203, #258): the checks that read files as text: the script's own source and
// the workflow template a webapp project gets. Moved out of weekly-health.test.js (eslint max-lines).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { reportText } from "./weekly-health.js";

/** A report with one finding on `file` and alerts that are `alerts`.
 * @param {string} file @param {import("./weekly-health.js").ReportInput["alerts"]} alerts */
function oneReport(file, alerts = { counts: {}, total: 0, numbers: [] }) {
  const f = { severity: "high", kind: "xss", file, inGit: true, func: "", line: 3 };
  return reportText({
    repo: "owner/name",
    sha: "a".repeat(40),
    date: "2026-12-21",
    ownerOk: true,
    alerts,
    packages: [],
    review: { ok: true, reason: "", opened: 1, codeFiles: 1, findings: [] },
    findings: [{ ...f, title: "t", why: "w", fix: "x" }],
  });
}

test("report: a file path with ( ) * ! ' gives a link to the real file; its label is a fixed word", () => {
  const text = oneReport("src/1) intro.js");
  const blob = `https://github.com/owner/name/blob/${"a".repeat(40)}`;
  assert.match(
    text,
    new RegExp(
      `^### 1\\. high · xss · \\[open the file\\]\\(${blob}/src/1%29%20intro\\.js#L3\\)$`,
      "m",
    ),
  );
  const odd = oneReport("src/a)*owned*!'(.js");
  const heading = odd.split("\n").find((l) => l.startsWith("### 1.")) ?? "";
  assert.equal(
    heading,
    `### 1. high · xss · [open the file](${blob}/src/a%29%2Aowned%2A%21%27%28.js#L3)`,
  );
  assert.match(odd, /^file: src\/a\)\*owned\*!'\(\.js:3$/m);
});

test("report: a thrown alert-fetch error stays inside a cleaned fence", () => {
  const error = "failed: x\n\n```\n\n@someone ![x](https://evil.test/leak)\n\n";
  const text = oneReport("src/a.js", { error });
  const outside = text.replace(/```text\n[\s\S]*?\n```/g, "");
  assert.doesNotMatch(outside, /@someone|evil\.test|```/);
  assert.match(
    text,
    /^Failed:\n```text\nfailed: x +@someone !\[x\]\(https:\/\/evil\.test\/leak\)/m,
  );
});

test("process, console and the timers come from node: imports, no global comment; only node: built-ins", () => {
  const src = readFileSync(path.join(import.meta.dirname, "weekly-health.js"), "utf8");
  assert.match(src, /^import console from "node:console";$/m);
  assert.match(src, /^import process from "node:process";$/m);
  assert.match(src, /^import \{ clearTimeout, setTimeout \} from "node:timers";$/m);
  assert.doesNotMatch(src, /\/\*\s*global\s/);
  const specs = [...src.matchAll(/^import\s[^;]*?from\s+"([^"]+)"/gm)].map((m) => m[1]);
  assert.ok(specs.length > 0);
  for (const s of specs) assert.match(String(s), /^node:/);
  assert.doesNotMatch(src, /\bimport\(|\brequire\(/);
});

test("the workflow: review job read-only with only the Claude secret, report job after it, same commit, no kept credentials", () => {
  const wf = readFileSync(
    path.join(
      import.meta.dirname,
      "..",
      "..",
      "..",
      "domains",
      "webapp",
      "templates",
      "weekly-health.yml",
    ),
    "utf8",
  );
  const [, review = "", report = ""] = wf.split(/^ {2}(?:review|report):\n/m);
  assert.match(wf, /^permissions: \{\}$/m);
  assert.match(review, /timeout-minutes: 50\n {4}permissions:\n {6}contents: read\n {4}outputs:/);
  assert.deepEqual(
    [...review.matchAll(/secrets\.(\w+)/g)].map((m) => m[1]),
    ["CLAUDE_CODE_OAUTH_TOKEN"],
  );
  assert.match(review, /npm install --global @anthropic-ai\/claude-code@2\.1\.356\n/);
  assert.match(report, /needs: review\n {4}if: \$\{\{ !cancelled\(\) \}\}/);
  assert.match(
    report,
    /timeout-minutes: 20\n {4}permissions:\n {6}contents: read\n {6}issues: write\n {6}vulnerability-alerts: read\n {4}steps:/,
  );
  assert.doesNotMatch(report, /secrets\./);
  for (const job of [review, report]) {
    assert.match(job, /ref: \$\{\{ github\.sha \}\}\n {10}persist-credentials: false/);
    assert.match(job, /node-version: 24\n/);
  }
});
