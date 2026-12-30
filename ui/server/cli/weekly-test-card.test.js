// The test card command (#326 F14): it only asks the running hub; with no hub it writes nothing.
// The hub's address makes its one fixed card, reads no body and keeps the Host/Origin guard.
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeHubHandler } from "../features/hub/server.js";
import { testCard } from "./weekly-test-card.js";

test("with no hub running the command says so, exits 1 and asks nothing else", async () => {
  /** @type {string[]} */
  const urls = [];
  /** @type {string[]} */
  const lines = [];
  /** @type {typeof fetch} */
  const fetchImpl = (url) => {
    urls.push(url instanceof Request ? url.url : url instanceof URL ? url.href : url);
    return Promise.reject(new TypeError("fetch failed"));
  };
  assert.equal(await testCard({ port: 3999, fetchImpl, log: (l) => lines.push(l) }), 1);
  assert.deepEqual(urls, ["http://127.0.0.1:3999/api/hub/weekly-test-card"]);
  assert.deepEqual(lines, ["No hub is running: no test card was made, nothing was written."]);
});

test("a hub that made the card: exit 0", async () => {
  /** @type {typeof fetch} */
  const fetchImpl = () => Promise.resolve(new Response(JSON.stringify({ made: true })));
  assert.equal(await testCard({ port: 3999, fetchImpl, log: () => {} }), 0);
});

/** POST the hub's test-card address with `headers`; status and body.
 * @param {{ weeklyTest?: () => Promise<boolean> }} extra @param {Record<string, string>} headers */
function post(extra, headers) {
  const deps = /** @type {import("../features/hub/server.js").HubDeps} */ (/** @type {unknown} */ ({ ownHost: "127.0.0.1:3110", ...extra })); // prettier-ignore
  return new Promise((resolve) => {
    let status = 0;
    const res = {
      headersSent: false,
      writeHead: (/** @type {number} */ s) => (status = s),
      setHeader: () => {},
      end: (/** @type {string} */ body) => {
        resolve({ status, body: /** @type {unknown} */ (JSON.parse(body)) });
      },
    };
    const req = { method: "POST", url: "/api/hub/weekly-test-card", headers };
    makeHubHandler(deps)(/** @type {never} */ (req), /** @type {never} */ (res));
  });
}

test("the hub's address makes the fixed card once a call, behind the Host/Origin guard", async () => {
  let calls = 0;
  const weeklyTest = () => ((calls += 1), Promise.resolve(true));
  assert.deepEqual(await post({ weeklyTest }, { host: "127.0.0.1:3110" }), { status: 200, body: { made: true } }); // prettier-ignore
  const foreign = { host: "127.0.0.1:3110", origin: "http://evil.invalid" };
  assert.deepEqual(await post({ weeklyTest }, foreign), { status: 403, body: { error: "forbidden origin" } }); // prettier-ignore
  assert.equal(calls, 1);
  assert.deepEqual(await post({}, { host: "127.0.0.1:3110" }), { status: 404, body: { error: "no weekly cards in this hub" } }); // prettier-ignore
});
