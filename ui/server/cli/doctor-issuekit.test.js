// #280: the doctor's issuekit row says the top folder of a project with several repos needs no init.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { issuekitRow, isWorkspaceTop } from "./doctor-issuekit.js";

const IK = "/fw/ui/server/cli/issuekit.js";
const TOP = "the top folder needs no init; each repo is set up on its own";
/** @type {import("./doctor-issuekit.js").IssuekitFacts} */
const BASE = {
  issuekit: IK,
  shipped: true,
  resolved: IK,
  stale: false,
  config: null,
  projectDir: "/p/alpha",
  workspaceTop: false,
};

test("the top folder of a project with several repos: no init advice, the row is ok", () => {
  const row = issuekitRow({ ...BASE, workspaceTop: true });
  assert.equal(row.ok, true);
  assert.equal(row.hard, false);
  assert.equal(row.label, `issuekit shipped (top folder of a project with several repos: ${TOP})`);
  assert.doesNotMatch(row.label, /run .*init|\.issuekit\.json/);
  const off = issuekitRow({ ...BASE, workspaceTop: true, resolved: null });
  assert.match(off.label, /each repo is set up on its own, not on PATH/);
});

test("every other folder keeps the old rows, and a missing or stale binary still wins", () => {
  const unbound = issuekitRow(BASE);
  assert.equal(unbound.ok, false);
  assert.match(unbound.label, /has no \.issuekit\.json — run `node .*issuekit\.js'? init`/);
  const bound = issuekitRow({ ...BASE, config: "/p/alpha/.issuekit.json" });
  assert.deepEqual(bound, {
    ok: true,
    hard: false,
    label: "issuekit ready (.issuekit.json bound)",
  });
  for (const workspaceTop of [false, true]) {
    const missing = issuekitRow({ ...BASE, workspaceTop, shipped: false });
    assert.equal(missing.ok, false);
    assert.match(missing.label, /^issuekit MISSING at /);
    const stale = issuekitRow({ ...BASE, workspaceTop, stale: true, resolved: "/other/ik" });
    assert.equal(stale.ok, false);
    assert.match(stale.label, /^issuekit on PATH resolves to \/other\/ik, NOT /);
  }
});

test("only a folder whose own repo list loads is a top folder; a broken list is not", () => {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "xm-doc-ik-")));
  try {
    const repos = ["alpha-app", "alpha-site"].map((name) => ({
      name,
      path: name,
      remote: `git@github.com:acme/${name}.git`,
    }));
    for (const r of repos) mkdirSync(path.join(dir, r.path, ".git"), { recursive: true });
    assert.equal(isWorkspaceTop(dir), false);
    mkdirSync(path.join(dir, ".xenomoon"));
    const list = path.join(dir, ".xenomoon", "workspace.json");
    writeFileSync(list, JSON.stringify({ version: 1, repos }));
    assert.equal(isWorkspaceTop(dir), true);
    assert.equal(isWorkspaceTop(path.join(dir, "alpha-app")), false);
    writeFileSync(list, "{ not json");
    assert.equal(isWorkspaceTop(dir), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
