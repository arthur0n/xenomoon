// push-check at the parent of a one-child workspace (#140) behaves exactly as inside the child:
// same gh argv, same folder gh starts in, same receipt and exit code; the parent's settings
// (`noAgentPush`) are found from the child. Two children: stops as before. Fake `gh` logs "<cwd>|<argv>".
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { ISSUES, workspace as build } from "./issuekit-only-child-test-support.js";
/** @typedef {import("./issuekit-only-child-test-support.js").Run} Run */
const CASES = `
  "issue view "*) echo '{"labels":[],"comments":[],"body":"no contract"}' ;;
  "pr list "*|"run list "*) echo '[]' ;;`;
const ROWS = [["push-check"], ["push-check", "fix/7-thing", "--remote", "origin"]];

/** @param {string[]} extra */
const workspace = (extra) =>
  build(
    {
      prefix: "ik-only-push-",
      cases: CASES,
      settings: {
        github: {
          user: "acme-bot",
          commitEmail: "dev@example.invalid",
          issuesRepo: ISSUES,
          noAgentPush: true,
        },
        waysOfWorking: { way: "pr-into-main", main: "main", goLive: "none" },
      },
      history(git, remote) {
        git("init", "-q", "-b", "fix/7-thing");
        git("commit", "-q", "--allow-empty", "-m", "start");
        git("remote", "add", "origin", remote);
        git("push", "-q", "-u", "origin", "fix/7-thing", "fix/7-thing:main");
        git("commit", "-q", "--allow-empty", "-m", "Fix the thing (issue 7)");
      },
    },
    extra,
  );

const ONE = workspace([]);
const TWO = workspace(["acme-web"]);
after(() => {
  for (const w of [ONE, TWO]) rmSync(w.root, { recursive: true, force: true });
});

test("one child: push-check at the parent gives the gh argv, gh folder, receipt and exit code it gives in the child", async () => {
  const inChild = await Promise.all(ROWS.map((args) => ONE.issuekit(ONE.child, args)));
  const atParent = await Promise.all(ROWS.map((args) => ONE.issuekit(ONE.root, args)));
  ROWS.forEach((args, i) => {
    const want = /** @type {Run} */ (inChild[i]);
    assert.equal(want.status, 0, `${args.join(" ")}: ${want.err}`);
    // The parent's noAgentPush was found from the child: the push is handed to the owner.
    assert.match(want.out, new RegExp(`PASS ✓ — ready for the owner\\. .* in ${ONE.root}/\\.xenomoon/settings\\.json`)); // prettier-ignore
    assert.ok(want.gh, args.join(" "));
    for (const line of want.gh.split("\n").filter(Boolean))
      assert.ok(line.startsWith(`${ONE.child}|`), `${args.join(" ")}: ${line}`);
    assert.deepEqual(atParent[i], want, args.join(" "));
  });
});

test("two children: push-check at the parent stops as before, naming no repo", async () => {
  const runs = await Promise.all(ROWS.map((args) => TWO.issuekit(TWO.root, args)));
  ROWS.forEach((args, i) => {
    const r = /** @type {Run} */ (runs[i]);
    assert.deepEqual([r.status, r.err], [1, "issuekit: No repo. Pass --repo owner/name, run `issuekit init`, or run inside a GitHub repo.\n"], args.join(" ")); // prettier-ignore
  });
});

test("one child: the settings are the PARENT's; a settings file planted in the child is not read", async () => {
  const w = workspace([]);
  try {
    mkdirSync(path.join(w.child, ".xenomoon"));
    writeFileSync(path.join(w.child, ".xenomoon", "settings.json"), JSON.stringify({ github: { user: "other-bot", commitEmail: "other@example.invalid", noAgentPush: false } })); // prettier-ignore
    const [check, atParent, inChild] = /** @type {[Run, Run, Run]} */ (
      await Promise.all([
        w.issuekit(w.root, ["push-check"]),
        w.issuekit(w.root, ["pr", "merge", "5"]),
        w.issuekit(w.child, ["pr", "merge", "5"]),
      ])
    );
    const file = `${w.root}/.xenomoon/settings.json`;
    assert.match(check.out, new RegExp(`ready for the owner\\. .* in ${file}`));
    for (const r of [atParent, inChild]) {
      assert.equal(r.status, 1, r.err);
      assert.match(r.err, new RegExp(`writes to the remote and is refused: .* true in ${file},`));
      assert.equal(r.gh, ""); // refused before any gh call
    }
  } finally {
    rmSync(w.root, { recursive: true, force: true });
  }
});
