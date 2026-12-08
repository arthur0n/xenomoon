// The one gate on remote writes (#140): which calls write, what the project's flag decides, and
// that the wrapped runner refuses a write before any process starts. gh is a fake on PATH.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"; // prettier-ignore
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gh, git, run, ghNode, ghNodes, isRemoteWrite, ownerPushRefusal } from "./issuekit-remote.js"; // prettier-ignore

const ROOT = realpathSync(mkdtempSync(path.join(os.tmpdir(), "ik-remote-")));
after(() => {
  rmSync(ROOT, { recursive: true, force: true });
});
const GH = { user: "acme-bot", commitEmail: "dev@example.invalid" };

/** A project folder whose settings file holds `settings`. @param {string} name @param {unknown} settings */
function project(name, settings) {
  const dir = path.join(ROOT, name);
  mkdirSync(path.join(dir, ".xenomoon"), { recursive: true });
  if (settings !== undefined)
    writeFileSync(path.join(dir, ".xenomoon", "settings.json"), JSON.stringify(settings));
  return dir;
}

test("isRemoteWrite: pushes and every non-read gh call write; reads do not", () => {
  /** @type {[string, string[], boolean][]} */
  const table = [
    ["git", ["push", "origin", "main"], true],
    ["git", ["-C", "/x", "push"], true],
    ["git", ["-c", "push.default=simple", "status"], false],
    ["git", ["fetch", "origin", "main"], false],
    ["gh", ["pr", "create", "-R", "acme-co/acme-api"], true],
    ["gh", ["pr", "merge", "7", "--squash", "--delete-branch"], true],
    ["gh", ["pr", "update-branch", "7"], true],
    ["gh", ["pr", "edit", "7", "--base", "main"], true],
    ["gh", ["release", "create", "v1"], true],
    ["gh", ["api", "repos/acme-co/acme-api/git/refs", "-f", "ref=refs/heads/x"], true],
    ["gh", ["api", "repos/acme-co/acme-api/merges", "--raw-field=base=main"], true],
    ["gh", ["api", "repos/acme-co/acme-api/git/refs/heads/x", "-X", "DELETE"], true],
    ["gh", ["api", "repos/acme-co/acme-api/pulls/7", "--method=PATCH"], true],
    ["gh", ["api", "repos/acme-co/acme-api/compare/main...x", "-q", ".ahead_by"], false],
    ["gh", ["api", "search/issues", "-X", "GET", "-f", "q=x"], false],
    ["gh", ["api", "repos/acme-co/acme-api/git/refs", "-fref=refs/heads/x"], true],
    ["git", ["--git-dir", "/x/.git", "push"], true],
    ["git", ["--frob", "status"], true],
    ["gh", ["pr", "view", "7", "--json", "state"], false],
    ["gh", ["pr", "list", "--head", "x"], false],
    ["gh", ["issue", "view", "5"], false],
    ["gh", ["run", "list", "-L", "1"], false],
    ["gh", ["repo", "view", "--json", "nameWithOwner"], false],
  ];
  for (const [cmd, args, write] of table)
    assert.equal(isRemoteWrite(cmd, args), write, `${cmd} ${args.join(" ")}`);
});

test("ownerPushRefusal: null with no settings, no block or the flag off; the refusal when on", () => {
  assert.equal(ownerPushRefusal(project("none", undefined)), null);
  assert.equal(ownerPushRefusal(project("noblock", { other: 1 })), null);
  assert.equal(ownerPushRefusal(project("absent", { github: GH })), null);
  assert.equal(ownerPushRefusal(project("off", { github: { ...GH, noAgentPush: false } })), null);
  const on = project("on", { github: { ...GH, noAgentPush: true } });
  const file = path.join(on, ".xenomoon", "settings.json");
  assert.equal(
    ownerPushRefusal(on, "`gh pr create`"),
    `\`gh pr create\` writes to the remote and is refused: \`github.noAgentPush\` is true in ${file}, ` +
      "so the owner pushes by hand. Pushing is the owner's in this project (noAgentPush is set in " +
      "its GitHub settings): do not push. Report the branch and the commits that are ready instead.",
  );
});

test("ownerPushRefusal: a workspace child reads the parent's flag; a broken block throws, naming the file", () => {
  const ws = project("ws", { github: { ...GH, noAgentPush: true } });
  const manifest = { version: 1, repos: [{ name: "acme-api", path: "acme-api", remote: "git@github.com:acme-co/acme-api.git" }] }; // prettier-ignore
  writeFileSync(path.join(ws, ".xenomoon", "workspace.json"), JSON.stringify(manifest));
  mkdirSync(path.join(ws, "acme-api", ".xenomoon"), { recursive: true }); // a child with its own folder still reads the parent
  assert.match(ownerPushRefusal(path.join(ws, "acme-api")) ?? "", new RegExp(`true in ${ws}/\\.xenomoon/settings\\.json`)); // prettier-ignore
  const bad = project("bad", { github: { ...GH, noAgentPush: "yes" } });
  assert.throws(
    () => ownerPushRefusal(bad),
    new RegExp(`^Error: ${bad}/\\.xenomoon/settings\\.json: "github\\.noAgentPush" is invalid`),
  );
});

test("the wrapped gh refuses a write before any process starts, and lets a read run", (t) => {
  const bin = path.join(ROOT, "bin");
  const log = path.join(ROOT, "gh.log");
  mkdirSync(bin);
  writeFileSync(path.join(bin, "gh"), `#!/bin/sh\necho "$*" >> "${log}"\necho '{}'\n`);
  chmodSync(path.join(bin, "gh"), 0o755);
  const was = { cwd: process.cwd(), PATH: process.env.PATH };
  t.after(() => {
    process.chdir(was.cwd);
    process.env.PATH = was.PATH;
  });
  process.env.PATH = `${bin}${path.delimiter}${was.PATH}`;
  process.chdir(project("wrapped", { github: { ...GH, noAgentPush: true } }));
  assert.throws(() => gh(["pr", "create", "-R", "acme-co/acme-api"]), /`gh pr create` writes to the remote and is refused/); // prettier-ignore
  assert.throws(() => readFileSync(log, "utf8"), /ENOENT/, "no gh process ran");
  gh(["pr", "view", "7", "-R", "acme-co/acme-api"]);
  assert.equal(readFileSync(log, "utf8"), "pr view 7 -R acme-co/acme-api\n");
});

/** The names a source file imports from issuekit-lib.js that start a process. @param {string} full */
export function rawRunnerImports(full) {
  const src = full
    .split("\n")
    .filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l))
    .join("\n"); // type-only JSDoc imports are not code
  const RAW = ["run", "gh", "git", "ghNode", "ghNodes", "ghJson"];
  const names = [...src.matchAll(/import\s*\{([^}]*)\}\s*from\s*"\.\/issuekit-lib\.js"/g)].flatMap((m) => (m[1] ?? "").split(",").map((n) => (n.split(/\s+as\s+/)[0] ?? "").trim())); // prettier-ignore
  const star = /import\s*\*\s*as\s+\w+\s+from\s*"\.\/issuekit-lib\.js"|import\(\s*"\.\/issuekit-lib\.js"\s*\)/.test(src) ? ["* (the whole lib)"] : []; // prettier-ignore
  return [...names.filter((n) => RAW.includes(n)), ...star];
}

test("neither plumb nor push imports a raw runner from issuekit-lib.js", () => {
  for (const f of ["issuekit-plumb.js", "issuekit-push.js"]) {
    const raw = rawRunnerImports(readFileSync(fileURLToPath(new URL(f, import.meta.url)), "utf8"));
    assert.deepEqual(raw, [], `${f} imports ${raw.join(", ")} from ./issuekit-lib.js: import it from "./issuekit-remote.js" instead, so the noAgentPush gate sees the call`); // prettier-ignore
  }
  // The check itself: one violating import fails, the valid ones pass.
  assert.deepEqual(rawRunnerImports('import { str, gh as g,\n run } from "./issuekit-lib.js";'), ["gh", "run"]); // prettier-ignore
  assert.deepEqual(rawRunnerImports('import { str, cfgOf } from "./issuekit-lib.js";\nimport { gh } from "./issuekit-remote.js";'), []); // prettier-ignore
  assert.deepEqual(rawRunnerImports('import * as lib from "./issuekit-lib.js";'), [
    "* (the whole lib)",
  ]);
});

test("flag on: a write through each of the five wrapped runners starts no process and names the setting and file", (t) => {
  // prettier-ignore
  const bin = path.join(ROOT, "bin5");
  const log = path.join(ROOT, "all.log");
  mkdirSync(bin);
  for (const cmd of ["gh", "git"]) {
    writeFileSync(path.join(bin, cmd), `#!/bin/sh\necho "${cmd} $*" >> "${log}"\necho '[]'\n`);
    chmodSync(path.join(bin, cmd), 0o755);
  }
  const was = { cwd: process.cwd(), PATH: process.env.PATH };
  t.after(() => {
    process.chdir(was.cwd);
    process.env.PATH = was.PATH;
  });
  process.env.PATH = `${bin}${path.delimiter}${was.PATH}`;
  const dir = project("five", { github: { ...GH, noAgentPush: true } });
  process.chdir(dir);
  const named = new RegExp(`github\\.noAgentPush.* ${dir}/\\.xenomoon/settings\\.json`);
  const unread = /^`git --frob x status` \(its git verb could not be read, so it counts as a write\) writes to the remote and is refused: `github\.noAgentPush`/; // prettier-ignore
  /** @type {[string, () => unknown, RegExp?][]} */
  const writes = [
    ["git unknown option", () => git(["--frob", "x", "status"]), unread],
    ["git --git-dir d push", () => git(["--git-dir", `${dir}/.git`, "push"])],
    ["run git push", () => run("git", ["push", "origin", "main"])],
    ["run gh pr merge", () => run("gh", ["pr", "merge", "7"])],
    ["gh api POST", () => gh(["api", "repos/acme-co/acme-api/merges", "-f", "base=main"])],
    ["git push", () => git(["push", "origin", "main"])],
    ["git -C d push", () => git(["-C", dir, "push"])],
    ["ghNode pr edit", () => ghNode(["pr", "edit", "7", "--base", "main"])],
    ["ghNodes api DELETE", () => ghNodes(["api", "repos/acme-co/acme-api/git/refs/heads/x", "-X", "DELETE"])], // prettier-ignore
  ];
  for (const [name, call, re] of writes)
    assert.throws(call, (/** @type {Error} */ e) => named.test(e.message) && (!re || re.test(e.message)), name); // prettier-ignore
  // The refusal itself finds the project with one `git rev-parse` per call (read-only); nothing else ran.
  const ran = (existsSync(log) ? readFileSync(log, "utf8") : "").split("\n").filter(Boolean);
  const other = ran.filter((l) => !/^git -C \S+ rev-parse --path-format=absolute --git-common-dir --show-toplevel$/.test(l)); // prettier-ignore
  assert.deepEqual(other, [], "no gh or git process ran for any write");
  assert.equal(ran.length, writes.length, "the lookup ran once per refused call, and no more");
  rmSync(log);
  // The valid counterexample: the same five runners run a read, and the stand-ins log them.
  run("git", ["status"]);
  gh(["pr", "view", "7"]);
  git(["fetch", "origin"]);
  ghNode(["issue", "view", "5"]);
  ghNodes(["run", "list"]);
  assert.equal(
    readFileSync(log, "utf8"),
    "git status\ngh pr view 7\ngit fetch origin\ngh issue view 5\ngh run list\n",
  );
});
