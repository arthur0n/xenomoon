// At the parent of a one-child workspace (#140) the code repo is the child's; with two children
// the parent stop is today's, word for word.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { codeFolder, resolveCodeRepo, verbRepos } from "./issuekit-lib.js";
import { asProjectServer } from "../core/gh-identity-test-support.js";

after(asProjectServer("acme-bot")); // the project server installed the block user (#140)

const API = { name: "acme-api", path: "acme-api", remote: "git@github.com:acme-co/acme-api.git" };
const WEB = { name: "acme-web", path: "acme-web", remote: "git@github.com:acme-co/acme-web.git" };
const BLOCK = { user: "acme-bot", commitEmail: "dev@example.invalid", issuesRepo: "acme-co/acme-issues" }; // prettier-ignore

/** A workspace parent with a pinned `.issuekit.json`, the settings block and `repos`.
 * @param {object[]} repos */
function parent(repos) {
  const root = mkdtempSync(path.join(tmpdir(), "ik-only-"));
  mkdirSync(path.join(root, ".xenomoon"));
  writeFileSync(path.join(root, ".xenomoon", "workspace.json"), JSON.stringify({ version: 1, repos })); // prettier-ignore
  writeFileSync(path.join(root, ".xenomoon", "settings.json"), JSON.stringify({ github: BLOCK }));
  writeFileSync(path.join(root, ".issuekit.json"), JSON.stringify({ repo: "acme-co/acme-pinned" }));
  for (const r of /** @type {{ path: string }[]} */ (repos))
    mkdirSync(path.join(root, r.path, ".git"), { recursive: true }); // a git work tree's top
  return root;
}

test("codeFolder: the only child at its parent; the cwd itself with two children or inside one", () => {
  const one = parent([API]);
  const two = parent([API, WEB]);
  try {
    assert.equal(codeFolder(one), path.join(one, "acme-api"));
    assert.equal(codeFolder(two), two);
    assert.equal(codeFolder(path.join(two, "acme-web")), path.join(two, "acme-web"));
  } finally {
    rmSync(one, { recursive: true, force: true });
    rmSync(two, { recursive: true, force: true });
  }
});

test("one child: resolveCodeRepo and verbRepos at the parent answer as inside the child", () => {
  const root = parent([API]);
  try {
    const child = path.join(root, "acme-api");
    assert.equal(resolveCodeRepo({}, root), "acme-co/acme-api");
    assert.deepEqual(verbRepos({}, root), verbRepos({}, child));
    assert.deepEqual(verbRepos({}, root), { code: "acme-co/acme-api", issues: "acme-co/acme-issues", form: "words" }); // prettier-ignore
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("two children: the parent stop is today's message", () => {
  const root = parent([API, WEB]);
  try {
    const file = path.join(root, ".xenomoon", "workspace.json");
    const want = `cwd ${root} is the workspace parent (${file}), not a child repo — cd into one of [acme-api, acme-web] or pass --repo owner/name.`; // prettier-ignore
    assert.throws(() => resolveCodeRepo({}, root), { message: want });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("codeFolder: a linked worktree of the only child is its own code folder; the parent and a notes folder still give the child", () => {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "ik-only-wt-")));
  try {
    mkdirSync(path.join(root, ".xenomoon"));
    writeFileSync(path.join(root, ".xenomoon", "workspace.json"), JSON.stringify({ version: 1, repos: [API] })); // prettier-ignore
    const child = path.join(root, "acme-api");
    const wt = path.join(root, "acme-api-12");
    const env = { ...process.env, GIT_CONFIG_NOSYSTEM: "1", HOME: root };
    for (const args of [
      ["init", "-q", child],
      [
        "-C",
        child,
        "-c",
        "user.name=D",
        "-c",
        "user.email=d@example.invalid",
        "commit",
        "-q",
        "--allow-empty",
        "-m",
        "base",
      ],
      ["-C", child, "worktree", "add", "-q", "-b", "fix/12", wt],
    ])
      // prettier-ignore
      assert.equal(spawnSync("git", args, { env }).status, 0, args.join(" "));
    mkdirSync(path.join(wt, "src"));
    mkdirSync(path.join(root, "notes"));
    assert.equal(codeFolder(wt), wt);
    assert.equal(codeFolder(path.join(wt, "src")), path.join(wt, "src"));
    assert.equal(codeFolder(root), child);
    assert.equal(codeFolder(path.join(root, "notes")), child);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
