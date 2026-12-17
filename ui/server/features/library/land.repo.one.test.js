// A project of one repo keeps its land list as before #198: no repo on a target, so none on an entry.
import { test } from "node:test";
import assert from "node:assert/strict";
import { landTargets } from "./land.repo.js";

test("a one-child workspace lands with no repo name; two children keep theirs", () => {
  const one = landTargets("7", [], [{ name: "alpha-app", dir: "/w/alpha-app/c", why: "" }]);
  assert.deepEqual(
    one.targets.map((t) => t.name),
    [null],
  );
  const two = landTargets(
    "7",
    [],
    [
      { name: "alpha-app", dir: "/w/alpha-app/c", why: "" },
      { name: "alpha-site", dir: "/w/alpha-site/c", why: "" },
    ],
  );
  assert.deepEqual(
    two.targets.map((t) => t.name),
    ["alpha-app", "alpha-site"],
  );
});
