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

test("a webapp project's origin is read once; another domain or no origin gives null", () => {
  /** @type {string[]} */
  const calls = [];
  const weeklyOf = makeWeeklyLink({
    run: (dir, args) => {
      calls.push(`${dir} ${args.join(" ")}`);
      return dir === "/p/alpha-app"
        ? { status: 0, stdout: "git@github.com:acme/alpha-app.git\n" }
        : { status: 2, stdout: "" };
    },
  });
  assert.equal(weeklyOf("/p/alpha-app", "webapp"), LINK);
  assert.equal(weeklyOf("/p/alpha-app", "webapp"), LINK);
  assert.equal(weeklyOf("/p/alpha-site", "webapp"), null);
  assert.equal(weeklyOf("/p/alpha-site", "webapp"), null);
  assert.equal(weeklyOf("/p/alpha-app", "expoapp"), null);
  assert.equal(weeklyOf("/p/alpha-app", null), null);
  assert.deepEqual(calls, [
    "/p/alpha-app remote get-url origin",
    "/p/alpha-site remote get-url origin",
  ]);
});
