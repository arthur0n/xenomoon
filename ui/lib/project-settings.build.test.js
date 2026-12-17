// #191: readBuildOutside is true only for the exact "build": "outside".
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { readBuildOutside } from "./project-settings.js";

test("readBuildOutside: true only for build outside; missing, other or broken reads as the hub builds", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "xeno-build-outside-"));
  try {
    assert.equal(readBuildOutside(dir), false);
    mkdirSync(path.join(dir, ".xenomoon"));
    const file = path.join(dir, ".xenomoon", "settings.json");
    for (const [text, want] of /** @type {[string, boolean][]} */ ([
      ['{"build":"outside"}', true],
      ['{"build":"hub"}', false],
      ['{"build":true}', false],
      ["not json", false],
    ])) {
      writeFileSync(file, text);
      assert.equal(readBuildOutside(dir), want, text);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
