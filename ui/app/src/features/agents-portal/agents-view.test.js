import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CUSTOM,
  catalogUsable,
  paidStrip,
  verdictText,
  initialDraft,
  fieldView,
  showRoles,
  installView,
  cardHead,
  checkBody,
  cardSettings,
  agentSettings,
  refreshCardFields,
} from "./agents-view.js";

/** @typedef {import("../../../../lib/types.js").AgentPublicDescriptor} AgentDescriptor */

/** @param {Partial<AgentDescriptor>} over @param {Partial<AgentDescriptor["status"]>} [status] @returns {AgentDescriptor} */
const agent = (over = {}, status = {}) => ({
  id: "hermes",
  label: "Hermes",
  blurb: "web researcher",
  roles: ["researcher"],
  defaultRoles: ["researcher"],
  runtimeKind: "cli",
  fields: [],
  hasSetup: false,
  hasAuth: false,
  ...over,
  status: { enabled: false, roles: [], ...status },
});

/** Element i, asserted present. @template T @param {T[]} list @param {number} i @returns {T} */
const nth = (list, i) => {
  const v = list[i];
  assert.ok(v);
  return v;
};

const fields = /** @type {AgentDescriptor["fields"]} */ ([
  { key: "apiKey", label: "Key", type: "password", secret: true, placeholder: "sk-…" },
  { key: "baseUrl", label: "URL", type: "text", placeholder: "http://…", note: "local" },
  { key: "model", label: "Model", type: "select" },
]);

void test("strip: off, active and roles rows", () => {
  const { rows } = paidStrip([
    agent({ id: "a" }),
    agent({ id: "b" }, { enabled: true }),
    agent({ id: "c" }, { enabled: true, roles: ["researcher", "reviewer"] }),
  ]);
  assert.deepEqual(nth(rows, 0), {
    id: "a",
    className: "paid-agent-row",
    title: undefined,
    dotClass: "dot idle",
    label: "Hermes",
    state: "off",
  });
  assert.equal(nth(rows, 1).className, "paid-agent-row on");
  assert.equal(nth(rows, 1).dotClass, "dot");
  assert.equal(nth(rows, 1).state, "active");
  assert.equal(nth(rows, 2).state, "researcher · reviewer");
});

void test("strip: warn by caveat; error warns only when enabled", () => {
  const health = { ok: true, caveat: "no web backend", error: "down", checkedAt: 1 };
  const { rows, badge } = paidStrip([
    agent({ id: "a", health }, { enabled: true }),
    agent({ id: "b", health: { ok: false, error: "down", checkedAt: 1 } }, { enabled: true }),
    agent({ id: "c", health: { ok: false, error: "down", checkedAt: 1 } }),
  ]);
  assert.equal(nth(rows, 0).className, "paid-agent-row on warn");
  assert.equal(nth(rows, 0).title, "no web backend");
  assert.equal(nth(rows, 0).dotClass, "dot warn");
  assert.equal(nth(rows, 0).state, "⚠ needs attention");
  assert.equal(nth(rows, 1).title, "down");
  assert.equal(nth(rows, 2).className, "paid-agent-row");
  assert.equal(nth(rows, 2).title, undefined);
  assert.equal(badge, "2/3 ⚠");
});

void test("strip: badge without ⚠ and unusable catalogs", () => {
  assert.equal(paidStrip([agent({}, { enabled: true }), agent()]).badge, "1/2");
  for (const bad of [[], null, undefined, { a: 1 }, "x"]) assert.equal(catalogUsable(bad), false);
  assert.equal(catalogUsable([agent()]), true);
});

void test("verdict: ok, ok with version/auth/models capped at 4", () => {
  assert.deepEqual(verdictText({ ok: true }), { tone: "ok", text: "✓ Ready" });
  assert.deepEqual(
    verdictText({
      ok: true,
      version: "1.2",
      authMode: "chatgpt",
      models: ["a", "b", "c", "d", "e"],
    }),
    { tone: "ok", text: "✓ Ready — v1.2 (chatgpt) — models: a, b, c, d" },
  );
});

void test("verdict: caveat, error and default error", () => {
  assert.deepEqual(verdictText({ ok: true, caveat: "no search" }), {
    tone: "bad",
    text: "⚠ no search",
  });
  assert.deepEqual(verdictText({ ok: false, error: "no cli" }), { tone: "bad", text: "✗ no cli" });
  assert.deepEqual(verdictText({}), { tone: "bad", text: "✗ Not ready." });
});

void test("draft: secret starts blank, text keeps saved, known model selected, roles", () => {
  const d = agent(
    { fields, roles: ["researcher", "reviewer"] },
    {
      enabled: true,
      roles: ["reviewer"],
      apiKey: "sk-x",
      baseUrl: "http://h",
      model: "m1",
      models: ["m1"],
    },
  );
  assert.deepEqual(initialDraft(d), {
    enabled: true,
    fields: { apiKey: "", baseUrl: "http://h" },
    model: { choice: "m1", custom: "" },
    roles: { researcher: false, reviewer: true },
  });
});

void test("draft: unknown saved model goes to the custom choice", () => {
  const d = agent({ fields }, { model: "own/model", models: ["m1"] });
  assert.deepEqual(initialDraft(d).model, { choice: CUSTOM, custom: "own/model" });
  assert.equal(fieldView(d, nth(fields, 2), initialDraft(d)).showCustom, true);
});

void test("field view: placeholders, kinds, note and model options", () => {
  const saved = agent({ fields }, { hasKey: true, models: ["m1"], model: "m1" });
  const fresh = agent({ fields });
  const draft = initialDraft(saved);
  assert.equal(
    fieldView(saved, nth(fields, 0), draft).placeholder,
    "key saved — leave blank to keep it",
  );
  assert.equal(fieldView(saved, nth(fields, 0), draft).kind, "password");
  assert.equal(fieldView(fresh, nth(fields, 0), draft).placeholder, "sk-…");
  const url = fieldView(saved, nth(fields, 1), draft);
  assert.deepEqual([url.kind, url.placeholder, url.note], ["text", "http://…", "local"]);
  const sel = fieldView(saved, nth(fields, 2), draft);
  assert.deepEqual(sel.options, [
    { value: "m1", text: "m1" },
    { value: CUSTOM, text: "custom…" },
  ]);
  assert.equal(sel.showCustom, false);
});

void test("head, install block and roles row visibility", () => {
  assert.deepEqual(cardHead(agent({ docHref: "https://d" })), {
    label: "Hermes",
    blurb: " — web researcher ",
    docHref: "https://d",
  });
  assert.equal(installView(agent()), null);
  const install = { summary: "Install", intro: "i", code: "c", after: "Done." };
  assert.deepEqual(installView(agent({ install, runbook: "docs/x.md" })), {
    summary: "Install ▾",
    intro: "i",
    code: "c",
    after: "Done. Full runbook: docs/x.md.",
  });
  assert.equal(installView(agent({ install }))?.after, "Done.");
  assert.equal(showRoles(agent()), false);
  assert.equal(showRoles(agent({ roles: ["a", "b"] })), true);
});

void test("check body: text and password trimmed, the select skipped", () => {
  const d = agent({ fields }, { models: ["m1"], model: "m1" });
  const draft = { ...initialDraft(d), fields: { apiKey: " sk ", baseUrl: " http://h " } };
  assert.deepEqual(checkBody(d, draft), { apiKey: "sk", baseUrl: "http://h" });
});

void test("payload: blank secret omitted, custom model sent trimmed, defaultRoles", () => {
  const d = agent({ fields, defaultRoles: ["researcher"] }, { models: ["m1"] });
  const draft = {
    ...initialDraft(d),
    fields: { apiKey: "  ", baseUrl: " u " },
    model: { choice: CUSTOM, custom: " own/m " },
  };
  assert.deepEqual(agentSettings([d], { hermes: draft }), {
    hermes: { enabled: false, baseUrl: "u", model: "own/m", roles: ["researcher"] },
  });
  const typed = { ...draft, fields: { apiKey: " sk ", baseUrl: "" } };
  assert.equal(cardSettings(d, typed).apiKey, "sk");
});

void test("payload: roles row sends the ticked roles, known model sent as chosen", () => {
  const d = agent(
    { fields, roles: ["researcher", "reviewer"], defaultRoles: ["researcher"] },
    { models: ["m1"], model: "m1" },
  );
  const draft = { ...initialDraft(d), roles: { researcher: false, reviewer: true } };
  const block = cardSettings(d, draft);
  assert.deepEqual(block.roles, ["reviewer"]);
  assert.equal(block.model, "m1");
});

void test("refresh after set-up: non-secret text overwritten when fresh is non-empty", () => {
  const d = agent({ fields }, { models: ["m1"], model: "m1" });
  const draft = {
    ...initialDraft(d),
    fields: { apiKey: "typed-key", baseUrl: "typed-url" },
    model: { choice: CUSTOM, custom: "typed-model" },
  };
  const fresh = agent({ fields }, { apiKey: "new-key", baseUrl: "http://new", model: "m2" });
  const next = refreshCardFields(fresh, draft);
  assert.deepEqual(next.fields, { apiKey: "typed-key", baseUrl: "http://new" });
  assert.deepEqual(next.model, draft.model);
  const empty = agent({ fields }, { baseUrl: "" });
  assert.equal(refreshCardFields(empty, draft).fields.baseUrl, "typed-url");
});
