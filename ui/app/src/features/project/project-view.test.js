// Pure tests for the side panel's last section rules (project-view.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { agentLabel, agentInitial } from "../../../../client/features/agents/agents.js";
import {
  NEW_PROMPTS,
  TAB_KEY,
  agentRow,
  bannerLines,
  decideMessage,
  designRow,
  livePromotions,
  paneFor,
  pendingText,
  promoRow,
  rowKeys,
  runMessage,
  saveTab,
  showEmpty,
  startTab,
  tabCounts,
} from "./project-view.js";

/** @typedef {import("../../../../lib/types.js").Promotion} Promotion */
/** @typedef {import("../../../../lib/types.js").ProjectState} ProjectState */

/** @param {string} id @param {Promotion["status"]} status @param {Partial<Promotion>} [more] @returns {Promotion} */
const promo = (id, status, more = {}) => ({
  id,
  kind: "skills",
  name: `n-${id}`,
  status,
  at: "t",
  ...more,
});

/** @param {Partial<ProjectState>} more @returns {ProjectState} */
const project = (more) =>
  /** @type {ProjectState} */ ({
    name: "p",
    dir: "/Users/me/code/p",
    found: true,
    designDocs: [],
    agents: [],
    skills: [],
    ...more,
  });

void test("startTab: a stored valid tab is used, under the xenomoon-side-tab key", () => {
  /** @type {string[]} */
  const asked = [];
  const storage = {
    /** @param {string} k */ getItem: (k) => (asked.push(k), "tokens"),
  };
  assert.equal(startTab(storage), "tokens");
  assert.deepEqual(asked, ["xenomoon-side-tab"]);
  assert.equal(startTab({ getItem: () => null }), "promote");
  assert.equal(startTab(null), "promote");
});

void test("startTab: a stored unknown tab gives promote", () => {
  assert.equal(startTab({ getItem: () => "tasks" }), "promote");
});

void test("startTab: a throwing storage gives promote", () => {
  const storage = {
    getItem: () => {
      throw new Error("denied");
    },
  };
  assert.equal(startTab(storage), "promote");
});

void test("saveTab: writes the key and swallows a throwing storage", () => {
  /** @type {[string, string][]} */
  const writes = [];
  saveTab({ setItem: (k, v) => void writes.push([k, v]) }, "agents");
  assert.deepEqual(writes, [[TAB_KEY, "agents"]]);
  const bad = {
    setItem: () => {
      throw new Error("quota");
    },
  };
  assert.doesNotThrow(() => {
    saveTab(bad, "skills");
  });
});

void test("paneFor: promote → promotions, the four project tabs → project", () => {
  assert.equal(paneFor("promote"), "promotions");
  for (const t of ["assets", "agents", "skills", "tokens"]) assert.equal(paneFor(t), "project");
});

void test("tabCounts: counts as text, '' for 0 and for an unknown project", () => {
  const s = project({
    designDocs: [{ path: "a.md", title: "A" }],
    agents: [],
    skills: ["x", "y"],
  });
  assert.deepEqual(tabCounts(s), { design: "1", agents: "", skills: "2" });
  assert.deepEqual(tabCounts(null), { design: "", agents: "", skills: "" });
});

void test("promotions: live keeps requested + approved in order; pending text; empty line", () => {
  const items = [
    promo("1", "approved"),
    promo("2", "rejected"),
    promo("3", "requested"),
    promo("4", "promoted"),
    promo("5", "requested"),
  ];
  const live = livePromotions(items);
  assert.deepEqual(
    live.map((p) => p.id),
    ["1", "3", "5"],
  );
  assert.equal(pendingText(live), "2");
  assert.equal(pendingText([promo("1", "approved")]), "");
  assert.equal(showEmpty(live), false);
  assert.equal(showEmpty(livePromotions([promo("2", "rejected")])), true);
});

void test("promoRow: each of the four statuses and an unknown one", () => {
  const r = promoRow(promo("1", "requested", { reason: "why" }));
  assert.deepEqual(r, {
    className: "promo-row status-requested",
    kind: "skill",
    name: "n-1",
    reason: "why",
    statusText: "wants promoting",
    action: "decide",
  });
  const a = promoRow(promo("2", "approved"));
  assert.equal(a.statusText, "approved · ready to promote");
  assert.equal(a.action, "run");
  assert.equal(promoRow(promo("3", "rejected")).statusText, "rejected");
  assert.equal(promoRow(promo("3", "rejected")).action, null);
  assert.equal(promoRow(promo("4", "promoted")).statusText, "promoted ✓");
  assert.equal(promoRow(promo("4", "promoted")).action, null);
  const odd = promoRow(promo("5", /** @type {any} */ ("weird")));
  assert.equal(odd.statusText, "weird");
  assert.equal(odd.className, "promo-row status-weird");
  assert.equal(odd.action, null);
});

void test("promoRow: kind drops only a trailing s", () => {
  assert.equal(promoRow(promo("1", "requested", { kind: "agents" })).kind, "agent");
  assert.equal(promoRow(promo("1", "requested", { kind: "tools" })).kind, "tool");
  assert.equal(
    promoRow(promo("1", "requested", /** @type {any} */ ({ kind: "sass" }))).kind,
    "sas",
  );
});

void test("the three messages", () => {
  assert.deepEqual(decideMessage("p3", "approved"), {
    type: "promotion_decide",
    id: "p3",
    decision: "approved",
  });
  assert.deepEqual(decideMessage("p3", "rejected"), {
    type: "promotion_decide",
    id: "p3",
    decision: "rejected",
  });
  assert.deepEqual(runMessage("p3"), { type: "promotion_run", id: "p3" });
});

void test("NEW_PROMPTS keep the exact starter texts", () => {
  assert.equal(
    NEW_PROMPTS.agents,
    "create a new agent for this project: interview me about its purpose, when it should run, and which tools it needs — then write .claude/agents/<name>.md",
  );
  assert.equal(
    NEW_PROMPTS.skills,
    "create a new skill for this project: interview me about the procedure it encodes and its verification gate — then write .claude/skills/<name>/SKILL.md",
  );
});

void test("designRow and agentRow", () => {
  assert.deepEqual(designRow({ path: "design/x.md", title: "X" }), {
    path: "design/x.md",
    desc: "— X",
    ref: "@design/x.md",
  });
  assert.deepEqual(agentRow({ name: "qa", model: "opus" }), {
    name: "qa",
    label: agentLabel("qa"),
    sigil: agentInitial("qa"),
    desc: "qa · opus",
  });
  assert.equal(agentRow({ name: "qa", model: null }).desc, "qa");
});

void test("bannerLines: null when found, the exact lines when not found", () => {
  assert.equal(bannerLines(project({ found: true })), null);
  assert.deepEqual(bannerLines(project({ found: false })), {
    title: "No project here yet.",
    path: "Looking in: ~/code/p",
    hint: "Point the framework at your project (it only reads it — it stays in its own repo):",
    code: [
      "npm run install-project -- /path/to/your/project",
      "# in the framework install; then start it from the hub (npm run hub), or one-off: npm start /path/to/your/project",
    ],
  });
});

void test("rowKeys: unique names stay as they are; a repeat is numbered in list order", () => {
  assert.deepEqual(rowKeys(["a", "codex", "b"]), ["a", "codex", "b"]);
  assert.deepEqual(rowKeys(["codex", "a", "codex", "codex"]), ["codex", "a", "codex#2", "codex#3"]);
  assert.deepEqual(rowKeys([]), []);
});

void test("rowKeys: removing the first of two leaves the survivor with the plain key", () => {
  assert.deepEqual(rowKeys(["codex", "hermes", "codex"]), ["codex", "hermes", "codex#2"]);
  assert.deepEqual(rowKeys(["hermes", "codex"]), ["hermes", "codex"]);
});

void test("rowKeys: a name that looks like a made key does not collide with a repeat", () => {
  assert.deepEqual(rowKeys(["codex", "codex#2", "codex"]), ["codex", "codex#2", "codex#3"]);
});

void test("rowKeys: adversarial lists give unique keys, one per row, the same on a rerun", () => {
  const lists = [
    ["codex", "codex#2", "codex"],
    ["codex#2", "codex", "codex", "codex#3", "codex"],
    ["", "", "#2", "", "#3"],
    ["a#2", "a", "a#2", "a", "a#2#2", "a"],
    ["x", "x", "x", "x#2", "x#3", "x#2"],
  ];
  for (const names of lists) {
    const keys = rowKeys(names);
    assert.equal(keys.length, names.length, names.join("|"));
    assert.equal(new Set(keys).size, keys.length, keys.join("|"));
    assert.deepEqual(rowKeys(names), keys);
  }
});
