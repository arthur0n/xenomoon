// The installer's setup interview (#151): the project decisions one at a time in SETUP_ORDER,
// an earlier answer skipping what it decides, the block written once; a recorded block is kept.
// The prompt functions are injected, so no terminal is needed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { installSetup, setupInterview } from "./branch-model.js";
import { readWaysOfWorking, writeWaysOfWorking } from "../../lib/ways-of-working.js";
import { recordWaysOfWorking } from "./prepare-project.js";

/** @typedef {import("./branch-model.js").SetupPrompt} SetupPrompt */

/** A scripted owner: picks by kind (an id, or a function of the prompt), types `typed` lines.
 * @param {Record<string, string | ((p: SetupPrompt) => string | null)>} script
 * @param {string[]} [typed] @param {SetupPrompt[]} [seen] */
function owner(script, typed = [], seen = []) {
  return {
    /** @param {SetupPrompt} p */
    pick: async (p) => {
      seen.push(p);
      const a = script[p.kind];
      if (a === undefined) throw new Error(`asked ${p.kind}, not scripted`);
      return typeof a === "function" ? a(p) : a;
    },
    /** @param {string} _q */
    text: async (_q) => typed.shift() ?? "",
  };
}

const base = { branch: "master", branches: ["master"], deployWorkflows: [] };

test("main only + no feature branches: worktree is skipped, the rest asked in order", async () => {
  const r = await setupInterview({
    ...base,
    ...owner({ develop: "main-only", branches: "no", "default-stop": "push", "go-live": "none" }),
  });
  assert.ok(!("error" in r));
  assert.deepEqual(r.asked, ["develop", "branches", "default-stop", "go-live"]);
  assert.deepEqual(r.ways, {
    way: "push-to-main",
    main: "master",
    goLive: "none",
    defaultStop: "push",
  });
});

test("feature branches yes: worktree IS asked, and 'no' is written as worktree:false", async () => {
  const seen = /** @type {SetupPrompt[]} */ ([]);
  const script = { develop: "main-only", branches: "yes", worktree: "no", "default-stop": "pr" };
  const r = await setupInterview({ ...base, ...owner({ ...script, "go-live": "ci" }, [], seen) });
  assert.ok(!("error" in r));
  assert.deepEqual(r.asked, ["develop", "branches", "worktree", "default-stop", "go-live"]);
  assert.deepEqual(r.ways, {
    way: "pr-into-main",
    main: "master",
    goLive: "ci",
    worktree: false,
    defaultStop: "pr",
  });
  // default-stop offers only the stops of the answered route (no develop stops on pr-into-main).
  const stops = seen.find((p) => p.kind === "default-stop")?.items.map((i) => i.id) ?? [];
  assert.ok(!stops.includes("pr-main") && stops.includes("pr"), stops.join(","));
});

test("a develop branch decides feature branches: branches is not asked, the default name kept", async () => {
  const r = await setupInterview({
    ...base,
    branches: ["master", "development"],
    ...owner({ develop: "develop", worktree: "yes", "default-stop": "merged", "go-live": "none" }, [
      "",
    ]),
  });
  assert.ok(!("error" in r));
  assert.deepEqual(r.asked, ["develop", "worktree", "default-stop", "go-live"]);
  assert.deepEqual(r.ways, {
    way: "pr-into-develop",
    main: "master",
    develop: "development",
    goLive: "none",
    defaultStop: "merged",
  });
});

test("a typed develop name is recorded only when its confirmation option is picked", async () => {
  const rest = { worktree: "yes", "default-stop": "pr", "go-live": "none" };
  /** @param {string} confirmAs */
  const run = (confirmAs) => {
    let n = 0;
    const develop = (/** @type {SetupPrompt} */ p) =>
      n++ === 0 ? "develop" : (p.items.find((i) => i.id === confirmAs)?.id ?? null);
    return setupInterview({ ...base, ...owner({ develop, ...rest }, ["staging"]) });
  };
  const confirmed = await run("develop:staging");
  assert.ok(!("error" in confirmed));
  assert.equal(confirmed.ways.develop, "staging");
  const declined = await run("develop");
  assert.ok(!("error" in declined));
  assert.equal(declined.ways.develop, "develop");
});

test("the deploy scan leads feature branches 'yes' and go live 'ci'; without it 'no' and 'none'", async () => {
  /** @param {string[]} deployWorkflows */
  const firsts = async (deployWorkflows) => {
    /** @type {Record<string, string>} */
    const first = {};
    const lead = (/** @type {SetupPrompt} */ p) => (first[p.kind] = p.items[0]?.id ?? "");
    await setupInterview({
      ...base,
      deployWorkflows,
      ...owner({
        develop: "main-only",
        branches: lead,
        worktree: lead,
        "default-stop": lead,
        "go-live": lead,
      }),
    });
    return first;
  };
  const on = await firsts(["deploy.yml"]);
  assert.equal(on.branches, "yes");
  assert.equal(on["go-live"], "ci");
  const off = await firsts([]);
  assert.equal(off.branches, "no");
  assert.equal(off["go-live"], "none");
});

test("no option picked records nothing: the interview returns an error", async () => {
  const r = await setupInterview({
    ...base,
    ...owner({ develop: "main-only", branches: () => null }),
  });
  assert.ok("error" in r);
});

test("re-install: a recorded block is asked nothing and kept, defaultStop included", async () => {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "xm-setup-")));
  try {
    const block = { way: "pr-into-main", main: "main", goLive: "ci", defaultStop: "pr" };
    assert.equal(writeWaysOfWorking(dir, block), true);
    const r = await installSetup(readWaysOfWorking(dir), { ...base, ...owner({}) });
    assert.ok(!("error" in r));
    assert.deepEqual(r.asked, []);
    recordWaysOfWorking(dir, r.ways);
    assert.deepEqual(readWaysOfWorking(dir), block);
    // The same installSetup with nothing recorded asks (the pair of the kept case).
    await assert.rejects(installSetup(null, { ...base, ...owner({}) }), /asked develop/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
