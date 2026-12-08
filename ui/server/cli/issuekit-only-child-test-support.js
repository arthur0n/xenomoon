// Shared fixture of the issuekit-{plumb,push,cleanup}.only-child tests (#140): a workspace parent
// with a one- or two-child manifest, a child git repo with a local bare origin, and a fake `gh`
// that logs "<cwd>|<argv>". Each test says its own gh answers, settings and git history.
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

export const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), "issuekit.js");
export const ISSUES = "acme-co/acme-issues";

/** @typedef {{ status: number | null, out: string, err: string, gh: string }} Run */
/** `prefix`: temp folder name. `cases`: `case` arms of the fake gh. `settings`: the parent's
 * settings.json content. `history`: builds the child repo, given a `git` runner in the child
 * (identity set) and the bare origin's path.
 * @typedef {{ prefix: string, cases: string, settings: object,
 *   history: (git: (...args: string[]) => void, remote: string, child: string) => void }} Fixture */

/** A workspace parent whose manifest lists the child `acme-api` plus `extra`.
 * @param {Fixture} fx @param {string[]} extra */
export function workspace(fx, extra) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), fx.prefix)));
  const child = path.join(root, "acme-api");
  const bin = path.join(root, "bin");
  for (const d of [path.join(root, ".xenomoon"), child, bin, path.join(root, "home")]) mkdirSync(d);
  writeFileSync(path.join(bin, "gh"), `#!/bin/sh\necho "$(pwd -P)|$*" >> "$IK_LOG"\ncase "$*" in${fx.cases}\nesac\nexit 0\n`, { mode: 0o755 }); // prettier-ignore
  const repos = ["acme-api", ...extra].map((n) => ({ name: n, path: n, remote: `git@github.com:acme-co/${n}.git` })); // prettier-ignore
  writeFileSync(path.join(root, ".xenomoon", "workspace.json"), JSON.stringify({ version: 1, repos })); // prettier-ignore
  writeFileSync(path.join(root, ".xenomoon", "settings.json"), JSON.stringify(fx.settings));
  const vars = { PATH: `${bin}:${process.env.PATH ?? ""}`, XENOMOON_GH_IDENTITY: "acme-bot", HOME: path.join(root, "home"), GIT_CONFIG_NOSYSTEM: "1" }; // prettier-ignore
  const git = (/** @type {string[]} */ ...args) => {
    const r = spawnSync("git", ["-c", "user.name=Dev", "-c", "user.email=dev@example.invalid", ...args], { cwd: child, env: vars, encoding: "utf8" }); // prettier-ignore
    assert.equal(r.status, 0, r.stderr);
  };
  const remote = path.join(root, "remote.git");
  spawnSync("git", ["init", "-q", "--bare", remote]);
  fx.history(git, remote, child);
  let runs = 0;
  /** Run node with `args` in `cwd` (runs may overlap: each has its own gh log); its exit code,
   * stdout, stderr and gh log. @param {string} cwd @param {string[]} args @returns {Promise<Run>} */
  const node = (cwd, args) => {
    const log = path.join(root, `gh-${runs++}.log`);
    writeFileSync(log, "");
    const p = spawn(process.execPath, args, { cwd, env: { ...vars, IK_LOG: log } });
    let out = "";
    let err = "";
    p.stdout.on("data", (/** @type {Buffer} */ d) => (out += d.toString()));
    p.stderr.on("data", (/** @type {Buffer} */ d) => (err += d.toString()));
    return new Promise((done) => {
      p.on("close", (status) => {
        done({ status, out, err, gh: readFileSync(log, "utf8") });
      });
    });
  };
  /** The same for `issuekit <args>`. @param {string} cwd @param {string[]} args */
  const issuekit = (cwd, args) => node(cwd, [CLI, ...args]);
  return { root, child, issuekit, node };
}
