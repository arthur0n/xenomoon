// POST /api/hub/rows/<id>/sessions/<key>/stop over a real port-0 hub handler with a fake probe,
// a fake fetch and a fake feed: ids, the guard, and the refresh after an accepted stop.
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { makeHubHandler, startHubServer } from "./server.js";
import { withDeadline } from "../../core/http/test-deadline.js";

/** @type {import("./rows.js").HubRow} */
const ROW = {
  id: "a".repeat(16),
  install: "/tmp/install-a",
  name: "install-a",
  project: "/tmp/project-a",
  port: 3001,
  domain: null,
};
/** @type {string[]} */
const events = [];
let probeState = /** @type {"on" | "off"} */ ("on");
let projectStatus = 200;
let refreshFails = false;
const deps = {
  load: () => ({ rows: [ROW], errors: [] }),
  feed: /** @type {import("./server.js").HubFeed} */ (
    /** @type {unknown} */ ({
      refresh: async () => {
        events.push("refresh");
        if (refreshFails) throw new Error("refresh down");
      },
    })
  ),
  stream: /** @type {import("./server.js").HubStream} */ (/** @type {unknown} */ ({})),
  lifecycle: {
    start: async () => ({ ok: true, code: 200, state: /** @type {const} */ ("on") }),
    stop: async () => ({ ok: true, code: 200, state: /** @type {const} */ ("off") }),
  },
  ownHost: "",
  probe: async () => {
    events.push("probe");
    return { state: probeState };
  },
  fetchImpl: /** @type {typeof fetch} */ (
    /** @type {unknown} */ (
      async (/** @type {string} */ url) => {
        events.push(`fetch ${url}`);
        return { status: projectStatus };
      }
    )
  ),
};
/** @type {import("node:http").Server} */
let server;
let port = 0;

before(async () => {
  const started = await startHubServer({ handler: makeHubHandler(deps), port: 0 });
  server = started.server;
  port = Number(new URL(started.address).port);
  deps.ownHost = `127.0.0.1:${String(port)}`;
});
after(async () => {
  await new Promise((resolve) => {
    server.close(() => {
      resolve(undefined);
    });
  });
});
beforeEach(() => {
  events.length = 0;
  probeState = "on";
  projectStatus = 200;
  refreshFails = false;
});

/** One POST with no body. @param {string} path @param {Record<string, string>} [headers]
 * @returns {Promise<{ status: number | undefined, body: Record<string, unknown> }>} */
function post(path, headers = {}) {
  /** @type {import("node:http").ClientRequest | undefined} */
  let req;
  return withDeadline(
    `POST ${path}`,
    (resolve, reject) => {
      req = http.request(
        { host: "127.0.0.1", port, path, method: "POST", agent: false, headers },
        (res) => {
          let text = "";
          res.setEncoding("utf8");
          res.on("data", (/** @type {string} */ c) => {
            text += c;
          });
          res.on("end", () => {
            const parsed = /** @type {unknown} */ (JSON.parse(text));
            resolve({
              status: res.statusCode,
              body: /** @type {Record<string, unknown>} */ (parsed),
            });
          });
        },
      );
      req.on("error", reject);
      req.end();
    },
    () => req?.destroy(),
  );
}
const stopPath = (/** @type {string} */ id, /** @type {string} */ key) =>
  `/api/hub/rows/${id}/sessions/${key}/stop`;

test("an accepted stop answers 200 ok, forwards the key, and refreshes the feed once", async () => {
  const res = await post(stopPath(ROW.id, "s-1_A"));
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { ok: true, code: 200 });
  assert.deepEqual(events, [
    "probe",
    "fetch http://127.0.0.1:3001/api/sessions/s-1_A/stop",
    "refresh",
  ]);
});

test("a refused stop (project 404) answers 404 with its reason and does not refresh", async () => {
  projectStatus = 404;
  const res = await post(stopPath(ROW.id, "s1"));
  assert.equal(res.status, 404);
  assert.equal(res.body["reason"], "That session has already ended.");
  assert.equal(events.includes("refresh"), false);
});

test("a row that is not on answers 409 with a reason and no request to the project", async () => {
  probeState = "off";
  const res = await post(stopPath(ROW.id, "s1"));
  assert.equal(res.status, 409);
  assert.match(String(res.body["reason"]), /Start the project first/);
  assert.deepEqual(events, ["probe"]);
});

test("an unknown row id answers 404 unknown row, with no probe", async () => {
  const res = await post(stopPath("b".repeat(16), "s1"));
  assert.equal(res.status, 404);
  assert.equal(res.body["error"], "unknown row");
  assert.deepEqual(events, []);
});

test("a malformed percent-escape in the id or in the key answers 404 and does not throw", async () => {
  const badId = await post(stopPath("%E0%A4%A", "s1"));
  assert.equal(badId.status, 404);
  const badKey = await post(stopPath(ROW.id, "%E0%A4%A"));
  assert.equal(badKey.status, 404);
  assert.deepEqual(events, []);
});

test("a foreign Origin answers 403 and neither probe nor fetch runs", async () => {
  const res = await post(stopPath(ROW.id, "s1"), { origin: "http://evil.example:9999" });
  assert.equal(res.status, 403);
  assert.equal(res.body["error"], "forbidden origin");
  assert.deepEqual(events, []);
});

test("a foreign Host answers 403 and neither probe nor fetch runs", async () => {
  const res = await post(stopPath(ROW.id, "s1"), { host: "evil.example:9999" });
  assert.equal(res.status, 403);
  assert.equal(res.body["error"], "forbidden host");
  assert.deepEqual(events, []);
});

test("a refresh that rejects does not change the 200 answer", async () => {
  refreshFails = true;
  const res = await post(stopPath(ROW.id, "s1"));
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { ok: true, code: 200 });
  assert.equal(events.at(-1), "refresh");
});

test("a key that decodes to .. or to text with a slash answers 404 with its reason, no probe, no fetch", async () => {
  for (const key of ["%2E%2E", "a%2Fb"]) {
    const res = await post(stopPath(ROW.id, key));
    assert.equal(res.status, 404, key);
    assert.equal(res.body["reason"], "That session has already ended.", key);
    assert.deepEqual(events, [], key);
  }
});
