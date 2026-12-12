// cleanup and branch contained at the parent of a one-child workspace (#140) behave exactly as
// inside the child: same gh argv, same folder gh starts in, same output and exit code. Two
// children: stops as before. Fake `gh` logs "<cwd>|<argv>".
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { CLI, workspace as build } from "./issuekit-only-child-test-support.js";
/** @typedef {import("./issuekit-only-child-test-support.js").Run} Run */
const CASES = `
  "api repos/acme-co/acme-api --jq "*) echo true ;;`;
const ROWS = [["cleanup"], ["branch", "contained", "feature"]];

/** @param {string[]} extra */
const workspace = (extra) =>
  build(
    {
      prefix: "ik-only-cleanup-",
      cases: CASES,
      settings: {
        github: { user: "acme-bot", commitEmail: "dev@example.invalid" },
        waysOfWorking: { way: "pr-into-main", main: "main", goLive: "none" },
      },
      history(git, remote, child) {
        git("init", "-q", "-b", "main");
        writeFileSync(path.join(child, "a.txt"), "a\n");
        git("add", "a.txt");
        git("commit", "-q", "-m", "start");
        git("branch", "feature");
        git("remote", "add", "origin", remote);
        git("push", "-q", "-u", "origin", "main", "feature");
      },
    },
    extra,
  );

const ONE = workspace([]);
const TWO = workspace(["acme-web"]);
after(() => {
  for (const w of [ONE, TWO]) rmSync(w.root, { recursive: true, force: true });
});

test("one child: cleanup and branch contained at the parent give the gh argv, gh folder, output and exit code they give in the child", async () => {
  const inChild = await Promise.all(ROWS.map((args) => ONE.issuekit(ONE.child, args)));
  const atParent = await Promise.all(ROWS.map((args) => ONE.issuekit(ONE.root, args)));
  ROWS.forEach((args, i) => {
    const want = /** @type {Run} */ (inChild[i]);
    assert.equal(want.status, 0, `${args.join(" ")}: ${want.err}`);
    // Every gh call started in the child (`branch contained` makes none: git only).
    for (const line of want.gh.split("\n").filter(Boolean))
      assert.ok(line.startsWith(`${ONE.child}|`), `${args.join(" ")}: ${line}`);
    assert.deepEqual(atParent[i], want, args.join(" "));
  });
  assert.match(inChild[0]?.out ?? "", /delete_branch_on_merge: on for acme-co\/acme-api/);
});

test("two children: cleanup and branch contained at the parent stop as before", async () => {
  const runs = await Promise.all(ROWS.map((args) => TWO.issuekit(TWO.root, args)));
  assert.deepEqual(runs.map((r) => [r.status, r.err]), [
    [1, "issuekit: fatal: not a git repository (or any of the parent directories): .git\n"],
    [1, "issuekit: No repo. Pass --repo owner/name, run `issuekit init`, or run inside a GitHub repo.\n"],
  ]); // prettier-ignore
});

test("one child: two verbs one after the other in one process at the parent give what each gives alone", async () => {
  // The script imports the verbs, runs them from the parent and prints the process folder after each.
  const verbs = { contained: 'cmdBranchContained("feature", {})', cleanup: "await cmdCleanup({})" };
  const url = pathToFileURL(path.join(path.dirname(CLI), "issuekit-cleanup.js")).href;
  const script = (/** @type {Array<keyof typeof verbs>} */ names) =>
    `import { cmdBranchContained, cmdCleanup } from ${JSON.stringify(url)};\n` +
    names.map((n) => `console.log("--${n}");${verbs[n]};console.log("cwd " + process.cwd());`).join("\n"); // prettier-ignore
  const run = (/** @type {Array<keyof typeof verbs>} */ names) =>
    ONE.node(ONE.root, ["--input-type=module", "-e", script(names)]);
  const [a, b, both] = /** @type {[Run, Run, Run]} */ (
    await Promise.all([run(["contained"]), run(["cleanup"]), run(["contained", "cleanup"])])
  );
  for (const r of [a, b, both]) assert.equal(r.status, 0, r.err);
  const part = (/** @type {Run} */ r, /** @type {string} */ name) =>
    r.out.split(`--${name}\n`)[1]?.split("cwd ")[0];
  assert.ok(part(a, "contained") && part(b, "cleanup"));
  assert.equal(part(both, "contained"), part(a, "contained"));
  assert.equal(part(both, "cleanup"), part(b, "cleanup"));
  assert.match(both.out, new RegExp(`cwd ${ONE.child}\\n[^]*cwd ${ONE.child}\\n$`));
  assert.equal(both.gh, a.gh + b.gh);
});
