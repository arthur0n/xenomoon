// readEpicMaps on the GitHub store (#155): the one `gh issue list` carries a time limit, its
// result stands for EPIC_MAPS_TTL_MS (an empty one too), and a read that fails or times out is
// no epic, never a throw. gh is an in-process fake through makeEpicTool({ exec }); the clock is
// passed in, nothing sleeps.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

process.env.GAME_DIR = mkdtempSync(path.join(tmpdir(), "xeno-epic-maps-"));
const { EPIC_MAPS_TIMEOUT_MS, EPIC_MAPS_TTL_MS, makeEpicTool, readEpicMaps } =
  await import("./epic-tool.js");

/** @type {Array<{ args: string[], opts: { timeout?: number } }>} */
const lists = [];
/** What the next `gh issue list` does: its stdout, or an error to throw. @type {string | Error} */
let answer = "[]";
makeEpicTool({
  exec: (cmd, args, opts) => {
    if (cmd === "git") return "git@example.test:acme-co/acme-api.git";
    lists.push({ args, opts: /** @type {{ timeout?: number }} */ (opts) });
    if (answer instanceof Error) throw answer;
    return answer;
  },
});

const EPIC = JSON.stringify([{ number: 8, title: "Epic: big", body: "## Slices\n\n- [ ] #3 A\n" }]);

test("the GitHub read carries the time limit and is read once within the cache time", () => {
  answer = EPIC;
  const t0 = 1_000_000;
  const first = readEpicMaps({ now: () => t0 });
  assert.deepEqual(first, [{ ref: "8", title: "Epic: big", slices: ["- [ ] #3 A"] }]);
  assert.equal(lists.length, 1);
  assert.equal(lists[0]?.opts.timeout, EPIC_MAPS_TIMEOUT_MS);
  assert.equal(EPIC_MAPS_TIMEOUT_MS, 10_000);
  answer = "[]";
  assert.deepEqual(readEpicMaps({ now: () => t0 + EPIC_MAPS_TTL_MS - 1 }), first);
  assert.equal(lists.length, 1, "no second gh call within the cache time");
  assert.deepEqual(readEpicMaps({ now: () => t0 + EPIC_MAPS_TTL_MS }), []);
  assert.equal(lists.length, 2, "read again once the cache time is over");
  assert.deepEqual(readEpicMaps({ now: () => t0 + EPIC_MAPS_TTL_MS + 1 }), []);
  assert.equal(lists.length, 2, "an empty result is cached too");
});

test("a read that times out or fails gives no epic, does not throw, and is not repeated", () => {
  lists.length = 0;
  const t0 = 50_000_000;
  answer = Object.assign(new Error("spawnSync gh ETIMEDOUT"), { code: "ETIMEDOUT" });
  assert.deepEqual(readEpicMaps({ now: () => t0 }), []);
  answer = EPIC;
  assert.deepEqual(readEpicMaps({ now: () => t0 + 1 }), []);
  assert.equal(lists.length, 1, "the failed read stands for the cache time");
});
