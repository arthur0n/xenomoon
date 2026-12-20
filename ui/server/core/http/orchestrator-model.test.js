// /api/orchestrator-model (#210): GET gives the saved model (opus by default) and the choices; POST
// saves a model of the list into the project's settings file and answers { model }; a value not in
// the list answers 400 and writes nothing; a write that fails answers 500 { error }, file unchanged.
import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { projectSettingsFile } from "../../../lib/project-paths.js";
import { makeOrchestratorModelRoutes } from "./orchestrator-model.js";

/** @param {(dir: string) => Promise<void> | void} fn */
async function withProject(fn) {
  const dir = mkdtempSync(path.join(tmpdir(), "xm-orch-model-"));
  try {
    await fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** POST `body` (a string is sent as is) through the route.
 * @param {string} projectDir @param {unknown} body
 * @returns {Promise<{ code: number, body: unknown }>} */
function post(projectDir, body) {
  const route = makeOrchestratorModelRoutes({ projectDir }).post;
  return new Promise((resolve) => {
    const req = new EventEmitter();
    let code = 0;
    const res = {
      writeHead: (/** @type {number} */ c) => {
        code = c;
      },
      end: (/** @type {string} */ text) => {
        resolve({ code, body: /** @type {unknown} */ (JSON.parse(text)) });
      },
    };
    route(/** @type {any} */ (req), /** @type {any} */ (res));
    req.emit("data", Buffer.from(typeof body === "string" ? body : JSON.stringify(body)));
    req.emit("end");
  });
}

/** @param {string} dir @returns {unknown} */
const fileOf = (dir) => JSON.parse(readFileSync(projectSettingsFile(dir), "utf8"));

void test("GET gives opus and the three choices when nothing is saved", async () => {
  await withProject((dir) => {
    assert.deepEqual(makeOrchestratorModelRoutes({ projectDir: dir }).get(), {
      model: "opus",
      choices: ["opus", "sonnet", "haiku"],
    });
  });
});

void test("POST sonnet writes the file, keeps other keys, answers { model }; GET then gives it", async () => {
  await withProject(async (dir) => {
    mkdirSync(path.join(dir, ".xenomoon"));
    writeFileSync(projectSettingsFile(dir), JSON.stringify({ onboarded: true }));
    assert.deepEqual(await post(dir, { model: "sonnet" }), {
      code: 200,
      body: { model: "sonnet" },
    });
    assert.deepEqual(fileOf(dir), { onboarded: true, orchestratorModel: "sonnet" });
    assert.equal(makeOrchestratorModelRoutes({ projectDir: dir }).get().model, "sonnet");
  });
});

void test("POST a value not in the list answers 400 and writes nothing", async () => {
  await withProject(async (dir) => {
    for (const body of [{ model: "gpt" }, { model: 1 }, {}, "not json"]) {
      const r = await post(dir, body);
      assert.equal(r.code, 400, JSON.stringify(body));
      assert.equal(typeof (/** @type {{ error?: unknown }} */ (r.body).error), "string");
    }
    assert.throws(() => readFileSync(projectSettingsFile(dir)), { code: "ENOENT" });
  });
});

void test("POST whose write fails answers 500 { error }, the file unchanged", async () => {
  await withProject(async (dir) => {
    const marker = path.join(dir, ".xenomoon");
    mkdirSync(marker);
    writeFileSync(projectSettingsFile(dir), JSON.stringify({ orchestratorModel: "haiku" }));
    chmodSync(marker, 0o555); // no new file inside: the temp file of the write cannot be made
    try {
      assert.deepEqual(await post(dir, { model: "sonnet" }), {
        code: 500,
        body: { error: "Could not save the setting" },
      });
    } finally {
      chmodSync(marker, 0o755);
    }
    assert.deepEqual(fileOf(dir), { orchestratorModel: "haiku" });
  });
});
