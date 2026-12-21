// #224: an own record whose frontmatter real YAML refuses or reads differently (an older writer
// left `description: Keep text # including this` unquoted) is never "unchanged": land rewrites it
// when its landed hash is known, and refuses it, untouched, when the hash is unknown.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { landClient } from "./land.js";

const app = mkdtempSync(path.join(tmpdir(), "land-yaml-"));
after(() => {
  rmSync(app, { recursive: true, force: true });
});

/** @typedef {import("../../../lib/types.js").FlowState} FlowState */
/** @typedef {import("../../../lib/types.js").LandedEntry} LandedEntry */

/** @type {{ landed?: LandedEntry[] }} */
const s = {};
const description = "Keep text # including this";
const held = [{ kind: "business-rules", slug: "first", description, sections: { why: "The owner said so." } }]; // prettier-ignore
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
const file = path.join(app, "docs", "library", "business-rules", "first.md");
const id = "business-rules/first";

/** Land once, then put the file back as an older writer left it (the value unquoted). */
function brokenLanded() {
  assert.ok("text" in landClient("7", deps));
  const good = readFileSync(file, "utf8");
  const broken = good.replace(`description: "${description}"`, `description: ${description}`);
  assert.notEqual(broken, good);
  writeFileSync(file, broken);
  return { good, broken };
}

test("a broken own file with a known hash is rewritten, not called unchanged", () => {
  const { good, broken } = brokenLanded();
  s.landed = [{ id, sha256: createHash("sha256").update(broken).digest("hex") }];
  const r = landClient("7", deps);
  assert.match("text" in r ? r.text : r.refused, /written: business-rules\/first/);
  assert.equal(readFileSync(file, "utf8").replace(/at: \S+ }/, ""), good.replace(/at: \S+ }/, "")); // prettier-ignore
});

test("a broken own file with no known hash (old list form) is refused and not adopted", () => {
  const { broken } = brokenLanded();
  s.landed = [id];
  const r = landClient("7", deps);
  assert.ok("refused" in r);
  assert.match(r.refused, /was changed after it was landed/);
  assert.equal(readFileSync(file, "utf8"), broken);
  assert.deepEqual(s.landed, [id]);
});
