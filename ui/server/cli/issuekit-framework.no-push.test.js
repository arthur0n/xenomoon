// `framework-fix submit` under the INVOKING project's `github.noAgentPush` (#140 G1): the project
// the CLI was called from (`deps.project`, default the process cwd), not the framework checkout it
// works in. Injected git and exec runners (one test lets the real name check run); no git push or
// gh call ever starts.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { frameworkFixPublish, frameworkFixSubmit } from "./issuekit-framework.js";

const ROOT = realpathSync(mkdtempSync(path.join(tmpdir(), "fw-no-push-")));
after(() => {
  rmSync(ROOT, { recursive: true, force: true });
});

/** The invoking project, its block's noAgentPush `on`. @param {boolean} on */
function project(on) {
  const dir = path.join(ROOT, on ? "on" : "off");
  mkdirSync(path.join(dir, ".xenomoon"), { recursive: true });
  const github = { user: "acme-bot", commitEmail: "dev@example.invalid", noAgentPush: on };
  writeFileSync(path.join(dir, ".xenomoon", "settings.json"), JSON.stringify({ github }));
  return dir;
}

/** A bound checkout on fix/x with one commit to publish; every call is recorded. */
function fakes() {
  /** @type {string[]} */
  const calls = [];
  /** @type {import("./issuekit-framework.js").FixDeps} */
  const deps = {
    bound: () => true,
    git: (_dir, args) => {
      calls.push(`git ${args.join(" ")}`);
      if (args[0] === "symbolic-ref") return { status: 0, stdout: "fix/12-x\n" };
      if (args[0] === "remote" && args[1] === "get-url")
        return { status: 0, stdout: "https://github.com/acme-co/acme-framework.git\n" };
      if (args[0] === "remote") return { status: 0, stdout: "origin\n" };
      if (args[0] === "log") return { status: 0, stdout: "abc\nfix it\n\0" };
      return { status: 0, stdout: "" };
    },
    exec: (cmd, args) => {
      calls.push(`${cmd === process.execPath ? "node" : cmd} ${args.slice(0, 2).join(" ")}`);
      if (cmd === "gh" && args[1] === "list") return { status: 0, out: "[]", err: "" };
      if (cmd === "gh" && args[1] === "create") return { status: 0, out: "https://example.invalid/pull/7", err: "" }; // prettier-ignore
      return { status: 0, out: "", err: "" };
    },
  };
  return { deps, calls };
}

const ARGS = { files: [], title: "T", body: "B" };

test("noAgentPush on in the invoking project: submit refuses with the owner message and runs nothing", () => {
  const f = fakes();
  const r = frameworkFixSubmit("/fw", ARGS, { ...f.deps, project: project(true) });
  assert.equal(r.ok, false);
  const refusal = "refusal" in r ? r.refusal : "";
  assert.match(refusal, /^issuekit framework-fix submit writes to the remote and is refused: `github\.noAgentPush` is true in .*settings\.json, so the owner pushes by hand\. Pushing is the owner's/); // prettier-ignore
  assert.match(refusal, /nothing was committed or pushed$/);
  assert.deepEqual(f.calls, []);
});

test("the push itself goes through the wrapped runner: under the cwd's noAgentPush it throws before git starts", () => {
  const fw = path.join(ROOT, "fw"); // a plain folder: an unwrapped push would only fail in git
  mkdirSync(fw, { recursive: true });
  const plan = { remote: "origin", repo: "acme-co/acme-framework", branch: "fix/x", pr: null };
  const start = process.cwd();
  try {
    process.chdir(project(true));
    assert.throws(() => frameworkFixPublish(fw, plan, ARGS, { git: fakes().deps.git }), {
      message: /^`git push -u` writes to the remote and is refused: `github\.noAgentPush` is true/,
    });
  } finally {
    process.chdir(start);
  }
});

test("noAgentPush off: the same submit pushes and opens the PR", () => {
  const f = fakes();
  const r = frameworkFixSubmit("/fw", ARGS, { ...f.deps, project: project(false) });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.ok(f.calls.includes("git push -u"), f.calls.join("\n"));
  assert.ok(f.calls.includes("gh pr create"), f.calls.join("\n"));
});
