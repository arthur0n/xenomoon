// issuekit inside a multi-repo workspace (#37, probe #35 items 7 and 11): a `.issuekit.json` at the
// workspace parent must not pin every child repo, and a child reads the parent's branch model.
// Temp dirs only; every case resolves without gh (GitHub remotes name the repo).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { resolveRepo } from "./issuekit-lib.js";
import { branchDoctrine } from "./issuekit-push.js";
import { prTarget, promoteLane } from "./issuekit-plumb.js";
import { deployBranch } from "./issuekit-plumb.deploy.js";
import { writeWaysOfWorking } from "../../lib/ways-of-working.js";

function workspace() {
  const root = mkdtempSync(path.join(tmpdir(), "ik-ws-"));
  mkdirSync(path.join(root, ".xenomoon"));
  writeFileSync(
    path.join(root, ".xenomoon", "workspace.json"),
    JSON.stringify({
      version: 1,
      repos: [
        { name: "acme-api", path: "acme-api", remote: "git@github.com:acme-co/acme-api.git" },
        { name: "acme-web", path: "acme-web", remote: "git@github.com:acme-co/acme-web.git" },
      ],
    }),
  );
  writeFileSync(path.join(root, ".issuekit.json"), JSON.stringify({ repo: "acme-co/acme-pinned" }));
  for (const c of ["acme-api", "acme-web"])
    mkdirSync(path.join(root, c, "src"), { recursive: true });
  return root;
}

test("a parent .issuekit.json no longer pins every child: each child resolves to its own repo", () => {
  const root = workspace();
  assert.equal(resolveRepo({}, path.join(root, "acme-api", "src")), "acme-co/acme-api");
  assert.equal(resolveRepo({}, path.join(root, "acme-web")), "acme-co/acme-web");
  assert.equal(
    resolveRepo({ repo: "acme-co/explicit" }, path.join(root, "acme-web")),
    "acme-co/explicit",
  );
});

test("#279: the repo list beats a child's old own .issuekit.json; an empty list remote takes the own file, then the git remote", () => {
  const root = workspace();
  writeFileSync(
    path.join(root, "acme-web", ".issuekit.json"),
    JSON.stringify({ repo: "acme-co/web-fork" }),
  );
  assert.equal(resolveRepo({}, path.join(root, "acme-web", "src")), "acme-co/acme-web");
  const repos = [
    { name: "alpha-app", path: "alpha-app", remote: "" },
    { name: "alpha-site", path: "alpha-site", remote: "" },
  ];
  writeFileSync(path.join(root, ".xenomoon", "workspace.json"), JSON.stringify({ version: 1, repos })); // prettier-ignore
  const app = path.join(root, "alpha-app");
  mkdirSync(app);
  writeFileSync(path.join(app, ".issuekit.json"), JSON.stringify({ repo: "acme/alpha-own" }));
  assert.equal(resolveRepo({}, app), "acme/alpha-own");
  const site = path.join(root, "alpha-site");
  execFileSync("git", ["init", "-q", site]);
  execFileSync("git", ["-C", site, "remote", "add", "origin", "https://github.com/acme/alpha-site.git"]); // prettier-ignore
  assert.equal(resolveRepo({}, site), "acme/alpha-site");
});

test("at the workspace parent with a pinned config: LOUD, never the pinned repo", () => {
  const root = workspace();
  assert.throws(
    () => resolveRepo({}, root),
    /workspace parent .* cd into one of \[acme-api, acme-web\]/,
  );
});

test("branchDoctrine: a child without its own waysOfWorking block reads the workspace parent's", () => {
  const root = workspace();
  assert.ok(writeWaysOfWorking(root, { way: "pr-into-main", main: "main", goLive: "ci" }));
  assert.deepEqual(branchDoctrine(path.join(root, "acme-api")), {
    model: "pr-into-main",
    prod: "main",
    dev: "main",
    worktrees: true,
  });
  mkdirSync(path.join(root, "acme-web", ".xenomoon"));
  const own = path.join(root, "acme-web");
  assert.ok(writeWaysOfWorking(own, { way: "push-to-main", main: "main", goLive: "none" }));
  assert.equal(branchDoctrine(own)?.model, "push-to-main");
  assert.equal(branchDoctrine(""), null);
});

test("pr, promote and deploy-check in a child with no block take the parent's branch names", () => {
  const root = workspace();
  const way = { way: "pr-into-develop", main: "live", develop: "integ", goLive: "ci" };
  assert.ok(writeWaysOfWorking(root, way));
  const ways = branchDoctrine(path.join(root, "acme-api"));
  assert.equal(prTarget({}, ways), "integ");
  assert.deepEqual(promoteLane({}, ways), { from: "integ", to: "live" });
  assert.equal(
    deployBranch({}, ways, () => "default-br"),
    "live",
  );
});
