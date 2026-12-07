// The /app/ rule (#127) through the real request handler on a port-0 server, with a temporary dist/
// folder (no Vite runs) and a fake static server that records every call: what /app/ serves, its
// headers, the redirect, every path trick refused, and nothing under /app reaching the static server.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { makeRequestHandler } from "./request-handler.js";
import { makeAppPage } from "./app-page.js";
import { withDeadline } from "./test-deadline.js";

const ROOT = fs.mkdtempSync(path.join(tmpdir(), "app-page-"));
const APP = path.join(ROOT, "ui", "app");
const DIST = path.join(APP, "dist");
const PROJECT = "<!doctype html><title>project</title>";
const ASSET = "console.log('asset')";
/** Files outside dist/ that a path trick would reach if the rules were missing. */
const OUTSIDE = { "index.html": "OUTSIDE-1", "../package.json": "OUTSIDE-2", x: "OUTSIDE-3" };
const NO_FRAME = { "x-frame-options": "DENY", "content-security-policy": "frame-ancestors 'none'" };

/** @type {string[]} */
const staticCalls = [];
let page = makeAppPage({ distDir: DIST });
const server = http.createServer(
  makeRequestHandler({
    getRoutes: {},
    postRoutes: {},
    deleteSession: () => false,
    handleAgentApi: (_req, res) => res.end("agent"),
    serveStatic: (req, res) => {
      staticCalls.push(req.url ?? "");
      res.end("static");
    },
    appPage: (req, res, pathname) => page(req, res, pathname),
    status: { path: "/api/status", payload: () => ({}), streamPath: "/s", stream: () => {} },
  }),
);
let port = 0;

before(async () => {
  fs.mkdirSync(path.join(DIST, "assets"), { recursive: true });
  fs.writeFileSync(path.join(DIST, "project.html"), PROJECT);
  fs.writeFileSync(path.join(DIST, "index.html"), "<title>hub</title>");
  fs.writeFileSync(path.join(DIST, "assets", "a.js"), ASSET);
  for (const [rel, text] of Object.entries(OUTSIDE)) fs.writeFileSync(path.join(APP, rel), text);
  fs.symlinkSync(path.join(APP, "x"), path.join(DIST, "out.js"));
  fs.symlinkSync(path.join(DIST, "assets", "a.js"), path.join(DIST, "in.js"));
  fs.symlinkSync(path.join(DIST, "index.html"), path.join(DIST, "hub.html"));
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

/** One raw request (the path goes out as written, never normalised).
 * @param {string} reqPath @param {string} [method] @param {Record<string, string>} [headers]
 * @returns {Promise<{ status: number, headers: http.IncomingHttpHeaders, text: string }>} */
function get(reqPath, method = "GET", headers = {}) {
  /** @type {http.ClientRequest | undefined} */
  let req;
  return withDeadline(
    `${method} ${reqPath}`,
    (resolve, reject) => {
      const o = { host: "127.0.0.1", port, path: reqPath, method, headers, agent: false };
      req = http.request(o, (res) => {
        let text = "";
        res.setEncoding("utf8");
        res.on("data", (/** @type {string} */ c) => (text += c));
        res.on("end", () => {
          resolve({ status: res.statusCode ?? 0, headers: res.headers, text });
        });
      });
      req.on("error", reject);
      req.end();
    },
    () => req?.destroy(),
  );
}

/** @param {{ headers: http.IncomingHttpHeaders }} r @param {string} what */
function assertNoFrame(r, what) {
  for (const [k, v] of Object.entries(NO_FRAME)) assert.equal(r.headers[k], v, `${what} ${k}`);
  assert.equal(r.headers["x-content-type-options"], "nosniff", what);
}

test("/app/ answers the built project.html as no-cache html that refuses framing", async () => {
  const r = await get("/app/");
  assert.deepEqual(
    [r.status, r.text, r.headers["content-type"]],
    [200, PROJECT, "text/html; charset=utf-8"],
  );
  assert.equal(r.headers["cache-control"], "no-cache");
  assertNoFrame(r, "/app/");
});

test("HEAD /app/ answers the page's headers and no body", async () => {
  const r = await get("/app/", "HEAD");
  assert.deepEqual(
    [r.status, r.text, r.headers["content-type"]],
    [200, "", "text/html; charset=utf-8"],
  );
  assertNoFrame(r, "HEAD /app/");
});

test("/app/assets/a.js answers the dist file with its type and no no-cache", async () => {
  const r = await get("/app/assets/a.js?v=1");
  assert.deepEqual(
    [r.status, r.text, r.headers["content-type"]],
    [200, ASSET, "text/javascript; charset=utf-8"],
  );
  assert.equal(r.headers["cache-control"], undefined);
  assertNoFrame(r, "asset");
});

test("/app redirects (302) to the relative /app/ and keeps the query string", async () => {
  for (const [from, to] of /** @type {const} */ ([
    ["/app?resume=abc", "/app/?resume=abc"],
    ["/app", "/app/"],
  ])) {
    const r = await get(from, "GET", { host: `localhost:${port}` });
    assert.deepEqual([r.status, r.headers.location], [302, to], from);
    assertNoFrame(r, from);
  }
});

test("/app/index.html (the hub page) is a 404 while project.html beside it answers", async () => {
  for (const p of ["/app/index.html", "/app/%69ndex.html"]) {
    const r = await get(p);
    assert.deepEqual([r.status, r.text], [404, "not found"], p);
    assertNoFrame(r, p);
  }
  assert.equal((await get("/app/project.html")).status, 200);
});

test("on a case-blind disk /app/INDEX.html and /app/Index.HTML (the hub page) are a 404", async (t) => {
  if (!fs.existsSync(path.join(DIST, "INDEX.html"))) {
    t.skip("this disk is case-sensitive: INDEX.html is not index.html, nothing to alias");
    return;
  }
  for (const p of ["/app/INDEX.html", "/app/Index.HTML"]) {
    const r = await get(p);
    assert.deepEqual([r.status, r.text], [404, "not found"], p);
    assertNoFrame(r, p);
  }
  assert.equal((await get("/app/project.html")).status, 200);
});

test("a symlink inside dist to the hub page is a 404 while a symlink to an honest file answers", async () => {
  const r = await get("/app/hub.html");
  assert.deepEqual([r.status, r.text], [404, "not found"]);
  assert.deepEqual(
    [(await get("/app/in.js")).status, (await get("/app/in.js")).text],
    [200, ASSET],
  );
});

test("a trick that stays inside dist is a 404; the same file answers on its honest path", async () => {
  const cases = /** @type {const} */ ([
    ["/app/assets/../project.html", "/app/project.html"],
    ["/app/assets/..%2fproject.html", "/app/project.html"],
    ["/app/assets/%2e%2e/project.html", "/app/project.html"],
    ["/app/assets%5Ca.js", "/app/assets/a.js"],
    ["/app/assets/a.js%00", "/app/assets/a.js"],
    ["/app/assets", "/app/assets/a.js"],
    ["/app/out.js", "/app/in.js"],
  ]);
  for (const [trick, honest] of cases) {
    const bad = await get(trick);
    assert.deepEqual([bad.status, bad.text], [404, "not found"], trick);
    assertNoFrame(bad, trick);
    assert.equal((await get(honest)).status, 200, honest);
  }
});

test("a trick out of dist is a 404 and never the outside file (which exists)", async () => {
  for (const [rel, text] of Object.entries(OUTSIDE))
    assert.equal(fs.readFileSync(path.join(APP, rel), "utf8"), text, rel);
  for (const p of [
    "/app/../index.html",
    "/app/..%2f..%2fpackage.json",
    "/app/%2e%2e/x",
    "/app/out.js",
  ]) {
    const r = await get(p);
    assert.deepEqual([r.status, r.text], [404, "not found"], p);
  }
  assert.deepEqual(staticCalls, []);
});

test("no request under /app, in any spelling or method, reaches the static server", async () => {
  const paths = [
    "/app/src/main.jsx",
    "/app/dist/project.html",
    "/app/vite.config.js",
    "//app/src/x",
    "/./app/vite.config.js",
    "/APP/vite.config.js",
    "/ui/../app/src/x",
    "/App",
  ];
  for (const p of paths) {
    const r = await get(p);
    assert.equal(r.status, 404, p);
    assertNoFrame(r, p);
  }
  const post = await get("/app/", "POST");
  assert.deepEqual([post.status, post.headers.allow], [405, "GET, HEAD"]);
  assert.deepEqual(staticCalls, []);
});

test("a path that only starts with the letters app falls through to the static server", async () => {
  staticCalls.length = 0;
  for (const p of ["/apple", "/app.js", "/application/x"])
    assert.equal((await get(p)).text, "static", p);
  assert.deepEqual(staticCalls, ["/apple", "/app.js", "/application/x"]);
  staticCalls.length = 0;
});

test("/app/ before a build answers 503 with the reason, refusing framing", async () => {
  try {
    page = makeAppPage({ distDir: path.join(ROOT, "no-dist") });
    const plain = await get("/app/");
    page = makeAppPage({ distDir: path.join(ROOT, "no-dist"), state: () => "building" });
    const state = await get("/app/");
    assert.deepEqual([plain.status, plain.text], [503, "the page is not built yet"]);
    assert.deepEqual([state.status, state.text], [503, "building"]);
    assertNoFrame(plain, "503");
  } finally {
    page = makeAppPage({ distDir: DIST });
  }
});

test("/app/ with a foreign Host is a 403 before the page is read", async () => {
  const r = await get("/app/", "GET", { host: `evil.example:${port}` });
  assert.equal(r.status, 403);
  assert.ok(!r.text.includes("project"));
});
