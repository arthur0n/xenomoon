// `issuekit worktree N --repo X` in a two-repo project (#140 G3): worktree is a code verb, so an X
// that is not the code repo is refused before git or gh runs. The project is no git repo: a run
// that passed the check would stop at the next step, "not in a git repository", instead.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { cmdWorktree } from "./issuekit-worktree.js";
import { asProjectServer } from "../core/gh-identity-test-support.js";

after(asProjectServer("acme-bot")); // the project server installed the block user (#140)

const DIR = realpathSync(mkdtempSync(path.join(tmpdir(), "ik-wt-flag-")));
const START = process.cwd();
after(() => {
  process.chdir(START);
  rmSync(DIR, { recursive: true, force: true });
});
mkdirSync(path.join(DIR, ".xenomoon"));
const github = { user: "acme-bot", commitEmail: "dev@example.invalid", issuesRepo: "acme-co/acme-issues" }; // prettier-ignore
writeFileSync(path.join(DIR, ".xenomoon", "settings.json"), JSON.stringify({ github }));
writeFileSync(path.join(DIR, ".issuekit.json"), JSON.stringify({ repo: "acme-co/acme-api" }));

test("--repo naming another repo is refused before any git; the code repo passes the check", () => {
  process.chdir(DIR);
  const refusal = "this project keeps issues in acme-co/acme-issues and code in acme-co/acme-api; --repo cannot move a worktree; drop the flag."; // prettier-ignore
  for (const repo of ["acme-co/unrelated", "acme-co/acme-issues"])
    assert.throws(
      () => {
        cmdWorktree(["5"], { repo });
      },
      { message: refusal },
      repo,
    );
  assert.throws(() => { cmdWorktree(["5"], { repo: "acme-co/acme-api" }); }, /^Error: worktree: not in a git repository/); // prettier-ignore
});
