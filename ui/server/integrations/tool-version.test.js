import { test } from "node:test";
import assert from "node:assert/strict";
import { parseVersion, readToolVersion, parseHermesBanner } from "./tool-version.js";

test("parseVersion reads the codex banner", () => {
  assert.equal(parseVersion("codex-cli 0.157.0\n"), "0.157.0");
});

test("parseVersion reads the kimi banner", () => {
  assert.equal(parseVersion("kimi, version 1.49.0"), "1.49.0");
});

test("parseVersion reads the hermes banner, not its date or commit", () => {
  const banner =
    "Hermes Agent v0.17.0 (2026.6.19) · upstream 3c75e115 · local 229cd5bf (+1 carried commit)";
  assert.equal(parseVersion(banner), "0.17.0");
});

test("readToolVersion reports a missing command as status null", () => {
  assert.equal(readToolVersion("xenomoon-no-such-command-xyz", 2000).status, null);
});

test("readToolVersion returns the raw banner text next to the parsed version", () => {
  assert.equal(readToolVersion(process.execPath, 5000).text?.trim(), process.version);
});

test("parseHermesBanner reads semver and date; another shape gives undefined parts", () => {
  const banner = "Hermes Agent v0.17.0 (2026.6.19) · upstream 3c75e115 · local 229cd5bf";
  assert.deepEqual(parseHermesBanner(banner), { semver: "0.17.0", date: "2026.6.19" });
  assert.deepEqual(parseHermesBanner("garbage"), { semver: undefined, date: undefined });
});
