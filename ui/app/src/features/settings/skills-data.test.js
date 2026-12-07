// makeSkillsData: the old page's paths, methods, headers and bodies; a rejected fetch, an unparsable
// body or a POST answer that is not JSON gives { ok: false }; a non-2xx JSON body passes through.
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeSkillsData } from "./skills-data.js";

/** @typedef {{ method: string, headers: Record<string, string>, body: string }} PostInit */

/** A fake fetch recording each call; every answer is `reply()`.
 * @param {() => Promise<{ headers: { get: (n: string) => string | null }, json: () => Promise<unknown> }>} reply */
function fakeFetch(reply) {
  /** @type {{ url: string, init: PostInit | undefined }[]} */
  const calls = [];
  /** @param {string} url @param {PostInit} [init] */
  const fetch = (url, init) => {
    calls.push({ url, init });
    return reply();
  };
  return { fetch, calls };
}

/** @param {unknown} body @param {string | null} [type] */
const json =
  (body, type = "application/json; charset=utf-8") =>
  () =>
    Promise.resolve({ headers: { get: () => type }, json: () => Promise.resolve(body) });

void test("the same paths, methods, headers and bodies as the old page", async () => {
  const f = fakeFetch(json({ ok: true }));
  const d = makeSkillsData({ fetch: f.fetch });
  await d.loadSkills();
  await d.loadAgentSkills();
  await d.saveSkills({ "*": "off", a: "on" });
  await d.saveAgentSkills([{ agent: "x", skill: "y", on: true }]);
  await d.saveSetup({ context: "new-project", overrides: { a: "off" } });
  const post = (/** @type {unknown} */ body) => ({
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  assert.deepEqual(f.calls, [
    { url: "/api/skills", init: undefined },
    { url: "/api/agent-skills", init: undefined },
    { url: "/api/skills", init: post({ overrides: { "*": "off", a: "on" } }) },
    { url: "/api/agent-skills", init: post({ changes: [{ agent: "x", skill: "y", on: true }] }) },
    { url: "/api/setup/skills", init: post({ context: "new-project", overrides: { a: "off" } }) },
  ]);
});

void test("a rejected fetch or an unparsable body resolves { ok: false } on every call", async () => {
  const bad = [
    () => Promise.reject(new Error("down")),
    () =>
      Promise.resolve({
        headers: { get: () => "application/json" },
        json: () => Promise.reject(new SyntaxError("bad")),
      }),
  ];
  for (const reply of bad) {
    const d = makeSkillsData({ fetch: fakeFetch(reply).fetch });
    const all = await Promise.all([
      d.loadSkills(),
      d.loadAgentSkills(),
      d.saveSkills({}),
      d.saveAgentSkills([]),
      d.saveSetup({ context: "", overrides: {} }),
    ]);
    assert.deepEqual(all, Array(5).fill({ ok: false }));
  }
});

void test("a POST answer without a JSON content type is a failure; a GET is not checked", async () => {
  const d = makeSkillsData({ fetch: fakeFetch(json({ ok: true }, "text/plain")).fetch });
  assert.deepEqual(await d.saveSkills({}), { ok: false });
  assert.deepEqual(await d.saveSetup({ context: "", overrides: {} }), { ok: false });
  assert.deepEqual(await d.loadSkills(), { ok: true, data: { ok: true } });
});

void test("a 400 JSON answer passes its body through", async () => {
  const d = makeSkillsData({ fetch: fakeFetch(json({ error: "bad request" })).fetch });
  assert.deepEqual(await d.saveAgentSkills([]), { ok: true, data: { error: "bad request" } });
});
