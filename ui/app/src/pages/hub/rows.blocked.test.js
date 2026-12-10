// The blocked row (#159): a project whose status is waiting on an issue blocked at Publish shows
// as needing the owner, with "blocked: #N" (the text ui/server/core/http/status.js sends).
import { test } from "node:test";
import assert from "node:assert/strict";
import { screenOf } from "./rows.js";

void test("the hub row shows a blocked project as needing the owner, with the reason", () => {
  const status = { name: "demo", path: "/p/demo", domain: "webapp", port: 3117, pid: 42, state: "waiting", sessions: 0, lastLine: "blocked: #12", at: "2026-12-10T12:00:00.000Z" }; // prettier-ignore
  const row = /** @type {import("./rows.js").HubViewRow} */ (
    /** @type {unknown} */ ({ id: "a", install: "/i", name: "demo", project: "/p/demo", port: 3117, domain: null, state: "on", status }) // prettier-ignore
  );
  const s = screenOf(row);
  assert.equal(s.state, "needs-you");
  assert.equal(s.waiting, "blocked: #12");
});
