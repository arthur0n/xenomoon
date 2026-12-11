// server-port.sh is sourced by start_server and stop_server. These tests source it in a throwaway
// directory and read back what it defines, so the per-port run files and the port proof are pinned.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync, execFileSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { respawn, respawnPlan } from "../core/restart-respawn.js";

const SCRIPT = resolve(dirname(fileURLToPath(import.meta.url)), "../../../server-port.sh");

/**
 * Source server-port.sh inside `cwd` and run `body`; returns the spawnSync result.
 * @param {string} cwd
 * @param {string} body
 * @param {NodeJS.ProcessEnv} env
 */
function sourceAndRun(cwd, body, env) {
  return spawnSync("bash", ["-c", `set -euo pipefail; source "$0"; ${body}`, SCRIPT], {
    cwd,
    env,
    encoding: "utf8",
  });
}

/**
 * The current env minus PORT, so a test decides the port itself.
 * @param {Record<string, string>} [extra]
 */
function envWithoutPort(extra = {}) {
  const env = { ...process.env, ...extra };
  if (!("PORT" in extra)) delete env.PORT;
  return env;
}

/** @param {(dir: string) => void} fn */
function withTempDir(fn) {
  const dir = mkdtempSync(join(tmpdir(), "xm-server-port-"));
  try {
    fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function hasLsof() {
  try {
    execFileSync("bash", ["-c", "command -v lsof"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

test("PIDFILE and LOG carry the PORT env override", () => {
  withTempDir((dir) => {
    const r = sourceAndRun(dir, 'echo "$PIDFILE"; echo "$LOG"', envWithoutPort({ PORT: "4242" }));
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(r.stdout.trim().split("\n"), [".xm-run/ui.4242.pid", ".xm-run/ui.4242.log"]);
  });
});

test("PIDFILE and LOG carry the port configured in .xenomoon.json", () => {
  withTempDir((dir) => {
    writeFileSync(join(dir, ".xenomoon.json"), JSON.stringify({ port: 5151 }));
    const r = sourceAndRun(dir, 'echo "$PIDFILE"; echo "$LOG"', envWithoutPort());
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(r.stdout.trim().split("\n"), [".xm-run/ui.5151.pid", ".xm-run/ui.5151.log"]);
  });
});

test("pid_listens_on_port refuses a pid that does not listen on the port", (t) => {
  if (!hasLsof()) {
    t.skip("lsof is not on PATH");
    return;
  }
  withTempDir((dir) => {
    // $$ is this bash process; port 1 is one it never listens on.
    const r = sourceAndRun(dir, "pid_listens_on_port $$ 1", envWithoutPort({ PORT: "4242" }));
    assert.notEqual(r.status, 0, "expected a non-zero exit for a pid not listening on the port");
  });
});

const ENTRY = "ui/server/core/index.js";
const ROOT = dirname(SCRIPT);

/** A stub server entry: listens on 127.0.0.1:$PORT and stays up until killed. */
const STUB = `require("node:net").createServer().listen(Number(process.env.PORT), "127.0.0.1");\n`;

/** @param {string} text @returns {Promise<void>} */
const sleepMs = (text) => new Promise((r) => setTimeout(r, Number(text)));

/** A port nobody listens on right now. @returns {Promise<number>} */
function freePort() {
  return new Promise((ok, fail) => {
    const srv = net.createServer().on("error", fail);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = /** @type {net.AddressInfo} */ (srv.address());
      srv.close(() => {
        ok(port);
      });
    });
  });
}

/** True when something accepts a connection on the port. @param {number} port @returns {Promise<boolean>} */
function accepts(port) {
  return new Promise((ok) => {
    const c = net.connect(port, "127.0.0.1");
    c.on("connect", () => {
      c.destroy();
      ok(true);
    });
    c.on("error", () => {
      ok(false);
    });
  });
}

/** @param {number} port @returns {Promise<void>} */
async function listening(port) {
  for (let i = 0; i < 100 && !(await accepts(port)); i++) await sleepMs("20");
  assert.ok(await accepts(port), `the stub never listened on ${port}`);
}

/** A temp install: the two scripts and a stub entry. @param {string} dir */
function makeInstall(dir) {
  for (const f of ["server-port.sh", "stop_server"]) copyFileSync(join(ROOT, f), join(dir, f));
  mkdirSync(join(dir, "ui/server/core"), { recursive: true });
  writeFileSync(join(dir, ENTRY), STUB);
  mkdirSync(join(dir, ".xm-run"));
}

/** @param {number} pid */
const alive = (pid) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};

test("the pid file respawnPlan names is the PIDFILE server-port.sh computes, leading zero included", () => {
  withTempDir((tmp) => {
    const dir = realpathSync(tmp);
    for (const portText of ["3117", "03117"]) {
      const r = sourceAndRun(dir, 'echo "$PIDFILE"', envWithoutPort({ PORT: portText }));
      assert.equal(r.status, 0, r.stderr);
      const plan = respawnPlan({
        argv: ["node", join(dir, ENTRY)],
        cwd: dir,
        frameworkDir: dir,
        portText,
        exists: () => true,
      });
      assert.equal(plan.pidFile, join(dir, r.stdout.trim()), `port text ${portText}`);
    }
  });
});

/** Run `body` with a temp install, a free port and the stubs it starts killed afterwards.
 * `start(plan)` starts a stub through respawn's real code and returns its pid.
 * @param {(ctx: { dir: string, port: number, start: (plan: { args: string[], pidFile: string | null }) => number }) => Promise<void>} body */
async function withStubs(body) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "xm-respawn-sh-")));
  /** @type {number[]} */
  const pids = [];
  try {
    makeInstall(dir);
    const port = await freePort();
    const start = (/** @type {{ args: string[], pidFile: string | null }} */ plan) => {
      let pid = 0;
      // Only the child's cwd, env and stdio differ from production, where they are inherited.
      const spawnHere = (
        /** @type {string} */ cmd,
        /** @type {string[]} */ a,
        /** @type {object} */ o,
      ) => {
        const env = { ...process.env, PORT: String(port) };
        const child = spawn(cmd, a, { ...o, cwd: dir, stdio: "ignore", env });
        pid = /** @type {number} */ (child.pid);
        pids.push(pid);
        return child;
      };
      respawn(plan, {
        argv0: process.execPath,
        spawn: /** @type {typeof spawn} */ (/** @type {unknown} */ (spawnHere)),
      });
      return pid;
    };
    await body({ dir, port, start });
  } finally {
    for (const pid of pids) if (alive(pid)) process.kill(pid, "SIGKILL");
    rmSync(dir, { recursive: true, force: true });
  }
}

/** stop_server, run ASYNC: the stub is this process's child, and a blocked event loop would
 * never reap it, so `kill -0` would see a zombie as alive. @param {string} dir @param {number} port
 * @returns {Promise<{ status: number | null, out: string }>} */
function runStop(dir, port) {
  return new Promise((ok) => {
    const env = envWithoutPort({ PORT: String(port) });
    const child = spawn("bash", [join(dir, "stop_server")], { cwd: dir, env });
    let out = "";
    child.stdout.on("data", (d) => {
      out += d;
    });
    child.stderr.on("data", (d) => {
      out += d;
    });
    child.on("close", (status) => {
      ok({ status, out });
    });
  });
}

test("a server respawned from respawnPlan is ours to stop_server, and its pid file goes", async (t) => {
  if (!hasLsof()) {
    t.skip("lsof is not on PATH");
    return;
  }
  await withStubs(async ({ dir, port, start }) => {
    const pidFile = join(dir, ".xm-run", `ui.${port}.pid`);
    writeFileSync(pidFile, "1\n"); // what start_server left; respawn points it at the new process
    const plan = respawnPlan({
      argv: [process.execPath, join(dir, ENTRY)],
      cwd: dir,
      frameworkDir: dir,
      portText: String(port),
      exists: existsSync,
    });
    assert.equal(plan.pidFile, pidFile);
    const pid = start(plan);
    assert.equal(readFileSync(pidFile, "utf8"), `${pid}\n`, "respawn did not record the new pid");
    await listening(port);
    const own = sourceAndRun(
      dir,
      `is_our_server_process ${pid}`,
      envWithoutPort({ PORT: String(port) }),
    );
    assert.equal(
      own.status,
      0,
      "is_our_server_process refused the respawned server: " + own.stderr,
    );
    const stop = await runStop(dir, port);
    assert.equal(stop.status, 0, stop.out);
    assert.match(stop.out, new RegExp(`Stopped PID ${pid}\\.`));
    assert.equal(alive(pid), false, "the server is still running after stop_server");
    assert.equal(existsSync(pidFile), false, "stop_server left the pid file");
  });
});

test("a server started by a symlinked absolute path is NOT accepted by is_our_server_process", async (t) => {
  if (!hasLsof()) {
    t.skip("lsof is not on PATH");
    return;
  }
  await withStubs(async ({ dir, port, start }) => {
    const link = join(dirname(dir), `${dir.split("/").pop()}-link`);
    symlinkSync(dir, link);
    try {
      const pid = start({ args: [join(link, ENTRY)], pidFile: null });
      await listening(port);
      const r = sourceAndRun(
        dir,
        `is_our_server_process ${pid}`,
        envWithoutPort({ PORT: String(port) }),
      );
      assert.notEqual(
        r.status,
        0,
        "a symlink-spelled entry was accepted: respawn must use the relative entry",
      );
    } finally {
      rmSync(link, { force: true });
    }
  });
});
