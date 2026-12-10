// frameworkOwnerEnv (#147) with an injected gh runner: never the real gh.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { run as exec } from "../cli/issuekit-lib.js";
import { frameworkOwnerEnv, urlRewriteRefusal } from "./gh-token.js";

/** @param {import("./gh-token.js").GhResult} result */
function fakeRun(result) {
  /** @type {string[][]} */
  const calls = [];
  /** @param {string[]} args */
  const run = (args) => (calls.push(args), result);
  return { run, calls };
}

/** A process env that carries the project's identity (as applyProjectGithubIdentity leaves it)
 * after one foreign GIT_CONFIG pair. */
const projectEnv = () => ({
  PATH: "/bin",
  GH_TOKEN: "project-token",
  GITHUB_TOKEN: "shell-token",
  GIT_CONFIG_COUNT: "3",
  GIT_CONFIG_KEY_0: "core.editor",
  GIT_CONFIG_VALUE_0: "vi",
  GIT_CONFIG_KEY_1: "credential.helper",
  GIT_CONFIG_VALUE_1: "",
  GIT_CONFIG_KEY_2: "credential.helper",
  GIT_CONFIG_VALUE_2: "!gh auth git-credential",
  XENOMOON_GH_IDENTITY: "project-user",
});

test("owner logged in: the owner's token only, the project's identity gone, base unchanged", () => {
  const base = projectEnv();
  const { run, calls } = fakeRun({ status: 0, stdout: "owner-token\n" });
  const r = frameworkOwnerEnv("owner/fw", { run, base });
  assert.deepEqual(calls, [["auth", "token", "--user", "owner"]]);
  assert.deepEqual("env" in r ? r.env : null, {
    PATH: "/bin",
    GH_TOKEN: "owner-token",
    GIT_CONFIG_COUNT: "3",
    GIT_CONFIG_KEY_0: "core.editor",
    GIT_CONFIG_VALUE_0: "vi",
    GIT_CONFIG_KEY_1: "credential.helper",
    GIT_CONFIG_VALUE_1: "",
    GIT_CONFIG_KEY_2: "credential.helper",
    GIT_CONFIG_VALUE_2: "!gh auth git-credential",
    GIT_TERMINAL_PROMPT: "0",
  });
  assert.deepEqual(base, projectEnv());
});

test("owner not logged in: a refusal naming gh auth login and the owner, no token, no env", () => {
  const { run } = fakeRun({ status: 1, stdout: "leaked-output" });
  const r = frameworkOwnerEnv("owner/fw", { run, base: projectEnv() });
  assert.equal("env" in r, false);
  const refusal = "refusal" in r ? r.refusal : "";
  assert.match(refusal, /gh auth login/);
  assert.match(refusal, /"owner"/);
  assert.doesNotMatch(refusal, /project-token|leaked-output|project's github user/);
});

test("a repo that is not owner/name is refused without calling gh", () => {
  const { run, calls } = fakeRun({ status: 0, stdout: "t" });
  assert.ok("refusal" in frameworkOwnerEnv("owner", { run }));
  assert.equal(calls.length, 0);
});

test("inherited ssh and askpass overrides are dropped and git never prompts", () => {
  const base = { ...projectEnv(), GIT_SSH_COMMAND: "ssh -i k", GIT_SSH: "s", GIT_ASKPASS: "a", SSH_ASKPASS: "b", GIT_TERMINAL_PROMPT: "1" }; // prettier-ignore
  const r = frameworkOwnerEnv("owner/fw", { run: fakeRun({ status: 0, stdout: "t" }).run, base });
  const env = "env" in r ? r.env : {};
  for (const k of ["GIT_SSH_COMMAND", "GIT_SSH", "GIT_ASKPASS", "SSH_ASKPASS"]) assert.equal(k in env, false, k); // prettier-ignore
  assert.equal(env.GIT_TERMINAL_PROMPT, "0");
});

const URL = "https://github.com/owner/fw.git";

/** A temp repo and a git env isolated from the machine's global and system config.
 * @param {(t: { dir: string, env: Record<string, string | undefined>, global: string }) => void} fn */
function withRepo(fn) {
  const dir = mkdtempSync(path.join(tmpdir(), "xm-rewrite-"));
  const global = path.join(dir, "global.gitconfig");
  writeFileSync(global, "");
  const env = { ...process.env, GIT_CONFIG_GLOBAL: global, GIT_CONFIG_NOSYSTEM: "1" };
  exec("git", ["init", "--quiet", dir], { env });
  try {
    fn({ dir, env, global });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("a repo insteadOf rewriting the HTTPS address refuses, naming the key; none: null", () => {
  withRepo(({ dir, env }) => {
    assert.equal(urlRewriteRefusal({ url: URL, dir, env, exec }), null);
    exec("git", ["-C", dir, "config", "url.git@github.com:.insteadOf", "https://github.com/"], { env }); // prettier-ignore
    const r = String(urlRewriteRefusal({ url: URL, dir, env, exec }));
    assert.match(r, /would not publish to https:\/\/github\.com\/owner\/fw\.git over HTTPS/);
    assert.match(r, /url\.git@github\.com:\.insteadof \(file:\.git\/config\)/);
  });
});

test("a global pushInsteadOf rewriting the address refuses too", () => {
  withRepo(({ dir, env, global }) => {
    writeFileSync(global, '[url "ssh://git@github.com/"]\n\tpushInsteadOf = https://github.com/owner/\n'); // prettier-ignore
    const r = String(urlRewriteRefusal({ url: URL, dir, env, exec }));
    assert.match(r, /url\.ssh:\/\/git@github\.com\/\.pushinsteadof/);
    assert.ok(r.includes(global), r);
  });
});

test("a rewrite that leaves the address unchanged passes", () => {
  withRepo(({ dir, env, global }) => {
    writeFileSync(global, '[url "https://github.com/"]\n\tinsteadOf = https://github.com/\n\tpushInsteadOf = https://github.com/\n'); // prettier-ignore
    assert.equal(urlRewriteRefusal({ url: URL, dir, env, exec }), null);
  });
});

test("the longest insteadOf wins: a longer identity rewrite passes, a longer SSH rewrite refuses", () => {
  withRepo(({ dir, env, global }) => {
    writeFileSync(global, '[url "git@github.com:"]\n\tinsteadOf = https://github.com/\n[url "https://github.com/owner/"]\n\tinsteadOf = https://github.com/owner/\n'); // prettier-ignore
    assert.equal(urlRewriteRefusal({ url: URL, dir, env, exec }), null);
    writeFileSync(global, '[url "https://github.com/"]\n\tinsteadOf = https://github.com/\n[url "ssh://git@github.com/owner/"]\n\tinsteadOf = https://github.com/owner/\n'); // prettier-ignore
    const r = String(urlRewriteRefusal({ url: URL, dir, env, exec }));
    assert.match(r, /url\.ssh:\/\/git@github\.com\/owner\/\.insteadof/);
  });
});
