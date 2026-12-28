// #299: the framework-code check. Temp copies of the framework (the marker files only), a plain
// project and a framework project (a copy with `.xenomoon/`, a git repo with a worktree). The
// framework repo is a fake (`readRepo`): no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "./test-temp-dir.js";
import { frameworkMergeIn } from "./consequential.js";
import { readShell } from "./shell-read.js";
import {
  FRAMEWORK_CODE_DENY,
  FRAMEWORK_CODE_UNREAD,
  FRAMEWORK_MARKERS,
  codeContext,
  commandRefusal,
  editRefusal,
  hookRefusal,
  sessionProject,
} from "./framework-code.js";

const tmp = realpathSync(testTempDir("xm-fwcode-"));
/** A folder holding the framework's marker files. @param {string} name */
function copy(name) {
  const dir = path.join(tmp, name);
  for (const m of FRAMEWORK_MARKERS) {
    mkdirSync(path.dirname(path.join(dir, m)), { recursive: true });
    writeFileSync(path.join(dir, m), "x\n");
  }
  return dir;
}
const install = copy("install");
const other = copy("other-copy");
const fwProject = copy("fw-project");
mkdirSync(path.join(fwProject, ".xenomoon"));
const project = path.join(tmp, "alpha-app");
mkdirSync(path.join(project, ".xenomoon"), { recursive: true });

// The framework project is a git repo with a worktree beside it (its work folder).
const git = (/** @type {string} */ dir, /** @type {string[]} */ args) => {
  const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
  const r = spawnSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { env, encoding: "utf8" }); // prettier-ignore
  assert.equal(r.status, 0, r.stderr);
};
git(fwProject, ["init", "-q", "-b", "main"]);
git(fwProject, ["add", "ui"]);
git(fwProject, ["commit", "-q", "-m", "init"]);
const fwWorktree = path.join(tmp, "fw-project-12");
git(fwProject, ["worktree", "add", "-q", "-b", "fix-12", fwWorktree]);

// The install registers the framework project (domain `framework`); a project holding the marker
// layout is registered as an ordinary project and gets no right from the markers.
const markedProject = copy("alpha-site");
mkdirSync(path.join(markedProject, ".xenomoon"));
const projects = { fw: { dir: fwProject, domain: "framework" }, site: { dir: markedProject, domain: "webapp" } }; // prettier-ignore
writeFileSync(path.join(install, ".xenomoon.json"), JSON.stringify({ projects }));

const FW = "acme/xenomoon";
const deps = { readRepo: () => FW };
const asProject = codeContext(project, install);
const asFramework = codeContext(fwProject, install);
const asMarked = codeContext(markedProject, install);
/** @param {string} cmd */
const fromProject = (cmd) => commandRefusal(asProject, cmd, project, deps);

test("the session's project is its start folder: XENOMOON_PROJECT_DIR first, else CLAUDE_PROJECT_DIR", () => {
  const home = path.join(tmp, "no-home");
  assert.equal(sessionProject({ XENOMOON_PROJECT_DIR: project, CLAUDE_PROJECT_DIR: install }, home), project); // prettier-ignore
  assert.equal(sessionProject({ CLAUDE_PROJECT_DIR: path.join(project) }, home), project);
  assert.equal(sessionProject({ CLAUDE_PROJECT_DIR: install }, home), "", "a copy with no .xenomoon/ is no project"); // prettier-ignore
  assert.equal(sessionProject({}, home), "");
});

test("a project's edit in any framework copy is refused; its own files pass", () => {
  for (const f of [
    path.join(install, "ui", "orchestrator-spine.md"),
    path.join(install, "new", "file.js"),
    path.join(other, "plugin", "x.md"),
    path.join(fwWorktree, "ui", "a.js"),
  ])
    // prettier-ignore
    assert.equal(editRefusal(asProject, f, project), FRAMEWORK_CODE_DENY, f);
  assert.equal(editRefusal(asProject, "src/app.js", project), null);
  assert.equal(editRefusal(asProject, "../install/ui/x.js", project), FRAMEWORK_CODE_DENY);
  assert.equal(
    editRefusal(null, path.join(install, "a.js"), project),
    null,
    "no project: not judged",
  );
});

test("the framework project edits its own copy and worktrees, never the install or another copy", () => {
  assert.equal(editRefusal(asFramework, path.join(fwProject, "ui", "a.js"), fwProject), null);
  assert.equal(editRefusal(asFramework, path.join(fwWorktree, "ui", "a.js"), fwProject), null);
  assert.equal(editRefusal(asFramework, path.join(install, "ui", "a.js"), fwProject), FRAMEWORK_CODE_DENY); // prettier-ignore
  assert.equal(editRefusal(asFramework, path.join(other, "ui", "a.js"), fwProject), FRAMEWORK_CODE_DENY); // prettier-ignore
});

test("a project's shell writes in a framework copy and GitHub writes to the framework repo are refused", () => {
  const refused = [
    `echo x > ${install}/a.txt`,
    `cd ${install} && git commit -m x`,
    `git -C ${install} push origin fix`,
    `rm -rf ${other}/ui`,
    `cp notes.md ${install}/plugin/notes.md`,
    `sed -i s/a/b/ ${install}/ui/orchestrator-spine.md`,
    `bash -c "git -C ${fwWorktree} reset --hard"`,
    `rtk git -C ${install} add .`,
    "issuekit framework-fix start 3",
    `node ${install}/ui/server/cli/issuekit.js framework-fix submit`,
    `cd ${install} && issuekit pr merge 5`,
    `cd ${install} && gh pr create --title t --body b`,
    `gh pr merge 5 -R ${FW}`,
    `gh pr merge 5 --repo=ACME/Xenomoon`,
    `gh api -X PUT repos/${FW}/contents/a.md -f message=m`,
    `gh api -X POST repos/${FW}/git/refs -f ref=refs/heads/x`,
    "gh api graphql -f query='mutation { mergePullRequest }'",
    `git push https://github.com/${FW}.git main`,
    `git remote add fw git@github.com:${FW}.git`,
  ];
  for (const cmd of refused) assert.equal(fromProject(cmd), FRAMEWORK_CODE_DENY, cmd);
});

test("reading the framework, running its issuekit and filing or commenting on its issues pass", () => {
  const passes = [
    `cat ${install}/README.md`,
    `git -C ${install} status`,
    `git -C ${install} log -1`,
    `cp ${install}/ui/orchestrator-spine.md ./spine.md`,
    `node ${install}/ui/server/cli/issuekit.js record 5 --kind triage`,
    `cd ${install} && issuekit new "a bug"`,
    `gh issue create -R ${FW} --title t --body b`,
    `gh api -X POST repos/${FW}/issues/3/comments -f body=x`,
    `gh pr view 5 -R ${FW}`,
    "git commit -m x && git push origin main",
    "gh pr create -R acme/x --title t --body b",
    "gh pr create --title t --body b",
  ];
  for (const cmd of passes) assert.equal(fromProject(cmd), null, cmd);
});

test("a write to a named repo is refused when the framework repo cannot be read", () => {
  const blind = { readRepo: () => null };
  assert.equal(commandRefusal(asProject, "gh pr merge 5 -R acme/x", project, blind), FRAMEWORK_CODE_DENY); // prettier-ignore
  assert.equal(commandRefusal(asProject, "gh issue create -R acme/x --title t", project, blind), null); // prettier-ignore
});

test("the framework project pushes and merges its own repo, never writes the install or runs framework-fix", () => {
  /** @param {string} cmd */
  const run = (cmd) => commandRefusal(asFramework, cmd, fwProject, deps);
  assert.equal(run("git commit -m x && git push origin main"), null);
  assert.equal(run(`git -C ${fwWorktree} commit -m x`), null);
  assert.equal(run(`gh pr merge 5 -R ${FW}`), null);
  assert.equal(run(`git -C ${install} commit -m x`), FRAMEWORK_CODE_DENY);
  assert.equal(run(`echo x >> ${install}/a.txt`), FRAMEWORK_CODE_DENY);
  assert.equal(run("issuekit framework-fix start 1"), FRAMEWORK_CODE_DENY);
});

test("fix 1: mv sources, cp/install/ln targets and -t folders, patch, tar and git apply are writes", () => {
  const refused = [
    `mv ${install}/ui/a.js ./a.js`,
    `mv a.js ${other}/ui/a.js`,
    `cp -t ${install}/ui a.js`,
    `cp --target-directory=${install}/ui a.js`,
    `install -t ${install} a.sh`,
    `ln -s target ${install}/ui/link`,
    `cd ${install} && patch -p1 < fix.diff`,
    `patch ${install}/ui/a.js fix.diff`,
    `patch -d ${install} -p1 -i fix.diff`,
    `tar -xf a.tar -C ${install}`,
    `cd ${install} && git apply fix.diff`,
  ];
  for (const cmd of refused) assert.equal(fromProject(cmd), FRAMEWORK_CODE_DENY, cmd);
  const passes = ["mv a.js b.js", `cp -t ./out ${install}/ui/a.js`, "patch -p1 < fix.diff", "tar -xf a.tar"]; // prettier-ignore
  for (const cmd of passes) assert.equal(fromProject(cmd), null, cmd);
});

test("fix 2: a remote or a git config URL set to the framework repo is refused; the project's own repo passes", () => {
  const refused = [
    `git remote add fw https://github.com/${FW}.git`,
    `git remote set-url origin git@github.com:${FW}.git`,
    `git config remote.origin.url https://github.com/${FW}`,
    `git config --add remote.fw.pushurl git@github.com:${FW}.git`,
    `git -c remote.origin.url=https://github.com/${FW}.git push origin main`,
    `git -c url.https://github.com/${FW}.git.insteadOf=https://github.com/acme/x.git push origin main`,
  ];
  for (const cmd of refused) assert.equal(fromProject(cmd), FRAMEWORK_CODE_DENY, cmd);
  const own = ["git remote add up https://github.com/acme/x.git", "git remote set-url origin git@github.com:acme/x.git", "git config remote.origin.url https://github.com/acme/x"]; // prettier-ignore
  for (const cmd of own) assert.equal(fromProject(cmd), null, cmd);
  const fwRun = (/** @type {string} */ cmd) => commandRefusal(asFramework, cmd, fwProject, deps);
  assert.equal(fwRun(`git remote set-url origin git@github.com:${FW}.git`), null);
  assert.equal(fwRun(`git remote add fw https://github.com/${FW}.git`), null);
});

test("fix 3: the markers give no right; only the install's registration as domain framework does", () => {
  assert.deepEqual([asProject?.framework, asFramework?.framework, asMarked?.framework], [false, true, false]); // prettier-ignore
  assert.equal(editRefusal(asMarked, path.join(markedProject, "ui", "a.js"), markedProject), null, "its own files pass"); // prettier-ignore
  assert.equal(editRefusal(asMarked, path.join(install, "ui", "a.js"), markedProject), FRAMEWORK_CODE_DENY); // prettier-ignore
  assert.equal(editRefusal(asMarked, path.join(other, "ui", "a.js"), markedProject), FRAMEWORK_CODE_DENY); // prettier-ignore
  assert.equal(commandRefusal(asMarked, `gh pr merge 5 -R ${FW}`, markedProject, deps), FRAMEWORK_CODE_DENY); // prettier-ignore
  assert.equal(commandRefusal(asMarked, `git push https://github.com/${FW}.git`, markedProject, deps), FRAMEWORK_CODE_DENY); // prettier-ignore
  const unregistered = codeContext(fwProject, other);
  assert.equal(unregistered?.framework, false, "another install's config does not register it");
  assert.equal(commandRefusal(unregistered, `gh pr merge 5 -R ${FW}`, fwProject, deps), FRAMEWORK_CODE_DENY); // prettier-ignore
});

test("round 2, fix 1: option-attached and option-given targets count; rsync -t does not; copies into the project pass", () => {
  const refused = [
    `cp --target-directory=${install}/ui a.js`,
    `cp -t${install}/ui a.js`,
    `cp -rt ${install}/ui a.js`,
    `cp a.js -- ${install}/ui/a.js`,
    `mv -t ${install}/ui a.js`,
    `mv --target-directory=${install} a.js`,
    `mv -t${install} a.js`,
    `tar -xf a.tar -C${install}`,
    `tar -xf a.tar --directory=${install}`,
    `unzip a.zip -d ${install}`,
    `unzip -d${install} a.zip`,
    `patch --directory=${install} -p1 -i fix.diff`,
    `rsync -av ./src/ ${install}/ui/`,
  ];
  for (const cmd of refused) assert.equal(fromProject(cmd), FRAMEWORK_CODE_DENY, cmd);
  const passes = [
    `rsync -avt ${install}/ui/ ./ui/`,
    `rsync -a -t ${install}/ui/ ./ui/`,
    `cp -t ./out ${install}/ui/a.js`,
    `cp --target-directory=./out ${install}/ui/a.js`,
    `cp -r ${install}/ui ./ui-copy`,
    `install -m 644 ${install}/ui/a.js ./bin/a.js`,
    "tar -xf a.tar -C ./out",
  ];
  for (const cmd of passes) assert.equal(fromProject(cmd), null, cmd);
});

test("round 2, fix 2: an option before the remote subcommand or the config key does not hide the URL", () => {
  const refused = [
    `git remote -v add fw https://github.com/${FW}.git`,
    `git remote --verbose set-url origin git@github.com:${FW}.git`,
    `git config --local remote.origin.url https://github.com/${FW}`,
    `git config --local url.https://github.com/${FW}.git.insteadOf https://github.com/acme/x.git`,
  ];
  for (const cmd of refused) assert.equal(fromProject(cmd), FRAMEWORK_CODE_DENY, cmd);
  assert.equal(fromProject("git remote -v add up https://github.com/acme/x.git"), null);
  assert.equal(fromProject("git config --local remote.origin.url https://github.com/acme/x"), null);
});

test("round 2, fix 3: a project in a folder of a framework checkout owns its folder, not the checkout", () => {
  const nested = path.join(fwProject, "sub", "alpha-nested");
  mkdirSync(path.join(nested, ".xenomoon"), { recursive: true });
  const ctx = codeContext(nested, install);
  assert.equal(editRefusal(ctx, path.join(nested, "src", "a.js"), nested), null);
  assert.equal(editRefusal(ctx, path.join(fwProject, "ui", "a.js"), nested), FRAMEWORK_CODE_DENY);
  assert.equal(editRefusal(ctx, path.join(fwWorktree, "ui", "a.js"), nested), FRAMEWORK_CODE_DENY);
});

test("round 3, fix 1 and 3: every way of naming the framework repo is refused; the project's own repo passes in any form", () => {
  const refused = [
    `gh release create v9 -R github.com/${FW}`,
    `gh workflow run ci.yml -R https://github.com/${FW}.git`,
    `gh secret set K -R=${FW}`,
    `gh pr merge 5 -dR ${FW}`,
    `gh -R ${FW} release create v9`,
    `GH_REPO=${FW} gh release create v9`,
    `env GH_REPO=https://github.com/${FW} gh workflow run ci.yml`,
    `export GH_REPO=acme/x; gh release create v9`,
    `gh pr merge https://github.com/${FW}/pull/5`,
    `gh repo edit https://github.com/${FW} --description d`,
    `git push --repo=https://github.com/${FW}.git main`,
    `gh release create v9 -R git@github.com:${FW}.git`,
    "gh release create v9 -R $REPO",
    "gh release create v9 -R acme",
  ];
  for (const cmd of refused) assert.equal(fromProject(cmd), FRAMEWORK_CODE_DENY, cmd);
  const passes = [
    "gh release create v9 -R github.com/acme/x",
    "gh pr merge 5 -R https://github.com/acme/x.git",
    "gh pr merge 5 -R=acme/x",
    "GH_REPO=acme/x gh release create v9",
    "gh pr merge https://github.com/acme/x/pull/5",
    "gh repo edit https://github.com/acme/x --description d",
    "git push --repo=https://github.com/acme/x.git main",
    `gh issue create -R github.com/${FW} --title t --body b`,
  ];
  for (const cmd of passes) assert.equal(fromProject(cmd), null, cmd);
  assert.equal(commandRefusal(asFramework, `gh release create v9 -R github.com/${FW}`, fwProject, deps), null); // prettier-ignore
});

test("round 3, fix 2: a write in a folder the reader cannot follow is judged in every folder it may be, or refused", () => {
  const home = process.env.HOME;
  process.env.HOME = tmp;
  try {
    const refused = [
      "cd ~/install && git commit -am x",
      `cd ${install} || exit 1; git commit -am x`,
      `cd ${install} && echo x | tee ui/a.js`,
      `pushd ${install} && rm ui/a.js`,
      `cd ${install} | cat; gh pr create --title t --body b`,
    ];
    for (const cmd of refused) assert.equal(fromProject(cmd), FRAMEWORK_CODE_DENY, cmd);
    const unread = ['cd "$DIR" && git commit -am x', "pushd /a && popd && rm a.js"];
    for (const cmd of unread) assert.equal(fromProject(cmd), FRAMEWORK_CODE_UNREAD, cmd);
    const passes = [
      "cd src || exit 1; git commit -am x",
      "cd src && echo x | tee a.js",
      "pushd src && rm a.js",
      "cd ~/alpha-app && git commit -am x",
      'cd "$DIR" && ls',
      `cd ~/install && cat ui/orchestrator-spine.md`,
    ];
    for (const cmd of passes) assert.equal(fromProject(cmd), null, cmd);
  } finally {
    process.env.HOME = home;
  }
});

test("round 4: a name of another repo never hides the framework repo named another way in the same gh command", () => {
  const decoys = [
    (/** @type {string} */ c) => `GH_REPO=acme/x ${c}`,
    (/** @type {string} */ c) => `${c} -R acme/y`,
    (/** @type {string} */ c) => `${c} -f 'note=see https://github.com/acme/z/pull/1'`,
  ];
  const targets = [
    `gh api -X PUT repos/${FW}/contents/ui/x.js -f message=m`,
    `gh api -X PUT https://api.github.com/repos/${FW}/contents/ui/x.js -f message=m`,
    `gh repo edit ${FW} --description d`,
    `gh repo edit https://github.com/${FW} --description d`,
    `gh pr merge https://github.com/${FW}/pull/5`,
  ];
  for (const decoy of decoys)
    for (const t of targets) assert.equal(fromProject(decoy(t)), FRAMEWORK_CODE_DENY, decoy(t));
  const flagTargets = [`GH_REPO=${FW} gh release create v9 -R acme/x`, `gh release create v9 -R acme/x -R ${FW}`, `gh release create v9 --notes 'https://github.com/acme/x/pull/1' -R ${FW}`]; // prettier-ignore
  for (const cmd of flagTargets) assert.equal(fromProject(cmd), FRAMEWORK_CODE_DENY, cmd);
  const passes = [
    "gh api -X PUT repos/acme/x/contents/a.js -f message=m",
    "GH_REPO=acme/x gh api -X PUT repos/acme/x/contents/a.js -f message=m",
    "gh api -X PUT repos/{owner}/{repo}/contents/a.js -f message=m",
    "gh repo edit acme/x --description d",
    "gh pr merge https://github.com/acme/x/pull/5 --body 'after https://github.com/acme/y/pull/2'",
    "gh pr create -R acme/x --title t --body b",
  ];
  for (const cmd of passes) assert.equal(fromProject(cmd), null, cmd);
  assert.equal(commandRefusal(asFramework, `GH_REPO=acme/x gh api -X PUT repos/${FW}/contents/a.js -f message=m`, fwProject, deps), null); // prettier-ignore
  const segs = readShell(`gh pr merge --body 'see https://github.com/acme/x/pull/1' https://github.com/${FW}/pull/5`).segs; // prettier-ignore
  assert.equal(
    frameworkMergeIn(segs, project, install, FW),
    true,
    "the merge gate reads every PR URL",
  );
});

test("the hook's answer: edits and commands of a project session only; a read passes", () => {
  const env = { XENOMOON_PROJECT_DIR: project };
  const file = path.join(install, "ui", "a.js");
  /** @param {string} toolName @param {unknown} toolInput @param {Record<string, string>} [e] */
  const ask = (toolName, toolInput, e = env) =>
    hookRefusal({ toolName, toolInput, cwd: project, env: e, frameworkDir: install });
  assert.equal(ask("Edit", { file_path: file }), FRAMEWORK_CODE_DENY);
  assert.equal(ask("NotebookEdit", { notebook_path: file }), FRAMEWORK_CODE_DENY);
  assert.equal(ask("Bash", { command: `touch ${file}` }), FRAMEWORK_CODE_DENY);
  assert.equal(ask("Read", { file_path: file }), null);
  assert.equal(ask("Edit", { file_path: file }, {}), null, "no start folder: no project session");
});
