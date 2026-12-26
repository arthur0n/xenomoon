// Client records in a project with several repos (#198): each record lands in the change folder of
// the repo it names; a record naming no repo, or an unknown one, is refused and stays unlanded.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { landClient, unlandedCount } from "./land.js";
import { checkKeep, keepRecords } from "../tasks/design-record.keep.js";
import { holdAction } from "../../mcp-tools/library-tool.hold.js";

/** @type {string[]} */
const made = [];
after(() => {
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

/** @typedef {import("../../../lib/types.js").FlowState} FlowState */
/** @typedef {import("../../../lib/types.js").LandedEntry} LandedEntry */

/** A held business rule of slug `slug`. @param {string} slug @param {Record<string, unknown>} [more] */
const held = (slug, more = {}) => ({ kind: "business-rules", slug, description: `The rule ${slug}.`, sections: { why: "The owner said so." }, ...more }); // prettier-ignore

/** Two repos (alpha-app, alpha-site), each with a change folder of issue 7, and a board whose
 * open flow of issue 7 holds `heldRecs`. @param {object[]} heldRecs @param {object[]} [keep] */
function rig(heldRecs, keep = []) {
  const app = mkdtempSync(path.join(tmpdir(), "land-repo-app-"));
  const site = mkdtempSync(path.join(tmpdir(), "land-repo-site-"));
  made.push(app, site);
  /** @type {{ landed?: LandedEntry[] }} */
  const s = {};
  const flowOf = () => ({ issue: "7", at: "build", triage: 0, fix: 0, design: { keep }, held: heldRecs, landed: s.landed }); // prettier-ignore
  const deps = {
    readTasks: () => /** @type {any} */ ([{ id: "t1", kind: "flow", status: "in_progress", title: "#7", flow: flowOf() }]), // prettier-ignore
    writeFlow: (
      /** @type {string} */ _i,
      /** @type {(f: FlowState) => { state?: FlowState, error?: string }} */ fn,
    ) => {
      // prettier-ignore
      const r = fn(/** @type {FlowState} */ (flowOf()));
      if (!r.state) return { error: r.error ?? "" };
      s.landed = r.state.landed;
      return { state: r.state };
    },
    changeDirFor: () => null,
    repoFolders: () => [
      { name: "alpha-app", dir: app, why: "" },
      { name: "alpha-site", dir: site, why: "" },
    ],
  };
  /** The record file of `slug` under `dir`. @param {string} dir @param {string} slug */
  const file = (dir, slug) => path.join(dir, "docs", "library", "business-rules", `${slug}.md`);
  return { deps, app, site, file, s };
}

/** alpha-site without a change folder, for `why`. @param {string} why */
const noFolder = (why) => ({ name: "alpha-site", dir: /** @type {string} */ (/** @type {unknown} */ (null)), why }); // prettier-ignore

/** A land result as one text. @param {ReturnType<typeof landClient>} r */
const textOf = (r) => ("text" in r ? r.text : r.refused);

void test("two repos with a change folder: each record lands in its own repo's folder", () => {
  const { deps, app, site, file } = rig([held("one", { repo: "alpha-app" }), held("two", { repo: "alpha-site" })]); // prettier-ignore
  assert.equal(unlandedCount("7", deps), 2);
  const r = landClient("7", deps);
  assert.ok("text" in r, textOf(r));
  assert.equal(existsSync(file(app, "one")), true);
  assert.equal(existsSync(file(site, "two")), true);
  assert.equal(existsSync(file(app, "two")), false);
  assert.equal(existsSync(file(site, "one")), false);
  assert.equal(unlandedCount("7", deps), 0);
  assert.doesNotMatch(textOf(landClient("7", deps)), /written/, "a second land changes nothing");
});

void test("a repo key x#12: the change folders are asked for x#12 as it is, so its worktree is found and land counts", () => {
  const { deps, app, file } = rig([held("one", { repo: "x" })]);
  /** @type {unknown[]} */
  const asked = [];
  const keyed = {
    ...deps,
    readTasks: () => /** @type {any} */ ([{ id: "t1", kind: "flow", status: "in_progress", title: "x#12", flow: { issue: "x#12", at: "build", triage: 0, fix: 0, design: { keep: [] }, held: [held("one", { repo: "x" })] } }]), // prettier-ignore
    repoFolders: (/** @type {string | number} */ issue) => {
      asked.push(issue);
      return issue === "x#12" ? [{ name: "x", dir: app, why: "" }] : [];
    },
  };
  assert.equal(unlandedCount("x#12", keyed), 1);
  assert.deepEqual(asked, ["x#12"]);
  const r = landClient("x#12", keyed);
  assert.ok("text" in r, textOf(r));
  assert.equal(existsSync(file(app, "one")), true);
  /** @type {import("../../../lib/types.js").DesignKeep[]} */
  const keep = [{ sentence: "Use one list.", why: "The owner said so.", audience: "client" }];
  assert.match(
    String(keepRecords(keep, "x#12")[0]?.slug),
    /^x-12-/,
    "a decision of x#12 is named as its branch",
  );
});

void test("two repos: a record naming no repo is refused with the repos named and stays unlanded", () => {
  const { deps, app, site, file } = rig([held("one", { repo: "alpha-app" }), held("two")]);
  const r = landClient("7", deps);
  assert.ok("text" in r, textOf(r));
  assert.match(r.text, /business-rules\/two names no repo, .*\(alpha-app, alpha-site\)/);
  assert.equal(existsSync(file(app, "one")), true);
  assert.equal(existsSync(file(app, "two")) || existsSync(file(site, "two")), false);
  assert.equal(unlandedCount("7", deps), 1);
});

void test("a record naming a repo that is not a workspace child is refused and stays unlanded", () => {
  const { deps, app, file } = rig([held("one", { repo: "alpha-app" }), held("two", { repo: "nope" })]); // prettier-ignore
  const r = landClient("7", deps);
  assert.ok("text" in r, textOf(r));
  assert.match(r.text, /business-rules\/two names the repo nope, which is not a repo of this workspace/); // prettier-ignore
  assert.equal(existsSync(file(app, "one")), true);
  assert.equal(unlandedCount("7", deps), 1);
});

void test("a record naming a repo with no change folder is refused with that repo's reason", () => {
  const { deps } = rig([held("one", { repo: "alpha-site" })]);
  const [first] = deps.repoFolders();
  deps.repoFolders = () => [/** @type {NonNullable<typeof first>} */ (first), noFolder("make it")]; // prettier-ignore
  const r = landClient("7", deps);
  assert.match(textOf(r), /business-rules\/one names the repo alpha-site, which has no change folder for issue 7: make it/); // prettier-ignore
  assert.equal(unlandedCount("7", deps), 1);
});

void test("only one repo holds a change folder: a record naming no repo lands there, as before", () => {
  const { deps, app, file } = rig([held("one")]);
  const [first] = deps.repoFolders();
  deps.repoFolders = () => [/** @type {NonNullable<typeof first>} */ (first), noFolder("none")]; // prettier-ignore
  assert.ok("text" in landClient("7", deps));
  assert.equal(existsSync(file(app, "one")), true);
  assert.equal(unlandedCount("7", deps), 0);
});

void test("the same kind/slug in two repos: each repo keeps its own hash, a change in one is landed", () => {
  const site = held("one", { repo: "alpha-site", description: "The site rule." });
  const { deps, app, file, ...r } = rig([held("one", { repo: "alpha-app" }), site]);
  assert.ok("text" in landClient("7", deps));
  assert.match(readFileSync(file(r.site, "one"), "utf8"), /The site rule\./);
  site.description = "The site rule, changed.";
  assert.equal(unlandedCount("7", deps), 1, "the changed site record is not landed yet");
  const out = landClient("7", deps);
  assert.ok("text" in out, textOf(out));
  assert.match(readFileSync(file(r.site, "one"), "utf8"), /The site rule, changed\./);
  assert.match(readFileSync(file(app, "one"), "utf8"), /The rule one\./);
  assert.equal(unlandedCount("7", deps), 0);
});

void test("a land while one repo has no change folder keeps that repo's landed entries", () => {
  const appRec = held("one", { repo: "alpha-app" });
  const { deps, site, file } = rig([appRec, held("two", { repo: "alpha-site" })]);
  const both = deps.repoFolders;
  assert.ok("text" in landClient("7", deps));
  const [first] = both();
  deps.repoFolders = () => [/** @type {NonNullable<typeof first>} */ (first), noFolder("gone")]; // prettier-ignore
  appRec.description = "The rule one, changed.";
  assert.ok("text" in landClient("7", deps));
  deps.repoFolders = both;
  const r = landClient("7", deps);
  assert.ok("text" in r, textOf(r));
  assert.equal(existsSync(file(site, "two")), true);
  assert.equal(unlandedCount("7", deps), 0);
});

void test("an entry written before repos were named is read in each repo and then names its repo", () => {
  const { deps, app, file, s } = rig([held("one", { repo: "alpha-app" })]);
  assert.ok("text" in landClient("7", deps));
  const sha = createHash("sha256")
    .update(readFileSync(file(app, "one")))
    .digest("hex");
  s.landed = [{ id: "business-rules/one", sha256: sha }];
  assert.equal(unlandedCount("7", deps), 0);
  const r = landClient("7", deps);
  assert.ok("text" in r, textOf(r));
  assert.deepEqual(s.landed, [{ id: "business-rules/one", sha256: sha, repo: "alpha-app" }]);
});

void test("a decision to keep carries its repo to land", () => {
  const keep = [{ sentence: "Pages are static", why: "Cheap to host.", audience: "client", repo: "alpha-site" }]; // prettier-ignore
  const { deps, site } = rig([], keep);
  assert.ok("text" in landClient("7", deps));
  assert.equal(existsSync(path.join(site, "docs", "library", "decisions", "7-pages-are-static.md")), true); // prettier-ignore
  assert.equal(unlandedCount("7", deps), 0);
});

void test("the inputs keep repo: a checked decision to keep and a held library `new`", () => {
  const keep = checkKeep([{ sentence: "Pages are static", why: "Cheap.", audience: "client", repo: " alpha-site " }]); // prettier-ignore
  assert.equal(keep.keep?.[0]?.repo, "alpha-site");
  /** @type {FlowState | undefined} */
  let kept;
  const flow = /** @type {FlowState} */ ({ issue: "7", at: "build", triage: 0, fix: 0 });
  const tasks = /** @type {import("../../../lib/types.js").Task[]} */ (/** @type {unknown} */ ([{ id: "t1", kind: "flow", status: "in_progress", title: "#7", flow }])); // prettier-ignore
  const r = holdAction(
    /** @type {any} */ ({ action: "new", audience: "client", issue: 7, kind: "business-rules", slug: "one", description: "The rule one.", why: "Said.", repo: "alpha-app" }), // prettier-ignore
    {
      readTasks: () => tasks,
      writeFlow: (_i, fn) => {
        kept = fn(flow).state;
        return { state: /** @type {FlowState} */ (kept), list: tasks };
      },
    },
    undefined,
  );
  assert.ok("text" in r, JSON.stringify(r));
  assert.equal(kept?.held?.[0]?.repo, "alpha-app");
});
