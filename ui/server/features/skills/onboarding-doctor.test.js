// #169: project-onboarding ends by running doctor on the project it set up. The skill names the
// exact command (project folder as one quoted argument) and the summary line to report; the
// command, run by a shell on a folder that holds a space, checks exactly that folder.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const SKILL = fs.readFileSync(path.join(REPO, "plugin/skills/project-onboarding/SKILL.md"), "utf8");
const COMMAND = 'node "$XENOMOON_LIBRARY/../../ui/server/cli/doctor.js" "<project folder>"';

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "onboarding-doctor-test-")));
after(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

test("the onboarding skill runs doctor on the quoted project folder and reports its summary", () => {
  assert.ok(SKILL.includes(COMMAND), `the skill must say to run exactly: ${COMMAND}`);
  assert.ok(
    SKILL.includes("summary line (`doctor: OK` or `doctor: N hard check(s) failed.`)"),
    "the skill must say to report doctor's summary line, in doctor's own wording",
  );
  assert.ok(!SKILL.includes("npm run doctor"), "no bare `npm run doctor` may remain in the skill");
});

// The real doctor materializes and writes into the framework's plugin/, so the shell run goes to a
// temp framework whose doctor.js keeps only doctor's entry contract: the first plain argument is
// the project folder, and it prints one `doctor: checking <absolute folder>` line.
const STUB = [
  'import path from "node:path";',
  "const dir = process.argv.slice(2).find((a) => !a.startsWith('-'));",
  'console.log(`doctor: checking ${path.resolve(dir ?? "")}`);',
  "console.log(`doctor: args ${JSON.stringify(process.argv.slice(2))}`);",
].join("\n");

test("the skill's doctor command, run by sh on a folder with a space, checks that folder", () => {
  const fw = path.join(tmp, "framework");
  fs.mkdirSync(path.join(fw, "plugin", "library"), { recursive: true });
  fs.mkdirSync(path.join(fw, "ui", "server", "cli"), { recursive: true });
  fs.writeFileSync(path.join(fw, "ui", "server", "cli", "doctor.js"), STUB);
  fs.writeFileSync(path.join(fw, "package.json"), '{"type": "module"}\n');
  const project = path.join(tmp, "My App");
  fs.mkdirSync(project);
  const fromSkill = /```sh\n(node [^\n]*doctor\.js[^\n]*)\n```/.exec(SKILL)?.[1] ?? "";
  const line = fromSkill.replace("<project folder>", project.replaceAll('"', '\\"'));
  const env = { ...process.env, XENOMOON_LIBRARY: path.join(fw, "plugin", "library") };
  const run = spawnSync("sh", ["-c", line], { env, encoding: "utf8" });
  assert.ok(run.stdout.includes(`doctor: args ${JSON.stringify([project])}`), run.stdout);
  const checking = `${run.stdout}\n${run.stderr}`
    .split("\n")
    .filter((l) => l.startsWith("doctor: checking"));
  assert.deepEqual(checking, [`doctor: checking ${project}`], run.stdout + run.stderr);
});
