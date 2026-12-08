// The CLI's entry step (#140 G2): the binding is checked before any flag, `--user` cannot move a
// project with a block, and a shell the project server did not start gets the block user's token.
// The gh runner is injected (never the real gh); one end-to-end run uses a fake gh on PATH.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { enterProjectIdentity, projectGithub } from "./issuekit-lib.js";

const ROOT = realpathSync(mkdtempSync(path.join(tmpdir(), "ik-identity-")));
after(() => {
  rmSync(ROOT, { recursive: true, force: true });
});
const TOKEN = "synthetic-project-token";
const BLOCK = { user: "acme-bot", commitEmail: "dev@example.invalid" };
let n = 0;

/** A project folder whose settings hold `settings` (none when undefined). @param {unknown} [settings] */
function project(settings) {
  const dir = path.join(ROOT, `p${n++}`);
  mkdirSync(path.join(dir, ".xenomoon"), { recursive: true });
  if (settings !== undefined)
    writeFileSync(path.join(dir, ".xenomoon", "settings.json"), JSON.stringify(settings));
  return dir;
}

/** A gh runner logging every argv; `auth token` answers TOKEN, or fails when `ok` is false. */
function fakeGh(ok = true) {
  /** @type {string[][]} */
  const calls = [];
  /** @param {string[]} args */
  const run = (args) => {
    calls.push(args);
    return ok ? { status: 0, stdout: `${TOKEN}\n` } : { status: 1, stdout: "" };
  };
  return { run, calls };
}

/** @param {string} verb @param {Record<string, string | boolean | undefined>} flags
 * @param {string} cwd @param {Record<string, string | undefined>} env @param {boolean} [ok] */
function enter(verb, flags, cwd, env, ok = true) {
  const gh = fakeGh(ok);
  enterProjectIdentity(verb, flags, { cwd, env, run: gh.run });
  return gh.calls;
}

test("a shell without the marker gets the block user's token; with the marker for that user nothing runs", () => {
  const dir = project({ github: BLOCK });
  /** @type {Record<string, string | undefined>} */
  const bare = {};
  assert.deepEqual(enter("search", {}, dir, bare), [["auth", "token", "--user", "acme-bot"]]);
  assert.equal(bare.GH_TOKEN, TOKEN);
  assert.equal(bare.XENOMOON_GH_IDENTITY, "acme-bot");
  const started = { XENOMOON_GH_IDENTITY: "acme-bot", GH_TOKEN: "kept" };
  assert.deepEqual(enter("search", {}, dir, started), []);
  assert.deepEqual(started, { XENOMOON_GH_IDENTITY: "acme-bot", GH_TOKEN: "kept" });
});

test("a marker naming another user is replaced; no block clears a stale one without gh", () => {
  const dir = project({ github: BLOCK });
  /** @type {Record<string, string | undefined>} */
  const other = { XENOMOON_GH_IDENTITY: "acme-other", GH_TOKEN: "other-token" };
  assert.deepEqual(enter("pr", {}, dir, other), [["auth", "token", "--user", "acme-bot"]]);
  assert.equal(other.GH_TOKEN, TOKEN);
  /** @type {Record<string, string | undefined>} */
  const stale = { XENOMOON_GH_IDENTITY: "acme-other", GH_TOKEN: "other-token" };
  assert.deepEqual(enter("pr", {}, project(), stale), []);
  assert.deepEqual(stale, {});
});

test("a failed token lookup stops the verb with the not-logged-in message", () => {
  const dir = project({ github: BLOCK });
  assert.throws(() => enter("search", {}, dir, {}, false), /"acme-bot" is not logged in/);
});

test("--user: another user is refused before gh; the block's own user is dropped; no block keeps it", () => {
  const dir = project({ github: BLOCK });
  const gh = fakeGh();
  const want = "this project's GitHub user is `acme-bot`; --user cannot change it; drop the flag";
  assert.throws(() => { enterProjectIdentity("close", { user: "acme-human" }, { cwd: dir, env: {}, run: gh.run }); }, { message: want }); // prettier-ignore
  assert.deepEqual(gh.calls, []);
  /** @type {Record<string, string | boolean | undefined>} */
  const same = { user: "acme-bot" };
  enter("close", same, dir, { XENOMOON_GH_IDENTITY: "acme-bot" });
  assert.equal("user" in same, false, "no gh auth switch follows");
  /** @type {Record<string, string | boolean | undefined>} */
  const plain = { user: "acme-human" };
  enter("close", plain, project(), {});
  assert.equal(plain.user, "acme-human");
});

test("a malformed block stops every verb, --repo and --user given, local verbs too; a valid one passes", () => {
  const broken = project({ github: { ...BLOCK, issuesRepo: "not a repo" } });
  const flags = { repo: "acme-co/acme-api", user: "acme-bot" };
  for (const verb of ["search", "fingerprint"])
    assert.throws(() => enter(verb, { ...flags }, broken, {}), /\.xenomoon[/\\]settings\.json/, verb); // prettier-ignore
  assert.doesNotThrow(() => enter("search", { ...flags }, project({ github: BLOCK }), {}));
});

test("a local verb (fingerprint) installs nothing", () => {
  /** @type {Record<string, string | undefined>} */
  const env = {};
  assert.deepEqual(enter("fingerprint", {}, project({ github: BLOCK }), env), []);
  assert.deepEqual(env, {});
});

test("G5: projectGithub refuses a token installed for a user the settings no longer name", () => {
  const dir = project({ github: BLOCK });
  const before = process.env.XENOMOON_GH_IDENTITY;
  try {
    process.env.XENOMOON_GH_IDENTITY = "acme-old";
    assert.throws(() => projectGithub(dir, null), { message: /changed from acme-old to acme-bot; restart the project server/ }); // prettier-ignore
    assert.throws(() => projectGithub(project(), null), /acme-old was removed/);
    process.env.XENOMOON_GH_IDENTITY = "acme-bot";
    assert.equal(projectGithub(dir, null)?.user, "acme-bot");
  } finally {
    if (before === undefined) delete process.env.XENOMOON_GH_IDENTITY;
    else process.env.XENOMOON_GH_IDENTITY = before;
  }
});

test("end to end: issuekit from a shell without the marker runs gh with the block user's token", () => {
  const dir = project({ github: { ...BLOCK, issuesRepo: "acme-co/acme-issues" } });
  const bin = path.join(dir, "bin");
  const log = path.join(dir, "gh.log");
  mkdirSync(bin);
  const gh = `#!/bin/sh\necho "\${GH_TOKEN:-none}|$*" >> "${log}"\ncase "$*" in\n  "auth token "*) echo ${TOKEN} ;;\n  *) echo '[]' ;;\nesac\n`; // prettier-ignore
  writeFileSync(path.join(bin, "gh"), gh, { mode: 0o755 });
  const cli = fileURLToPath(new URL("./issuekit.js", import.meta.url));
  const home = path.join(ROOT, "home"); // not the project: ~/.xenomoon is the user's own folder
  mkdirSync(home, { recursive: true });
  const env = { PATH: `${bin}${path.delimiter}${String(process.env.PATH)}`, HOME: home };
  /** @param {string[]} args */
  const run = (args) => spawnSync(process.execPath, [cli, ...args], { cwd: dir, env, encoding: "utf8" }); // prettier-ignore
  const ok = run(["search", "blank"]);
  assert.equal(ok.status, 0, ok.stderr);
  const lines = readFileSync(log, "utf8").trim().split("\n");
  assert.equal(lines[0], "none|auth token --user acme-bot");
  assert.match(
    lines[1] ?? "",
    new RegExp(`^${TOKEN}\\|search issues blank -R acme-co/acme-issues`),
  );
  rmSync(log);
  const refused = run(["search", "blank", "--user", "acme-human"]);
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /--user cannot change it/);
  assert.equal(spawnSync("test", ["-e", log]).status, 1, "no gh call at all");
});
