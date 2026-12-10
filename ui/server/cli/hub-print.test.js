// hub-print.js: the text of the hub view (groups, labels, waiting and activity, errors) and the
// request to the hub's status route, with an injected fetch; one run of the real CLI file against a
// server the test owns for the whole request.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import http from "node:http";
import { fileURLToPath } from "node:url";
import { hubText, printHub, NOT_RUNNING } from "./hub-print.js";
import { rowSections } from "../../lib/hub-rows.js";

/** @typedef {import("../../lib/hub-rows.js").HubViewRow} HubViewRow */

/** @param {Partial<HubViewRow> & { id: string }} r @returns {HubViewRow} */
const row = (r) =>
  /** @type {HubViewRow} */ ({
    install: "/i",
    name: r.id,
    project: `/p/${r.id}`,
    port: null,
    domain: null,
    state: "off",
    ...r,
  });

/** @param {"waiting" | "working" | "stuck" | "idle"} state @param {Record<string, unknown>} [extra] */
const status = (state, extra = {}) =>
  /** @type {HubViewRow["status"]} */ (/** @type {unknown} */ ({ state, lastLine: "", ...extra }));

const MIXED = [
  row({
    id: "z1",
    name: "zeta",
    domain: "webapp",
    state: "on",
    port: 3105,
    status: status("idle"),
  }),
  row({
    id: "a1",
    name: "alpha",
    domain: "webapp",
    state: "on",
    port: 3101,
    status: status("waiting", { lastLine: "Which layout?" }),
  }),
  row({
    id: "b1",
    name: "beta",
    domain: "expoapp",
    state: "on",
    port: 3102,
    status: status("stuck"),
  }),
  row({ id: "g1", name: "gamma", domain: "webapp", port: 3103 }),
  row({ id: "d1", name: "delta", domain: null, state: "unbound" }),
];

/** @param {unknown[]} rows @param {unknown[]} [errors] */
const view = (rows, errors = []) =>
  /** @type {import("../../lib/hub-rows.js").HubView} */ ({ rows, errors, at: "t" });

test("groups, their order and each row's label are those of rowSections", () => {
  const expected = rowSections(MIXED).flatMap((s) => [
    s.title,
    ...s.items.map((i) => `  ${i.row.name} · ${i.screen.label}`),
  ]);
  const got = hubText(view(MIXED))
    .filter((l) => !l.startsWith("    "))
    .map((l) => l.split(" · ").slice(0, 2).join(" · "));
  assert.deepEqual(got, expected);
  assert.deepEqual(
    got.filter((l) => !l.startsWith(" ")),
    ["Needs you", "expoapp", "webapp", "No domain"],
  );
});

test("a needs-you row shows its domain, address and waiting text, multi-line indented", () => {
  const r = row({
    id: "a1",
    name: "alpha",
    domain: "webapp",
    state: "on",
    port: 3101,
    status: status("waiting", { lastLine: "Which one?\nA or B" }),
  });
  assert.deepEqual(hubText(view([r])), [
    "Needs you",
    "  alpha · needs you · webapp · http://127.0.0.1:3101/",
    "    Which one?",
    "    A or B",
  ]);
});

test("a working row shows its activity; an off row its port, no address; an empty name shows the id", () => {
  const w = row({
    id: "b1",
    name: "beta",
    domain: "webapp",
    state: "on",
    port: 3102,
    status: status("working", { activity: "Edit src/home.jsx" }),
  });
  const off = row({ id: "c1", name: "", domain: "webapp", port: 3103 });
  assert.deepEqual(hubText(view([w, off])), [
    "webapp",
    "  c1 · off · :3103",
    "  beta · working · http://127.0.0.1:3102/",
    "    Edit src/home.jsx",
  ]);
  // Only the empty text falls back to the id; another value is shown as it was sent.
  const zero = row({ id: "z9", name: /** @type {string} */ (/** @type {unknown} */ (0)) });
  assert.deepEqual(hubText(view([zero])), ["No domain", "  0 · off"]);
});

test("Unicode line and direction controls print as \\uNNNN; accents and emoji stay", () => {
  const r = row({ id: "a1", name: "al\u202epha\u2028é🚀" });
  assert.deepEqual(hubText(view([r])), ["No domain", "  al\\u202epha\\u2028é🚀 · off"]);
});

test("errors come first: title, the last-good sentence, each file and reason", () => {
  const errs = [
    { file: "/i/a.json", reason: "bad JSON", at: "t", sidecar: null },
    { file: "/i/b.json", reason: "missing", at: "t", sidecar: null },
  ];
  assert.deepEqual(hubText(view([row({ id: "g1", name: "gamma", domain: "webapp" })], errs)), [
    "The hub could not read 2 files",
    "Projects from the last good copy are shown; fix the file to update them.",
    "  /i/a.json: bad JSON",
    "  /i/b.json: missing",
    "webapp",
    "  gamma · off",
  ]);
  assert.equal(hubText(view([], [errs[0]]))[0], "The hub could not read one file");
});

test("no rows: the page's no-projects words", () => {
  assert.deepEqual(hubText(view([])), ["No projects yet"]);
});

/** @param {(url: string, init?: RequestInit) => Promise<Response>} impl */
function run(impl) {
  /** @type {string[]} */ const out = [];
  /** @type {string[]} */ const err = [];
  /** @type {{ url: string, init?: RequestInit }[]} */ const calls = [];
  const fetch = /** @type {typeof globalThis.fetch} */ (
    /** @type {unknown} */ (
      /** @param {string} url @param {RequestInit} [init] */
      (url, init) => {
        calls.push({ url, init });
        return impl(url, init);
      }
    )
  );
  const done = printHub({ port: 3999, fetch, log: (l) => out.push(l), errLog: (l) => err.push(l) });
  return done.then((code) => ({ code, out, err, calls }));
}

test("good answer: the lines and 0; exactly the status URL, no Origin header", async () => {
  const body = view([row({ id: "g1", name: "gamma", domain: "webapp" })]);
  const r = await run(async () => Response.json(body));
  assert.equal(r.code, 0);
  assert.deepEqual(r.out, ["webapp", "  gamma · off"]);
  assert.deepEqual(
    r.calls.map((c) => [c.url, Object.keys(c.init ?? {})]),
    [["http://127.0.0.1:3999/api/hub/status", ["signal"]]],
  );
});

test("fetch throws: the not-running line and 1", async () => {
  const r = await run(async () => {
    throw new TypeError("fetch failed");
  });
  assert.deepEqual([r.code, r.err, r.out], [1, [NOT_RUNNING], []]);
});

test("timeout: its own line and 1", async () => {
  const r = await run(async () => {
    throw new DOMException("timed out", "TimeoutError");
  });
  assert.equal(r.code, 1);
  assert.match(r.err.join("\n"), /^the hub did not answer within 5 s/);
});

test("status 500: the HTTP status and 1", async () => {
  const r = await run(async () => new Response("x", { status: 500 }));
  assert.equal(r.code, 1);
  assert.match(r.err.join("\n"), /^the hub answered HTTP 500 /);
});

test("a body that is not the view: unreadable answer and 1", async () => {
  const r = await run(async () => Response.json({ rows: "no" }));
  assert.equal(r.code, 1);
  assert.match(r.err.join("\n"), /^unreadable answer /);
});

test("text from the hub cannot drive the terminal: control characters print as \\xNN", () => {
  const r = row({
    id: "a1",
    name: "al\x1b[2Jpha",
    domain: "web\x07",
    state: "on",
    port: 3101,
    status: status("waiting", { lastLine: "one\ttwo\x9b\nthree\x7f" }),
  });
  const errs = [{ file: "/i/a\x1b.json", reason: "bad\rline", at: "t", sidecar: null }];
  assert.deepEqual(hubText(view([r], errs)), [
    "The hub could not read one file",
    "Projects from the last good copy are shown; fix the file to update them.",
    "  /i/a\\x1b.json: bad\\x0dline",
    "Needs you",
    "  al\\x1b[2Jpha · needs you · web\\x07 · http://127.0.0.1:3101/",
    "    one\\x09two\\x9b",
    "    three\\x7f",
  ]);
});

test("the page's row text rules: a waiting row with no question, an off row's port", () => {
  const r = row({
    id: "a1",
    name: "alpha",
    domain: "webapp",
    state: "on",
    port: 3101,
    status: status("waiting"),
  });
  const off = row({ id: "b1", name: "beta", domain: "webapp", port: 3102 });
  assert.deepEqual(hubText(view([r, off])), [
    "Needs you",
    "  alpha · needs you · webapp · http://127.0.0.1:3101/",
    "    It is waiting for you.",
    "webapp",
    "  beta · off · :3102",
  ]);
});

test("a 200 view whose rows cannot be read: unreadable answer and 1, never a throw", async () => {
  for (const rows of [[null], [{}], [{ id: "a", state: "off", name: { toString: "bad" } }]]) {
    const r = await run(async () => Response.json({ rows, errors: [] }));
    assert.deepEqual([r.code, r.out.length], [1, 0], JSON.stringify(rows));
    assert.match(r.err.join("\n"), /^unreadable answer /);
  }
});

test("the real CLI: `xenomoon hub` against an owned server that answers no view exits 1, unreadable", async () => {
  const srv = http.createServer((req, res) => {
    res.writeHead(req.url === "/api/hub/status" ? 200 : 404, {
      "content-type": "application/json",
    });
    res.end("{}");
  });
  /** @type {number} */
  const port = await new Promise((resolve) => {
    srv.listen(0, "127.0.0.1", () => {
      resolve(/** @type {import("node:net").AddressInfo} */ (srv.address()).port);
    });
  });
  const cli = fileURLToPath(new URL("./xenomoon.js", import.meta.url));
  try {
    /** @type {{ code: unknown, stderr: string }} */
    const { code, stderr } = await new Promise((resolve) => {
      execFile(
        process.execPath,
        [cli, "hub"],
        { env: { ...process.env, XENOMOON_HUB_PORT: String(port) } },
        (err, _out, stderr) => {
          resolve({ code: err ? err.code : 0, stderr });
        },
      );
    });
    assert.equal(code, 1);
    assert.equal(
      stderr.trim(),
      `unreadable answer from the hub at http://127.0.0.1:${port}/api/hub/status`,
    );
  } finally {
    srv.close();
  }
});
