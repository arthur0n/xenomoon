// A second flow of one issue (#214): a file the earlier flow's land wrote is not on the new flow's
// land list. It is adopted as an earlier entry (hash unknown): never removed, never rewritten.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { earlierText, landClient, unlandedCount } from "./land.js";

/** @type {string[]} */
const made = [];
after(() => {
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

/** @typedef {import("../../../lib/types.js").FlowState} FlowState */
/** @typedef {import("../../../lib/types.js").LandedEntry} LandedEntry */

/** A held business rule of slug `slug`. @param {string} slug @param {Record<string, unknown>} [more] */
const held = (slug, more = {}) => ({ kind: "business-rules", slug, description: `The rule ${slug}.`, sections: { why: "The owner said so." }, ...more }); // prettier-ignore

/** Issue 7's open flow over a mutable state `s` (held records, decisions to keep, land list); one
 * change folder, or two repos (alpha-app, alpha-site) when `repos`. @param {boolean} [repos] */
function rig(repos = false) {
  const app = mkdtempSync(path.join(tmpdir(), "land-earlier-app-"));
  const site = mkdtempSync(path.join(tmpdir(), "land-earlier-site-"));
  made.push(app, site);
  /** @type {{ held: object[], keep: object[], landed?: LandedEntry[] }} */
  const s = { held: [], keep: [] };
  const flowOf = () => ({ issue: "7", at: "build", triage: 0, fix: 0, design: { keep: s.keep }, held: s.held, landed: s.landed }); // prettier-ignore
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
    ...(repos
      ? { repoFolders: () => [{ name: "alpha-app", dir: app, why: "" }, { name: "alpha-site", dir: site, why: "" }] } // prettier-ignore
      : {}),
  };
  /** The record file of `slug` under `dir`. @param {string} slug @param {string} [dir] */
  const file = (slug, dir = app) => path.join(dir, "docs", "library", "business-rules", `${slug}.md`); // prettier-ignore
  /** The next flow of issue 7: the same folders, a new land list. @param {object[]} h */
  const nextFlow = (h) => {
    s.held = h;
    s.landed = undefined;
  };
  return { deps, s, file, nextFlow, site };
}

/** A land result as one text. @param {ReturnType<typeof landClient>} r */
const textOf = (r) => ("text" in r ? r.text : r.refused);

test("a second flow of one issue lands its record and leaves the first flow's record in place", () => {
  const { deps, s, file, nextFlow } = rig();
  s.held = [held("first")];
  assert.ok("text" in landClient("7", deps));
  const first = readFileSync(file("first"), "utf8");
  nextFlow([held("second")]);
  const r = landClient("7", deps);
  assert.ok("text" in r, textOf(r));
  assert.match(r.text, /written: business-rules\/second/);
  assert.equal(readFileSync(file("first"), "utf8"), first);
  assert.deepEqual(s.landed?.find((e) => typeof e !== "string" && e.id === "business-rules/first"), { id: "business-rules/first", sha256: null, earlier: true }); // prettier-ignore
  assert.equal(unlandedCount("7", deps), 0);
  s.held = [];
  assert.match(textOf(landClient("7", deps)), /removed: business-rules\/second/);
  assert.equal(readFileSync(file("first"), "utf8"), first);
  assert.equal(existsSync(file("second")), false);
});

test("an earlier flow's file the new flow stores: same text unchanged, other text refused and counted, never rewritten", () => {
  const { deps, s, file, nextFlow } = rig();
  s.held = [held("first")];
  landClient("7", deps);
  const first = readFileSync(file("first"), "utf8");
  nextFlow([held("first")]);
  assert.match(textOf(landClient("7", deps)), /unchanged: business-rules\/first/);
  assert.equal(unlandedCount("7", deps), 0);
  s.held = [held("first", { description: "The rule changed." })];
  assert.equal(unlandedCount("7", deps), 1);
  assert.deepEqual(landClient("7", deps), { refused: earlierText(file("first")) });
  assert.equal(readFileSync(file("first"), "utf8"), first);
});

test("an earlier flow's file whose record is now internal is neither refused, counted nor removed", () => {
  const { deps, s, file, nextFlow } = rig();
  const A = { sentence: "Rule first", why: "Said so.", audience: "client" };
  s.keep = [A];
  landClient("7", deps);
  const decision = path.join(path.dirname(path.dirname(file("x"))), "decisions", "7-rule-first.md");
  const first = readFileSync(decision, "utf8");
  nextFlow([held("other")]);
  s.keep = [{ ...A, audience: "internal" }];
  assert.equal(unlandedCount("7", deps), 1); // only "other"
  const r = landClient("7", deps);
  assert.ok("text" in r, textOf(r));
  assert.equal(unlandedCount("7", deps), 0);
  assert.equal(readFileSync(decision, "utf8"), first);
});

test("with two repos an earlier flow's file is adopted in its repo and stays", () => {
  const { deps, s, file, nextFlow, site } = rig(true);
  s.held = [held("first", { repo: "alpha-site" })];
  assert.ok("text" in landClient("7", deps));
  nextFlow([held("second", { repo: "alpha-app" })]);
  const r = landClient("7", deps);
  assert.ok("text" in r, textOf(r));
  assert.deepEqual(s.landed?.find((e) => typeof e !== "string" && e.id === "business-rules/first"), { id: "business-rules/first", sha256: null, earlier: true, repo: "alpha-site" }); // prettier-ignore
  assert.equal(unlandedCount("7", deps), 0);
  s.held = [];
  assert.ok("text" in landClient("7", deps));
  assert.equal(existsSync(file("first", site)), true);
  assert.equal(existsSync(file("second")), false);
});
