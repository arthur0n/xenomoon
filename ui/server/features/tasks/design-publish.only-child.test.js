// The design comment's target at the parent of a one-child workspace (#140 G4): resolved in the
// only child, so the parent run makes exactly the child run's calls (argv and folder) and finds the
// repo; two children: the parent, as before. One injected runner; nothing reaches gh or git.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { projectTarget } from "./design-publish.js";

const ROOT = realpathSync(mkdtempSync(path.join(os.tmpdir(), "design-one-child-")));
after(() => {
  rmSync(ROOT, { recursive: true, force: true });
});

/** A workspace parent listing `names` with non-GitHub remotes (gh is asked in the folder).
 * @param {string[]} names */
function workspace(names) {
  const root = path.join(ROOT, `ws${names.length}`);
  mkdirSync(path.join(root, ".xenomoon"), { recursive: true });
  const repos = names.map((n) => ({ name: n, path: n, remote: `https://example.invalid/${n}.git` })); // prettier-ignore
  writeFileSync(path.join(root, ".xenomoon", "workspace.json"), JSON.stringify({ version: 1, repos })); // prettier-ignore
  for (const n of names) mkdirSync(path.join(root, n, ".git"), { recursive: true });
  return root;
}

/** projectTarget through a recording runner: gh answers a repo only in a git folder.
 * @param {string} dir */
function target(dir) {
  /** @type {string[]} */
  const calls = [];
  /** @type {import("./design-publish.js").RunFn} */
  const run = (cmd, args, o) => {
    const cwd = o?.cwd ?? "-";
    calls.push(`${cwd}|${cmd} ${args.join(" ")}`);
    const inRepo = path.basename(cwd).startsWith("acme-");
    if (args[0] === "rev-parse")
      return inRepo ? { status: 0, out: cwd, err: "" } : { status: 128, out: "", err: "fatal: not a git repository" }; // prettier-ignore
    if (args[0] === "repo") return inRepo ? { status: 0, out: "acme-co/acme-api", err: "" } : { status: 1, out: "", err: "no git remotes" }; // prettier-ignore
    return { status: 0, out: "", err: "" };
  };
  return { calls, found: projectTarget(dir, run) };
}

test("one child: the parent run makes the child run's calls and finds the repo", () => {
  const root = workspace(["acme-api"]);
  const parent = target(root);
  const child = target(path.join(root, "acme-api"));
  assert.deepEqual(parent.found, { repo: "acme-co/acme-api" });
  assert.deepEqual(parent.calls, child.calls);
  assert.deepEqual(parent.found, child.found);
});

test("two children: the parent run stays at the parent and fails as before", () => {
  const root = workspace(["acme-api", "acme-web"]);
  const { calls, found } = target(root);
  assert.ok(
    calls.every((c) => c.startsWith(`${root}|`)),
    calls.join("\n"),
  );
  assert.match("error" in found ? found.error : "", /is not known \(no git remotes\)/);
});
