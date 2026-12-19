// A record landed before #215 ends with an extra blank line (the old renderer). Land reads it as
// the same record: never rewritten, never refused, never counted as outstanding.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { landClient, unlandedCount } from "./land.js";

const app = mkdtempSync(path.join(tmpdir(), "land-oldform-"));
after(() => {
  rmSync(app, { recursive: true, force: true });
});

/** @typedef {import("../../../lib/types.js").FlowState} FlowState */
/** @typedef {import("../../../lib/types.js").LandedEntry} LandedEntry */

/** @type {{ landed?: LandedEntry[] }} */
const s = {};
const held = [{ kind: "business-rules", slug: "first", description: "The rule first.", sections: { why: "The owner said so." } }]; // prettier-ignore
const flowOf = () => ({ issue: "7", at: "build", triage: 0, fix: 0, design: { keep: /** @type {object[]} */ ([]) }, held, landed: s.landed }); // prettier-ignore
const deps = {
  readTasks: () => /** @type {any} */ ([{ id: "t1", kind: "flow", status: "in_progress", title: "#7", flow: flowOf() }]), // prettier-ignore
  writeFlow: (
    /** @type {string} */ _i,
    /** @type {(f: FlowState) => { state?: FlowState, error?: string }} */ fn,
  ) => {
    const r = fn(/** @type {FlowState} */ (flowOf()));
    if (!r.state) return { error: r.error ?? "" };
    s.landed = r.state.landed;
    return { state: r.state };
  },
  changeDirFor: () => app,
};

test("an earlier flow's record in the old form (extra end line) is unchanged, not refused, not counted", () => {
  assert.ok("text" in landClient("7", deps));
  const file = path.join(app, "docs", "library", "business-rules", "first.md");
  const old = `${readFileSync(file, "utf8")}\n`;
  writeFileSync(file, old);
  s.landed = undefined; // the next flow of issue 7: a new land list
  assert.equal(unlandedCount("7", deps), 0);
  const r = landClient("7", deps);
  assert.match("text" in r ? r.text : r.refused, /unchanged: business-rules\/first/);
  assert.equal(readFileSync(file, "utf8"), old);
});
