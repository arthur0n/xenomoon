// weekly-health.js (#203): the weekly report a webapp project runs. No network: every GitHub and
// registry read goes through a fake fetch.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { isNewer, pinsBehind, readAlerts, reportText, run } from "./weekly-health.js";

const API = "https://api.github.test";
const REG = "https://registry.npmjs.org";
const REPO = "alpha-co/alpha-app";

/**
 * A fake fetch from a URL→reply table; it records every call.
 * @param {Record<string, { status?: number, body: unknown, link?: string }>} routes
 */
function fakeFetch(routes) {
  /** @type {{ url: string, method: string, body: unknown }[]} */
  const calls = [];
  /** @type {import("./weekly-health.js").FetchLike} */
  const fetch = async (url, init = {}) => {
    const method = init.method ?? "GET";
    calls.push({ url, method, body: init.body ? JSON.parse(init.body) : null });
    const r = routes[`${method} ${url}`];
    if (!r) throw new Error(`unexpected ${method} ${url}`);
    const status = r.status ?? 200;
    return {
      ok: status < 300,
      status,
      headers: { get: (/** @type {string} */ n) => (n === "link" ? (r.link ?? null) : null) },
      json: async () => r.body,
    };
  };
  return { fetch, calls };
}

const ALERTS = `${API}/repos/${REPO}/dependabot/alerts?state=open&per_page=100`;
const PAGE2 = `${API}/repos/${REPO}/dependabot/alerts?state=open&per_page=100&after=abc`;
const ISSUES = `${API}/repos/${REPO}/issues`;
const LIST = `${ISSUES}?state=open&labels=weekly-health&per_page=100`;
const sev = (/** @type {string} */ s) => ({ security_vulnerability: { severity: s } });
const gh = (/** @type {import("./weekly-health.js").FetchLike} */ fetch) => ({
  api: API,
  repo: REPO,
  token: "t",
  fetch,
});

test("every page of alerts is read before counting: a critical alert on page 2 is counted", async () => {
  const { fetch } = fakeFetch({
    [`GET ${ALERTS}`]: { body: [sev("high"), sev("low")], link: `<${PAGE2}>; rel="next"` },
    [`GET ${PAGE2}`]: { body: [sev("critical")] },
  });
  const r = await readAlerts(gh(fetch));
  assert.deepEqual(r, { counts: { critical: 1, high: 1, medium: 0, low: 1 }, total: 3 });
});

test("alerts off is shown as a line in the report, with GitHub's words", async () => {
  const msg = "Dependabot alerts are disabled for this repository.";
  const { fetch } = fakeFetch({ [`GET ${ALERTS}`]: { status: 403, body: { message: msg } } });
  const alerts = await readAlerts(gh(fetch));
  const text = reportText({ repo: REPO, date: "2026-12-21", alerts, behind: [] });
  assert.match(
    text,
    /^Dependabot alerts are off or cannot be read for this repo \(HTTP 403: Dependabot alerts are disabled/m,
  );
});

test("only exact pins behind npm latest are listed; ranges are skipped, scoped names encoded", async () => {
  assert.equal(isNewer("1.2.3", "1.10.0"), true);
  assert.equal(isNewer("2.0.0", "1.9.9"), false);
  assert.equal(isNewer("1.0.0-rc.1", "1.0.0"), true);
  const { fetch, calls } = fakeFetch({
    [`GET ${REG}/old-lib/latest`]: { body: { version: "2.1.0" } },
    [`GET ${REG}/@alpha%2Fkit/latest`]: { body: { version: "3.0.0" } },
    [`GET ${REG}/gone-lib/latest`]: { status: 404, body: {} },
  });
  const pkg = {
    dependencies: { "old-lib": "2.0.9", "ranged-lib": "^1.0.0" },
    devDependencies: { "@alpha/kit": "3.0.0", "gone-lib": "1.0.0" },
  };
  assert.deepEqual(await pinsBehind(pkg, fetch), [
    { name: "gone-lib", pinned: "1.0.0", latest: null },
    { name: "old-lib", pinned: "2.0.9", latest: "2.1.0" },
  ]);
  assert.equal(calls.length, 3);
});

test("the report text holds the counts and the pins table", () => {
  const text = reportText({
    repo: REPO,
    date: "2026-12-21",
    alerts: { counts: { critical: 1, high: 2, medium: 0, low: 0 }, total: 3 },
    behind: [{ name: "old-lib", pinned: "2.0.9", latest: "2.1.0" }],
  });
  assert.match(text, /^Weekly health of alpha-co\/alpha-app, 2026-12-21\./);
  assert.match(text, /^3 open: critical 1, high 2, medium 0, low 0\.$/m);
  assert.match(text, /^\| old-lib \| 2\.0\.9 \| 2\.1\.0 \|$/m);
  const none = reportText({ repo: REPO, date: "d", alerts: { counts: {}, total: 0 }, behind: [] });
  assert.match(none, /^None: every exact pin is at npm latest\.$/m);
});

/**
 * One run in a temp project folder with a package.json; returns the fetch calls and the folder
 * listing before and after.
 * @param {unknown[]} openIssues
 */
async function runOnce(openIssues) {
  const cwd = mkdtempSync(path.join(tmpdir(), "xm-weekly-"));
  try {
    writeFileSync(path.join(cwd, "package.json"), JSON.stringify({ dependencies: {} }));
    const before = readdirSync(cwd);
    const { fetch, calls } = fakeFetch({
      [`GET ${ALERTS}`]: { body: [] },
      [`GET ${LIST}`]: { body: openIssues },
      [`POST ${ISSUES}`]: { body: { number: 9 } },
      [`PATCH ${ISSUES}/4`]: { body: { number: 4 } },
    });
    const env = { GITHUB_REPOSITORY: REPO, GITHUB_TOKEN: "t", GITHUB_API_URL: API };
    const r = await run({ env, fetch, cwd, date: "2026-12-21" });
    assert.deepEqual(readdirSync(cwd), before);
    assert.equal(readFileSync(path.join(cwd, "package.json"), "utf8"), '{"dependencies":{}}');
    return { r, calls };
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

test("a run with no weekly issue creates one, labelled, and writes no file", async () => {
  const { r, calls } = await runOnce([{ number: 12, pull_request: {} }]);
  assert.deepEqual(r, { action: "created", number: 9 });
  const post = /** @type {{ body: { labels: string[] } }} */ (
    calls.find((c) => c.method === "POST")
  );
  assert.deepEqual(post.body.labels, ["weekly-health"]);
});

test("a run with an open weekly issue updates it and creates no second one", async () => {
  const { r, calls } = await runOnce([{ number: 7 }, { number: 4 }]);
  assert.deepEqual(r, { action: "updated", number: 4 });
  assert.equal(calls.filter((c) => c.method === "POST").length, 0);
  const patch = /** @type {{ method: string, body: { body: string } }} */ (calls.at(-1));
  assert.equal(patch.method, "PATCH");
  assert.match(patch.body.body, /0 open: critical 0/);
});

test("the script imports only node: built-ins", () => {
  const src = readFileSync(path.join(import.meta.dirname, "weekly-health.js"), "utf8");
  const specs = [...src.matchAll(/^import\s[^;]*?from\s+"([^"]+)"/gm)].map((m) => m[1]);
  assert.ok(specs.length > 0);
  for (const s of specs) assert.match(String(s), /^node:/);
  assert.doesNotMatch(src, /\bimport\(|\brequire\(/);
});
