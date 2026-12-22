// `framework-fix start <issue>` takes the framework issue number, and the PR it opens cites that
// issue in the form `pr merge` reads (prCitedIssues), so the merge is judged by its How far (#99).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { START_USAGE, frameworkFixStart, frameworkFixSubmit } from "./issuekit-framework.js";
import { prCitedIssues } from "./issuekit-plumb.js";

const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), "issuekit.js");

/** Stand-in runners for a bound checkout on `branch` with one commit to publish.
 * @param {string} branch @param {string} [prList] the open-PR list gh answers */
function fakes(branch, prList = "[]") {
  /** @type {string[][]} */ const gitCalls = [];
  /** @type {{ cmd: string, args: string[] }[]} */ const execCalls = [];
  /** @type {import("./issuekit-framework.js").FixDeps} */
  const deps = {
    bound: () => true,
    git: (_dir, args) => {
      gitCalls.push(args);
      const [a0, a1] = args;
      if (a0 === "symbolic-ref") return { status: 0, stdout: `${branch}\n` };
      if (a0 === "remote" && a1 === "get-url")
        return { status: 0, stdout: "https://github.com/alpha/forge.git\n" };
      if (a0 === "remote") return { status: 0, stdout: "origin\n" };
      if (a0 === "rev-parse" && a1 === "--verify") return { status: 1, stdout: "" };
      if (a0 === "log") return { status: 0, stdout: "abc123\nfix the thing\n\0" };
      return { status: 0, stdout: "" };
    },
    exec: (cmd, args) => {
      execCalls.push({ cmd, args });
      if (cmd === "gh" && args[1] === "list") return { status: 0, out: prList, err: "" };
      if (cmd === "gh" && args[1] === "create")
        return { status: 0, out: "https://github.com/alpha/forge/pull/3\n", err: "" };
      return { status: 0, out: "", err: "" };
    },
  };
  const creates = () => execCalls.filter((c) => c.cmd === "gh" && c.args[1] === "create");
  const pushes = () => execCalls.filter((c) => c.cmd === "git" && c.args[0] === "push");
  return { deps, gitCalls, execCalls, creates, pushes };
}

test("start: a missing or non-numeric issue number is refused with the usage line; nothing runs", () => {
  for (const text of ["", "  ", "Alpha bug", "abc 12", "0", "12x"]) {
    const f = fakes("main");
    const r = frameworkFixStart("/fw", text, f.deps);
    assert.deepEqual(r, { ok: false, refusal: START_USAGE }, text);
    assert.equal(f.gitCalls.length + f.execCalls.length, 0, text);
  }
  assert.match(START_USAGE, /framework-fix start <issue>/);
  assert.match(START_USAGE, /number of the framework issue/);
});

test("start: the branch carries the issue number, with the optional slug after it", () => {
  for (const [text, branch] of [
    ["12", "fix/12"],
    ["#12 Alpha bug", "fix/12-alpha-bug"],
  ]) {
    const f = fakes("main");
    const r = frameworkFixStart("/fw", String(text), f.deps);
    assert.equal(r.ok && r.branch, branch, text);
    assert.deepEqual(
      f.gitCalls.filter((c) => c[0] === "switch"),
      [["switch", "-c", branch]],
    );
  }
});

test("submit: the PR it opens cites the issue of its branch, read back by pr merge's reader", () => {
  const f = fakes("fix/12-alpha-bug");
  const r = frameworkFixSubmit("/fw", { files: [], title: "Fix it", body: "Why." }, f.deps);
  assert.equal(r.ok, true);
  const [create] = f.creates();
  const args = create?.args ?? [];
  const title = args[args.indexOf("--title") + 1] ?? "";
  const body = args[args.indexOf("--body") + 1] ?? "";
  assert.equal(title, "Fix it (#12)");
  assert.equal(body, "Why.\n\nRefs #12");
  assert.deepEqual(prCitedIssues(title, body, "hash"), ["12"]);
  assert.doesNotMatch(body, /\b(close[sd]?|fix(e[sd])?|resolve[sd]?)\b/i);
  assert.equal(args[args.indexOf("--label") + 1], "spine");
});

test("submit (#234): a title already citing the issue as (#12, slice 1) gets no second (#12)", () => {
  const f = fakes("fix/12-alpha-bug");
  frameworkFixSubmit("/fw", { files: [], title: "Fix it (#12, slice 1)", body: "Why." }, f.deps);
  const args = f.creates()[0]?.args ?? [];
  assert.equal(args[args.indexOf("--title") + 1], "Fix it (#12, slice 1)");
});

test("submit: a first publish of a branch with no issue number is refused before the push; an open PR is only updated", () => {
  const f = fakes("fix/alpha-bug");
  const r = frameworkFixSubmit("/fw", { files: [], title: "t", body: "b" }, f.deps);
  assert.equal(r.ok, false);
  assert.match(String(!r.ok && r.refusal), /names no framework issue.*framework-fix start <issue>/);
  assert.match(String(!r.ok && r.refusal), /nothing was committed or pushed/);
  assert.equal(f.pushes().length + f.creates().length, 0);
  const open = fakes("fix/alpha-bug", JSON.stringify([{ number: 3, url: "u" }]));
  const u = frameworkFixSubmit("/fw", { files: [] }, open.deps);
  assert.equal(u.ok, true);
  assert.equal(open.pushes().length, 1);
  assert.equal(open.creates().length, 0);
});

test("CLI: framework-fix start with no number or a word exits 1 with the usage line", () => {
  for (const extra of [[], ["abc"]]) {
    const r = spawnSync(process.execPath, [CLI, "framework-fix", "start", ...extra], {
      encoding: "utf8",
      env: { ...process.env, PATH: "/nonexistent" },
    });
    assert.equal(r.status, 1, extra.join(" "));
    assert.match(r.stderr, /usage: issuekit framework-fix start <issue>/);
  }
});
