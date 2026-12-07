// The page rule (#127) through the real request handler on a port-0 server, with a temporary dist/
// folder (no Vite runs): / and /assets/ serve the built project page, /app redirects to /, the hub
// page and every path trick is a 404, and no other path (a source file of ui/) answers anything.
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

let page = makeAppPage({ distDir: DIST });
const server = http.createServer(
  makeRequestHandler({
    getRoutes: {},
    postRoutes: {},
    deleteSession: () => false,
    handleAgentApi: (_req, res) => res.end("agent"),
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
  fs.writeFileSync(path.join(DIST, "assets", "f.png"), "png");
  for (const [rel, text] of Object.entries(OUTSIDE)) fs.writeFileSync(path.join(APP, rel), text);
  fs.symlinkSync(path.join(APP, "x"), path.join(DIST, "assets", "out.js"));
  fs.symlinkSync(path.join(DIST, "assets", "a.js"), path.join(DIST, "assets", "in.js"));
  fs.symlinkSync(path.join(DIST, "index.html"), path.join(DIST, "assets", "hub.html"));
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

test("/ answers the built project.html as no-cache html that refuses framing; HEAD and ?resume= too", async () => {
  for (const p of ["/", "/?resume=abc"]) {
    const r = await get(p);
    assert.deepEqual(
      [r.status, r.text, r.headers["content-type"], r.headers["cache-control"]],
      [200, PROJECT, "text/html; charset=utf-8", "no-cache"],
      p,
    );
    assertNoFrame(r, p);
  }
  const head = await get("/", "HEAD");
  assert.deepEqual(
    [head.status, head.text, head.headers["content-type"]],
    [200, "", "text/html; charset=utf-8"],
  );
  assertNoFrame(head, "HEAD /");
});

test("/assets/<file> answers the dist file with its type and no no-cache", async () => {
  for (const [p, body, type] of /** @type {const} */ ([
    ["/assets/a.js?v=1", ASSET, "text/javascript; charset=utf-8"],
    ["/assets/f.png", "png", "image/png"],
  ])) {
    const r = await get(p);
    assert.deepEqual([r.status, r.text, r.headers["content-type"]], [200, body, type], p);
    assert.equal(r.headers["cache-control"], undefined, p);
    assertNoFrame(r, p);
  }
});

test("/app and /app/ (the old address) redirect (302) to / and keep the query string", async () => {
  for (const [from, to] of /** @type {const} */ ([
    ["/app?resume=abc", "/?resume=abc"],
    ["/app/?resume=abc", "/?resume=abc"],
    ["/app", "/"],
    ["/app/", "/"],
  ])) {
    const r = await get(from, "GET", { host: `localhost:${port}` });
    assert.deepEqual([r.status, r.headers.location], [302, to], from);
    assertNoFrame(r, from);
  }
});

test("the hub page dist/index.html is a 404 under every spelling, a symlink included", async () => {
  const paths = ["/index.html", "/%69ndex.html", "/INDEX.html", "/Index.HTML", "//index.html"];
  paths.push("/assets/../index.html", "/assets/%2e%2e/index.html", "/assets/hub.html");
  for (const p of paths) {
    const r = await get(p);
    assert.deepEqual([r.status, r.text], [404, "not found"], p);
    assertNoFrame(r, p);
  }
  assert.equal((await get("/assets/in.js")).text, ASSET);
});

test("a trick that stays inside dist is a 404; the same file answers on its honest path", async () => {
  const cases = /** @type {const} */ ([
    ["/assets/../project.html", "/"],
    ["/assets/..%2fproject.html", "/"],
    ["/project.html", "/"],
    ["/assets%5Ca.js", "/assets/a.js"],
    ["/assets/a.js%00", "/assets/a.js"],
    ["/assets/", "/assets/a.js"],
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
    "/assets/../../index.html",
    "/assets/..%2f..%2fpackage.json",
    "/assets/out.js",
  ]) {
    const r = await get(p);
    assert.deepEqual([r.status, r.text], [404, "not found"], p);
  }
});

test("/app/<path>, a source path of ui/ and an unknown path are a 404 with the page headers", async () => {
  const paths = ["/app/x", "/app/assets/a.js", "/app/project.html", "//app", "/APP/", "/App"];
  paths.push("/lib/json.js", "/agent-ui.css", "/server/core/index.js", "/PROTOCOL.md");
  paths.push("/client/core/main.js", "/assets/favicon.png", "/nope", "/api/nope");
  for (const p of paths) {
    const r = await get(p);
    assert.deepEqual([r.status, r.text], [404, "not found"], p);
    assertNoFrame(r, p);
  }
});

test("a method other than GET/HEAD: 405 on /, /assets/ and /app; 404 elsewhere", async () => {
  for (const [method, p] of /** @type {const} */ ([
    ["POST", "/"],
    ["PUT", "/assets/a.js"],
    ["DELETE", "/app"],
    ["POST", "/app/"],
  ])) {
    const r = await get(p, method);
    assert.deepEqual([r.status, r.headers.allow], [405, "GET, HEAD"], `${method} ${p}`);
    assertNoFrame(r, `${method} ${p}`);
  }
  assert.equal((await get("/lib/json.js", "POST")).status, 404);
});

test("/ before a build, while building and after a failed build: 503 with the reason and no cache header", async () => {
  try {
    const noDist = path.join(ROOT, "no-dist");
    page = makeAppPage({ distDir: noDist });
    const plain = await get("/");
    page = makeAppPage({ distDir: noDist, state: () => ({ phase: "failed", text: "failed: x" }) });
    const failed = await get("/");
    const building = { phase: /** @type {const} */ ("building"), text: "building", retryAfter: 2 };
    page = makeAppPage({ distDir: DIST, state: () => building });
    const over = [await get("/"), await get("/assets/a.js")];
    assert.deepEqual([plain.status, plain.text], [503, "the page is not built yet"]);
    assert.deepEqual(
      [failed.status, failed.text, failed.headers["retry-after"]],
      [503, "failed: x", undefined],
    );
    for (const r of over)
      assert.deepEqual([r.status, r.text, r.headers["retry-after"]], [503, "building", "2"]);
    for (const r of [plain, failed, ...over]) {
      assertNoFrame(r, "503");
      assert.equal(r.headers["cache-control"], undefined);
    }
  } finally {
    page = makeAppPage({ distDir: DIST });
  }
});

test("/ after a failed build with an earlier built page: GET and HEAD serve that page (200)", async () => {
  try {
    page = makeAppPage({ distDir: DIST, state: () => ({ phase: "failed", text: "failed: x" }) });
    const [r, head] = [await get("/"), await get("/", "HEAD")];
    assert.deepEqual(
      [r.status, r.text, r.headers["content-type"]],
      [200, PROJECT, "text/html; charset=utf-8"],
    );
    assert.deepEqual(
      [head.status, head.text, head.headers["content-type"]],
      [200, "", "text/html; charset=utf-8"],
    );
  } finally {
    page = makeAppPage({ distDir: DIST });
  }
});

test("/ with a foreign Host is a 403 before the page is read", async () => {
  const r = await get("/", "GET", { host: `evil.example:${port}` });
  assert.equal(r.status, 403);
  assert.ok(!r.text.includes("project"));
});
