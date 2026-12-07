// makeTranscriptData: the old page's path, method, header and body; a rejected fetch gives
// { ok: false }; the server's 400 JSON answer passes its body through.
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeTranscriptData } from "./transcript-data.js";

/** @typedef {{ method: string, headers: Record<string, string>, body: string }} PostInit */

/** @param {unknown} body */
const jsonReply = (body) =>
  Promise.resolve({
    headers: { get: () => "application/json" },
    json: () => Promise.resolve(body),
  });

void test("POST /api/transcript with the JSON header and body", async () => {
  /** @type {{ url: string, init: PostInit }[]} */
  const calls = [];
  const d = makeTranscriptData({
    fetch: (url, init) => {
      calls.push({ url, init });
      return jsonReply({ path: "transcripts/a.md" });
    },
  });
  const r = await d.save({ name: "a", text: "hello" });
  assert.deepEqual(calls, [
    {
      url: "/api/transcript",
      init: {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "a", text: "hello" }),
      },
    },
  ]);
  assert.deepEqual(r, { ok: true, data: { path: "transcripts/a.md" } });
});

void test("a rejected fetch resolves { ok: false }", async () => {
  const d = makeTranscriptData({ fetch: () => Promise.reject(new Error("down")) });
  assert.deepEqual(await d.save({ name: "a", text: "b" }), { ok: false });
});

void test("a 400 JSON answer passes its body through", async () => {
  const d = makeTranscriptData({ fetch: () => jsonReply({ error: "empty transcript text" }) });
  assert.deepEqual(await d.save({ name: "a", text: "b" }), {
    ok: true,
    data: { error: "empty transcript text" },
  });
});
