import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { readGithubSettings } from "./project-settings.js";
import { HOOKS, childEnv, decisionOf, initRepo, skip } from "./commit-gate-test-support.js";

const GATE = path.join(HOOKS, "git-identity-gate.mjs");
const WANT = "dev@example.invalid";
const GOOD = "https://github.com/acme-co/acme-api.git";
const root = mkdtempSync(path.join(os.tmpdir(), "git-identity-gate-"));
after(() => {
  rmSync(root, { recursive: true, force: true });
});
writeFileSync(path.join(root, "empty.gitconfig"), "");
/** @type {NodeJS.ProcessEnv} */
const env = { ...childEnv(path.join(root, "none")), GIT_CONFIG_GLOBAL: path.join(root, "empty.gitconfig"), GIT_CONFIG_NOSYSTEM: "1" }; // prettier-ignore

/** A project repo `label` (user.email `email`) with a remote, its settings holding `github` when given.
 * @param {string} label @param {unknown} github @param {string} [email] */
function project(label, github, email = WANT) {
  const dir = path.join(root, label);
  initRepo(dir, label, env);
  for (const kv of [
    ["user.email", email],
    ["remote.origin.url", GOOD],
  ])
    // prettier-ignore
    assert.equal(spawnSync("git", ["-C", dir, "config", ...kv], { env }).status, 0);
  if (github !== undefined) {
    mkdirSync(path.join(dir, ".xenomoon"));
    writeFileSync(path.join(dir, ".xenomoon", "settings.json"), JSON.stringify({ github }));
  }
  return dir;
}
/** The `github.user` of the settings in `cwd`, or undefined: the marker a session started after
 * the identity was installed carries (gh-token.js). @param {string} cwd @returns {string | undefined} */
function installedUser(cwd) {
  try {
    return readGithubSettings(cwd)?.user;
  } catch {
    return undefined;
  }
}
/** The hook's run on `command` from `cwd`; `gate` defaults to the real one, `hookEnv` to ours plus
 * the identity marker of the project in `cwd` (unless `hookEnv` is given).
 * @param {string} command @param {string} cwd @param {string} [gate] @param {NodeJS.ProcessEnv} [hookEnv] */
function hook(command, cwd, gate = GATE, hookEnv) {
  const user = installedUser(cwd);
  const e = hookEnv ?? (user ? { ...env, XENOMOON_GH_IDENTITY: user } : env);
  const payload = JSON.stringify({ tool_name: "Bash", tool_input: { command }, cwd });
  return spawnSync("node", [gate], { input: payload, env: e, encoding: "utf8" });
}
/** Set (`git config`) or add a config pair in the repo `dir`. @param {string} dir @param {string[]} kv */
function conf(dir, ...kv) {
  assert.equal(spawnSync("git", ["-C", dir, "config", ...kv], { env }).status, 0);
}
/** @param {ReturnType<typeof hook>} r @param {string} label */
function silent(r, label) {
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, "", `${label}: ${r.stdout}`);
}
const block = (/** @type {boolean} */ owner) => ({ user: "acme-dev", commitEmail: WANT, noAgentPush: owner }); // prettier-ignore

test(
  "no github block: a commit with another email and a push are allowed silently",
  { skip },
  () => {
    const dir = project("none", undefined, "someone@example.invalid");
    for (const c of ["ls", "git commit -m x", "git push origin main"]) silent(hook(c, dir), c);
  },
);

test("block: a commit is judged with the git config of the folder it runs in", { skip }, () => {
  const dir = project("commit", block(false));
  initRepo(path.join(dir, "child"), "child", env); // user.email t@example.test
  silent(hook("git commit -m x", dir), "right email");
  silent(hook("ls -la", dir), "not git");
  const r = decisionOf(hook("cd child && git commit -m x", dir));
  assert.equal(r.decision, "deny");
  assert.match(
    r.reason,
    /author email t@example\.test .*git config user\.email dev@example\.invalid/,
  );
  assert.equal(decisionOf(hook('cd "$D" && git commit -m x', dir)).decision, "deny");
});

test(
  "block: noAgentPush refuses a push; without it an SSH push address or a non-repo folder is refused",
  { skip },
  () => {
    const owner = decisionOf(hook("git push origin main", project("owner", block(true))));
    assert.deepEqual([owner.decision, /owner's/.test(owner.reason)], ["deny", true]);
    const dir = project("push", block(false));
    silent(hook("git push origin main", dir), "HTTPS remote");
    spawnSync("git", ["-C", dir, "config", "url.git@github.com:.pushInsteadOf", "https://github.com/"], { env }); // prettier-ignore
    assert.match(decisionOf(hook("git push origin main", dir)).reason, /git@github\.com:acme-co/);
    mkdirSync(path.join(root, "plain"));
    const r = decisionOf(hook("git -C ../plain push origin", dir));
    assert.match(r.reason, /cannot be checked: .*plain is not a git repository/);
  },
);

test(
  "fail-closed: a broken block denies naming the file; an unloadable settings module asks",
  { skip },
  () => {
    const broken = decisionOf(hook("git commit -m x", project("broken", { user: 1 })));
    assert.equal(broken.decision, "deny");
    assert.match(broken.reason, /settings\.json: "github\.user" is invalid/);
    const hooks = path.join(root, "copy", "hooks");
    mkdirSync(hooks, { recursive: true });
    for (const f of ["git-identity-gate.mjs", "project-policy.mjs"]) copyFileSync(path.join(HOOKS, f), path.join(hooks, f)); // prettier-ignore
    writeFileSync(path.join(hooks, "framework-root.generated"), path.join(root, "nowhere"));
    const blind = decisionOf(hook("git commit -m x", project("blind", block(false)), path.join(hooks, "git-identity-gate.mjs"))); // prettier-ignore
    assert.equal(blind.decision, "ask");
    assert.match(blind.reason, /could not load ui\/lib\/github-context\.js/);
    silent(hook("ls", root, path.join(hooks, "git-identity-gate.mjs")), "not git, nothing loaded");
  },
);

const bot = (/** @type {boolean} */ owner) => ({ user: "acme-bot", commitEmail: WANT, noAgentPush: owner }); // prettier-ignore

test(
  "commit identity: user.email, author.email and GIT_AUTHOR_EMAIL each decide, each deny names the fix",
  { skip },
  () => {
    const dir = project("ident", bot(false));
    silent(hook("git commit -m x", dir), "equal user.email");
    conf(dir, "user.email", "other@example.invalid");
    const u = decisionOf(hook("git commit -m x", dir));
    assert.equal(u.decision, "deny");
    assert.match(u.reason, /other@example\.invalid .*git config user\.email dev@example\.invalid/);
    conf(dir, "user.email", WANT);
    conf(dir, "author.email", "other@example.invalid");
    const a = decisionOf(hook("git commit -m x", dir));
    assert.equal(a.decision, "deny");
    assert.match(a.reason, /git config author\.email dev@example\.invalid/);
    conf(dir, "--unset", "author.email");
    silent(hook("git commit -m x", dir), "author.email unset again");
    const e = decisionOf(hook("GIT_AUTHOR_EMAIL=other@example.invalid git commit -m x", dir));
    assert.equal(e.decision, "deny");
    assert.match(e.reason, /GIT_AUTHOR_EMAIL/);
    silent(hook(`GIT_AUTHOR_EMAIL=${WANT} git commit -m x`, dir), "env equal");
    conf(dir, "user.email", "other@example.invalid");
    const away = decisionOf(hook(`cd ${dir} && git commit -m x`, root)); // cwd outside the project
    assert.equal(away.decision, "deny");
    silent(hook(`cd ${dir} && git status`, root), "cd into the project, no commit");
  },
);

test(
  "workspace: a non-git parent holds the block, the child repo's own config is judged",
  { skip },
  () => {
    const parent = path.join(root, "ws");
    mkdirSync(path.join(parent, ".xenomoon"), { recursive: true });
    writeFileSync(path.join(parent, ".xenomoon", "settings.json"), JSON.stringify({ github: bot(false) })); // prettier-ignore
    const repos = [{ name: "acme-api", path: "acme-api", remote: GOOD }];
    writeFileSync(path.join(parent, ".xenomoon", "workspace.json"), JSON.stringify({ version: 1, repos })); // prettier-ignore
    const child = path.join(parent, "acme-api");
    initRepo(child, "child", env);
    conf(child, "user.email", WANT);
    silent(hook("cd acme-api && git commit -m x", parent), "child email equal");
    conf(child, "user.email", "other@example.invalid");
    const r = decisionOf(hook("cd acme-api && git commit -m x", parent));
    assert.equal(r.decision, "deny");
    assert.match(r.reason, /other@example\.invalid .*git config user\.email dev@example\.invalid/);
  },
);

test(
  "push: the owner's push is refused; only an HTTPS GitHub push address passes, as git resolves it",
  { skip },
  () => {
    const o = decisionOf(hook("git push origin main", project("push-owner", bot(true))));
    assert.equal(o.decision, "deny");
    assert.match(o.reason, /owner's in this project/);
    const dir = project("push-table", bot(false));
    silent(hook("git push origin main", dir), "HTTPS origin");
    conf(dir, "remote.origin.url", "git@github.com:acme-co/acme-api.git");
    assert.match(decisionOf(hook("git push origin main", dir)).reason, /git@github\.com:acme-co\/acme-api\.git, which is not an HTTPS GitHub address/); // prettier-ignore
    conf(dir, "remote.origin.url", GOOD);
    conf(dir, "url.git@github.com:.insteadOf", "https://github.com/");
    assert.match(
      decisionOf(hook("git push origin main", dir)).reason,
      /not an HTTPS GitHub address/,
    );
    conf(dir, "--unset", "url.git@github.com:.insteadOf");
    silent(hook("git push origin main", dir), "rewrite removed");
    conf(dir, "--add", "remote.origin.pushurl", GOOD);
    conf(dir, "--add", "remote.origin.pushurl", "https://github.com/acme-co/other.git");
    const two = decisionOf(hook("git push origin main", dir));
    assert.equal(two.decision, "deny");
    assert.match(two.reason, /which has 2 push addresses/);
  },
);

test(
  "off switch and failures: no block is silent; broken settings deny; unreadable payload asks",
  { skip },
  () => {
    const dir = project("off", undefined, "someone@example.invalid");
    conf(dir, "remote.origin.url", "git@github.com:acme-co/acme-api.git");
    for (const c of ["git commit -m x", "git push origin main"]) silent(hook(c, dir), c);
    const bad = project("bad-json", bot(false));
    writeFileSync(path.join(bad, ".xenomoon", "settings.json"), '{ "github": { not json');
    const b = decisionOf(hook("git commit -m x", bad));
    assert.equal(b.decision, "deny");
    assert.match(b.reason, /settings\.json/);
    const raw = spawnSync("node", [GATE], { input: "not json", env, encoding: "utf8" });
    assert.equal(decisionOf(raw).decision, "ask");
  },
);

test(
  "a command with no git or gh word never runs git, even in a project with a block",
  { skip },
  () => {
    const bin = path.join(root, "spy-bin");
    mkdirSync(bin);
    const marker = path.join(root, "git-was-called");
    writeFileSync(path.join(bin, "git"), `#!/bin/sh\ntouch "${marker}"\nexit 1\n`, { mode: 0o755 });
    const spyEnv = { ...env, XENOMOON_GH_IDENTITY: "acme-bot", PATH: `${bin}${path.delimiter}${env["PATH"]}` }; // prettier-ignore
    const dir = project("spy", bot(false));
    for (const c of ["ls -la", "echo commit push", "cat .gitignore"]) {
      silent(hook(c, dir, GATE, spyEnv), c);
      assert.equal(existsSync(marker), false, `${c} ran git`);
    }
    // Any git word is read now (an alias `git x` may push): `git status` and a quoted "git push"
    // pass the word test and are still silent.
    silent(hook("git status", dir, GATE, spyEnv), "git status");
    silent(hook('echo "git push"', dir, GATE, spyEnv), "quoted push word");
    rmSync(marker, { force: true });
    hook("git commit -m x", dir, GATE, spyEnv); // proves the stand-in is reachable
    assert.equal(existsSync(marker), true, "the stand-in is not first on PATH");
  },
);

test(
  "round 1: a configured alias, an alias set on the line and an extraheader in config are denied",
  { skip },
  () => {
    const dir = project("alias-hook", bot(false));
    conf(dir, "remote.origin.url", "git@github.com:acme-co/acme-api.git");
    conf(dir, "alias.x", "push");
    assert.match(decisionOf(hook("git x origin main", dir)).reason, /not an HTTPS GitHub/);
    conf(dir, "remote.origin.url", GOOD);
    silent(hook("git x origin main", dir), "alias to push, HTTPS remote");
    assert.match(decisionOf(hook("git -c alias.y=push y", dir)).reason, /defines a git alias/);
    assert.match(decisionOf(hook("git --attr-source HEAD --frob status", dir)).reason, /could not read which git command/); // prettier-ignore
    conf(dir, "http.https://github.com/.extraheader", "X-Test: synthetic");
    assert.match(
      decisionOf(hook("git push origin main", dir)).reason,
      /extraheader.*--show-origin/,
    );
  },
);

test(
  "round 1: the session marker must match the settings' github.user for a commit or push",
  { skip },
  () => {
    const dir = project("marker", bot(false));
    const withMarker = (/** @type {string | undefined} */ m) => (m === undefined ? env : { ...env, XENOMOON_GH_IDENTITY: m }); // prettier-ignore
    for (const m of ["acme-old", undefined]) {
      const r = decisionOf(hook("git commit -m x", dir, GATE, withMarker(m)));
      assert.equal(r.decision, "deny", `marker ${m}`);
      assert.match(r.reason, /restart the project server/);
      silent(hook("git status", dir, GATE, withMarker(m)), `git status, marker ${m}`);
    }
    silent(hook("git commit -m x", dir, GATE, withMarker("acme-bot")), "matching marker");
    const gone = project("marker-gone", undefined);
    assert.match(decisionOf(hook("git push origin main", gone, GATE, withMarker("acme-bot"))).reason, /restart/); // prettier-ignore
    silent(hook("git push origin main", gone, GATE, env), "no block, no marker");
  },
);
