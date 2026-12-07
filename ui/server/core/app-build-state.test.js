// The background page build's state (#127) as /app/ shows it, through makeAppPage on a port-0
// server with a temporary dist/ and a fake build (resolves, rejects, never settles): no Vite runs.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { makeAppPage } from "./http/app-page.js";
import { makeAppBuildState, BUILDING } from "./app-build-state.js";
import { AppBuildError } from "./app-build.js";

const ROOT = fs.mkdtempSync(path.join(tmpdir(), "app-build-state-"));
const PAGE = "<!doctype html><title>project</title>";
const ASSET = "console.log('old build')";
/** @type {(req: http.IncomingMessage, res: http.ServerResponse, p: string) => boolean} */
let page = () => false;
const server = http.createServer((req, res) => {
  page(req, res, new URL(req.url ?? "/", "http://x").pathname);
});
let port = 0;
let n = 0;

before(async () => {
  await new Promise((r) =>
    server.listen(0, "127.0.0.1", () => {
      r(undefined);
    }),
  );
  port = /** @type {import("node:net").AddressInfo} */ (server.address()).port;
});
after(async () => {
  await new Promise((r) =>
    server.close(() => {
      r(undefined);
    }),
  );
  fs.rmSync(ROOT, { recursive: true, force: true });
});

/** A fresh dist folder (optionally with a page) and a holder on `ensureBuilt`, served at /app/.
 * @param {() => Promise<{ built: boolean, reason: string }>} ensureBuilt @param {boolean} withPage */
function setup(ensureBuilt, withPage) {
  const distDir = path.join(ROOT, `dist-${++n}`);
  fs.mkdirSync(distDir);
  if (withPage) {
    fs.writeFileSync(path.join(distDir, "project.html"), PAGE);
    fs.mkdirSync(path.join(distDir, "assets"));
    fs.writeFileSync(path.join(distDir, "assets", "x.js"), ASSET);
  }
  /** @type {string[]} */
  const lines = [];
  const holder = makeAppBuildState({
    ensureBuilt,
    log: (l) => lines.push(l),
    errLog: (l) => lines.push(`ERR ${l}`),
  });
  page = makeAppPage({ distDir, state: holder.state });
  return { distDir, holder, lines };
}

/** @param {string} [p] @returns {Promise<{ status: number, text: string, retry: string | undefined }>} */
async function getApp(p = "/app/") {
  const r = await fetch(`http://127.0.0.1:${port}${p}`);
  return {
    status: r.status,
    text: await r.text(),
    retry: r.headers.get("retry-after") ?? undefined,
  };
}

/** @param {Promise<unknown>} p @returns {Promise<boolean>} true when `p` settled within 50 ms */
const settlesSoon = (p) =>
  Promise.race([
    p.then(() => true),
    new Promise((r) =>
      setTimeout(() => {
        r(false);
      }, 50),
    ),
  ]);

test("a build that never settles: start() stays pending and /app/ answers 503 being built, retry-after 2", async () => {
  const { holder } = setup(() => new Promise(() => {}), false);
  const started = holder.start();
  assert.equal(await settlesSoon(started), false);
  assert.deepEqual(await getApp(), { status: 503, text: BUILDING, retry: "2" });
});

test("a build that succeeds: /app/ answers 200 with the page and one success line is logged", async () => {
  /** @type {string} */
  let dist = "";
  const { distDir, holder, lines } = setup(async () => {
    fs.writeFileSync(path.join(dist, "project.html"), PAGE);
    return { built: true, reason: "no built page project.html" };
  }, false);
  dist = distDir;
  await holder.start();
  assert.deepEqual(await getApp(), { status: 200, text: PAGE, retry: undefined });
  assert.deepEqual(lines, ["app page built: no built page project.html"]);
  const upToDate = setup(async () => ({ built: false, reason: "up to date" }), true);
  await upToDate.holder.start();
  assert.deepEqual(upToDate.lines, ["app page: up to date"]);
});

test("a failed build with no page: 503 with the short reason, Vite's first lines logged, no unhandled rejection", async () => {
  /** @type {unknown[]} */
  const unhandled = [];
  const onUnhandled = (/** @type {unknown} */ e) => unhandled.push(e);
  process.on("unhandledRejection", onUnhandled);
  try {
    const output = "vite v8 building\nerror during build:\n[vite] could not resolve ./x.js\nat a\n";
    const { holder, lines } = setup(
      () =>
        Promise.reject(new AppBuildError("app build failed; the previous page is kept", output)),
      false,
    );
    await holder.start();
    await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(await getApp(), {
      status: 503,
      text: "the page build failed: error during build:",
      retry: undefined,
    });
    assert.equal(lines.length, 1);
    assert.match(
      lines[0] ?? "",
      /^ERR app page build failed: app build failed.*\nvite v8 building\nerror during build:/,
    );
    assert.deepEqual(unhandled, []);
  } finally {
    process.off("unhandledRejection", onUnhandled);
  }
});

test("a throw of any kind (sync, non-Error, lock timeout) ends in the failed state and start() resolves", async () => {
  const cases = /** @type {const} */ ([
    [
      () => {
        throw new Error("app build: another build (pid 1) still holds x after 60000 ms");
      },
      "another build (pid 1) still holds x after 60000 ms",
    ],
    [() => Promise.reject("boom"), "boom"],
  ]);
  for (const [fn, want] of cases) {
    const { holder } = setup(/** @type {any} */ (fn), false);
    assert.equal(await settlesSoon(holder.start()), true);
    const r = await getApp();
    assert.equal(r.status, 503);
    assert.ok(r.text.startsWith("the page build failed: ") && r.text.includes(want), r.text);
  }
});

test("a rebuild in progress: /app/ and its files answer 503 retry-after 2 over an old page; once it succeeds, 200", async () => {
  /** @type {(v: { built: boolean, reason: string }) => void} */
  let finish = () => {};
  const { holder } = setup(() => new Promise((r) => (finish = r)), true);
  const started = holder.start();
  for (const p of ["/app/", "/app/assets/x.js"])
    assert.deepEqual(await getApp(p), { status: 503, text: BUILDING, retry: "2" }, p);
  finish({ built: true, reason: "changed x" });
  await started;
  assert.deepEqual(await getApp(), { status: 200, text: PAGE, retry: undefined });
  assert.deepEqual(await getApp("/app/assets/x.js"), {
    status: 200,
    text: ASSET,
    retry: undefined,
  });
});

test("a failed rebuild: the previous good page answers 200 again once it settled", async () => {
  /** @type {(e: unknown) => void} */
  let fail = () => {};
  const failed = setup(() => new Promise((_r, j) => (fail = j)), true);
  const started = failed.holder.start();
  assert.equal((await getApp()).status, 503);
  fail(new AppBuildError("app build failed", "error x"));
  await started;
  assert.deepEqual(await getApp(), { status: 200, text: PAGE, retry: undefined });
});
