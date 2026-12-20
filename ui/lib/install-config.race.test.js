// Two processes updating one `.xenomoon.json` at once both keep every change (#87): each child
// adds 1 to its own key 100 times through updateInstallConfig, both start on one shared signal.
// Every wait is bounded and both children are killed and reaped at the end, pass or fail.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { parseJSON } from "./json.js";

const ROUNDS = 100;
const WAIT_MS = 5_000;
const mod = new URL("./install-config.js", import.meta.url).href;

// The child: say it is ready, wait for the go file (at most WAIT_MS, so an orphan ends by
// itself), then update its own key ROUNDS times.
const CHILD = `
import { existsSync, writeFileSync } from "node:fs";
const { updateInstallConfig } = await import(${JSON.stringify(mod)});
const [dir, key, go] = process.argv.slice(1);
writeFileSync(go + "." + key, "");
const nap = new Int32Array(new SharedArrayBuffer(4));
const deadline = Date.now() + ${WAIT_MS};
while (!existsSync(go)) {
  if (Date.now() > deadline) process.exit(3);
  Atomics.wait(nap, 0, 0, 1);
}
for (let i = 0; i < ${ROUNDS}; i++) {
  const r = updateInstallConfig(dir, (c) => ({ next: { ...c, [key]: (Number(c[key]) || 0) + 1 } }));
  if ("error" in r) throw new Error(r.error);
}
`;

/** @typedef {{ key: string, proc: import("node:child_process").ChildProcess, exited: Promise<number|null> }} Child */

/** @param {string} dir @param {string} key @param {string} go @returns {Child} */
function startChild(dir, key, go) {
  const proc = spawn(process.execPath, ["--input-type=module", "-e", CHILD, dir, key, go], {
    stdio: ["ignore", "ignore", "inherit"],
  });
  /** @type {Promise<number|null>} */
  const exited = new Promise((resolve) => {
    proc.on("exit", (code) => {
      resolve(code);
    });
  });
  return { key, proc, exited };
}

/** @param {Child} c */
const hasExited = (c) => c.proc.exitCode !== null || c.proc.signalCode !== null;

/** Both ready markers exist; an early child exit or WAIT_MS without both fails at once.
 * @param {Child[]} children @param {string} go */
async function waitReady(children, go) {
  const deadline = Date.now() + WAIT_MS;
  for (;;) {
    const early = children.find(hasExited);
    if (early)
      assert.fail(`child ${early.key} exited (code ${early.proc.exitCode}) before it was ready`);
    if (children.every((c) => existsSync(`${go}.${c.key}`))) return;
    if (Date.now() > deadline) assert.fail(`children not ready within ${WAIT_MS} ms`);
    await new Promise((r) => setTimeout(r, 2));
  }
}

/** @template T @param {Promise<T>} promise @param {string} what @returns {Promise<T>} */
async function within(promise, what) {
  /** @type {NodeJS.Timeout | undefined} */
  let timer;
  /** @type {Promise<never>} */
  const late = new Promise((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`${what} took over ${WAIT_MS} ms`));
    }, WAIT_MS);
  });
  try {
    return await Promise.race([promise, late]);
  } finally {
    clearTimeout(timer);
  }
}

test(
  "two processes updating one install file at once keep both keys at 100",
  { timeout: 15_000 },
  async (t) => {
    const dir = mkdtempSync(path.join(tmpdir(), "xm-race-"));
    /** @type {Child[]} */
    const children = [];
    t.after(async () => {
      for (const c of children) if (!hasExited(c)) c.proc.kill("SIGKILL");
      await Promise.all(children.map((c) => c.exited));
      rmSync(dir, { recursive: true, force: true });
    });
    writeFileSync(path.join(dir, ".xenomoon.json"), "{}\n");
    const go = path.join(dir, "go");
    children.push(startChild(dir, "alpha-app", go), startChild(dir, "alpha-site", go));
    await waitReady(children, go);
    writeFileSync(go, "");
    const codes = await within(
      Promise.all(children.map((c) => c.exited)),
      "the children's updates",
    );
    assert.deepEqual(codes, [0, 0]);
    const config = parseJSON(readFileSync(path.join(dir, ".xenomoon.json"), "utf8"));
    assert.deepEqual(config, { "alpha-app": ROUNDS, "alpha-site": ROUNDS });
  },
);
