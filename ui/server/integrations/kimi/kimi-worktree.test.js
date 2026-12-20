// newKimiRunId (#87): two Kimi runs started in the same millisecond get distinct ids, so they
// never share a worktree folder or a `kimi/<id>` branch.
import assert from "node:assert/strict";
import { test } from "node:test";
import { newKimiRunId } from "./kimi-worktree.js";

test("two run ids with the same time differ and keep the k<base36>-<6 hex> shape", () => {
  const now = 1_700_000_000_000;
  const a = newKimiRunId(now);
  const b = newKimiRunId(now);
  assert.notEqual(a, b);
  for (const id of [a, b]) assert.match(id, new RegExp(`^k${now.toString(36)}-[0-9a-f]{6}$`));
});
