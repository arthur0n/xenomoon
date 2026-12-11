// The self-restart's heir (#88): the plan (command + pid file) and the detached start, on a real
// temp install folder; spawn and the pid-file write are fakes, so no process starts here.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { respawnPlan, respawn } from "./restart-respawn.js";

const ENTRY = "ui/server/core/index.js";
/** @type {string} */
let root = "";
/** @type {string} */
let install = "";
/** @type {string} */
let link = "";

before(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "xm-respawn-")));
  install = path.join(root, "install");
  fs.mkdirSync(path.join(install, "ui", "server", "core"), { recursive: true });
  fs.writeFileSync(path.join(install, ENTRY), "");
  link = path.join(root, "link");
  fs.symlinkSync(install, link);
});

after(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

const never = () => false;

test("respawnPlan: started from the install's own entry, the command is the relative entry plus the rest", () => {
  const plan = respawnPlan({
    argv: ["node", path.join(install, ENTRY), "--flag", "x"],
    cwd: install,
    frameworkDir: install,
    portText: "3117",
    exists: never,
  });
  assert.deepEqual(plan.args, [ENTRY, "--flag", "x"]);
});

test("respawnPlan: the same result when the install is reached through a symlink", () => {
  const plan = respawnPlan({
    argv: ["node", path.join(link, ENTRY), "--flag"],
    cwd: link,
    frameworkDir: install,
    portText: "3117",
    exists: never,
  });
  assert.deepEqual(plan.args, [ENTRY, "--flag"]);
});

test("respawnPlan: a server started from another folder keeps its exact command and has no pid file", () => {
  const argv = ["node", "/somewhere/else/index.js", "projects/alpha"];
  const plan = respawnPlan({
    argv,
    cwd: root,
    frameworkDir: install,
    portText: "3117",
    exists: () => true,
  });
  assert.deepEqual(plan.args, argv.slice(1));
  assert.equal(plan.pidFile, null);
});

test("respawnPlan: the pid file is named only when it exists, and the port text is kept as written", () => {
  const base = {
    argv: ["node", path.join(install, ENTRY)],
    cwd: install,
    frameworkDir: install,
  };
  const want = path.join(install, ".xm-run", "ui.03117.pid");
  const seen = respawnPlan({ ...base, portText: "03117", exists: (p) => p === want });
  assert.equal(seen.pidFile, want);
  const absent = respawnPlan({ ...base, portText: "03117", exists: never });
  assert.equal(absent.pidFile, null);
});

/** A fake spawn that records its call. @param {number | undefined} pid */
function fakeSpawn(pid) {
  /** @type {{ cmd: string, args: string[], opts: object }[]} */
  const calls = [];
  let unrefs = 0;
  const spawn = /** @type {typeof import("node:child_process").spawn} */ (
    /** @type {unknown} */ (
      (/** @type {string} */ cmd, /** @type {string[]} */ args, /** @type {object} */ opts) => {
        calls.push({ cmd, args, opts });
        return { pid, unref: () => unrefs++ };
      }
    )
  );
  return { spawn, calls, unrefs: () => unrefs };
}

test("respawn: starts detached with the plan's args, unrefs, and records the pid", () => {
  const f = fakeSpawn(4321);
  /** @type {string[][]} */
  const writes = [];
  respawn(
    { args: [ENTRY, "x"], pidFile: "/p/ui.1.pid" },
    { argv0: "nodeX", spawn: f.spawn, writeFile: (file, text) => writes.push([file, text]) },
  );
  assert.deepEqual(f.calls, [
    { cmd: "nodeX", args: [ENTRY, "x"], opts: { detached: true, stdio: "inherit" } },
  ]);
  assert.equal(f.unrefs(), 1);
  assert.deepEqual(writes, [["/p/ui.1.pid", "4321\n"]]);
});

test("respawn: no pid file in the plan, no write; a missing pid or a failing write never throws", () => {
  let writes = 0;
  const writeFile = () => {
    writes++;
  };
  respawn({ args: ["a"], pidFile: null }, { spawn: fakeSpawn(9).spawn, writeFile });
  respawn({ args: ["a"], pidFile: "/p" }, { spawn: fakeSpawn(undefined).spawn, writeFile });
  assert.equal(writes, 0);
  const f = fakeSpawn(7);
  respawn(
    { args: ["a"], pidFile: "/p" },
    {
      spawn: f.spawn,
      writeFile: () => {
        throw new Error("disk full");
      },
    },
  );
  assert.equal(f.unrefs(), 1);
});
