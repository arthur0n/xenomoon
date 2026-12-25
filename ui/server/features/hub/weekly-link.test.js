import assert from "node:assert/strict";
import { test } from "node:test";
import { makeWeeklyLink, weeklyUrl } from "./weekly-link.js";

const LINK =
  "https://github.com/acme/alpha-app/issues?q=is%3Aissue%20is%3Aopen%20label%3Aweekly-health";

test("an https, ssh or scp GitHub origin gives the repo's open weekly-health issues", () => {
  for (const origin of [
    "https://github.com/acme/alpha-app.git\n",
    "ssh://git@github.com/acme/alpha-app",
    "git@github.com:acme/alpha-app.git",
  ])
    assert.equal(weeklyUrl(origin), LINK, origin);
});

test("an origin on another host or a local path gives no link", () => {
  assert.equal(weeklyUrl("https://gitlab.com/acme/alpha-app.git"), null);
  assert.equal(weeklyUrl("/srv/git/alpha-app"), null);
});

const TREE =
  "ls-tree --name-only origin/main -- .github/workflows/weekly-health.yml .github/scripts/weekly-health.mjs";

/**
 * A fake git: every project has a GitHub origin; `trees` says what `ls-tree` prints per project.
 * @param {Record<string, string>} trees @param {string[]} calls
 */
const fakeGit = (trees, calls) => (/** @type {string} */ dir, /** @type {string[]} */ args) => {
  calls.push(`${dir} ${args.join(" ")}`);
  if (args[0] === "remote")
    return dir === "/p/no-origin"
      ? { status: 2, stdout: "" }
      : { status: 0, stdout: "git@github.com:acme/alpha-app.git\n" };
  const out = trees[dir];
  return out === undefined ? { status: 128, stdout: "" } : { status: 0, stdout: out };
};

test("a webapp project is read once; another domain or no origin gives null", () => {
  /** @type {string[]} */
  const calls = [];
  const both = ".github/workflows/weekly-health.yml\n.github/scripts/weekly-health.mjs\n";
  const weeklyOf = makeWeeklyLink({
    run: fakeGit({ "/p/alpha-app": both }, calls),
    defaultBranch: () => "main",
  });
  assert.equal(weeklyOf("/p/alpha-app", "webapp"), LINK);
  assert.equal(weeklyOf("/p/alpha-app", "webapp"), LINK);
  assert.equal(weeklyOf("/p/no-origin", "webapp"), null);
  assert.equal(weeklyOf("/p/no-origin", "webapp"), null);
  assert.equal(weeklyOf("/p/alpha-app", "expoapp"), null);
  assert.equal(weeklyOf("/p/alpha-app", null), null);
  assert.deepEqual(calls, [
    "/p/alpha-app remote get-url origin",
    `/p/alpha-app ${TREE}`,
    "/p/no-origin remote get-url origin",
  ]);
});

test("no link unless both weekly files are on the project's main branch", () => {
  /** @type {string[]} */
  const calls = [];
  const trees = {
    "/p/only-workflow": ".github/workflows/weekly-health.yml\n",
    "/p/none": "",
    "/p/alpha-site": ".github/workflows/weekly-health.yml\n.github/scripts/weekly-health.mjs\n",
  };
  const weeklyOf = makeWeeklyLink({
    run: fakeGit(trees, calls),
    defaultBranch: (dir) => (dir === "/p/no-default" ? null : "main"),
  });
  assert.equal(weeklyOf("/p/only-workflow", "webapp"), null);
  assert.equal(weeklyOf("/p/none", "webapp"), null);
  assert.equal(weeklyOf("/p/no-fetch", "webapp"), null);
  assert.equal(weeklyOf("/p/no-default", "webapp"), null);
  assert.equal(weeklyOf("/p/alpha-site", "webapp"), LINK);
  assert.equal(calls.filter((c) => c.startsWith("/p/no-default ls-tree")).length, 0);
});
