import { test } from "node:test";
import assert from "node:assert/strict";
import { makeOpGate, restartPlan, runAuth, runSetup, runTest, saveError } from "./card-flow.js";
import { initialDraft } from "./agents-view.js";

/** @typedef {import("../../../../lib/types.js").AgentPublicDescriptor} AgentDescriptor */
/** @typedef {import("./agents-requests.js").RequestResult} RequestResult */

/** @param {Partial<AgentDescriptor>} [over] @returns {AgentDescriptor} */
const agent = (over = {}) => ({
  id: "hermes",
  label: "Hermes",
  blurb: "web researcher",
  roles: ["researcher"],
  defaultRoles: ["researcher"],
  runtimeKind: "cli",
  fields: [{ key: "url", label: "URL", type: "text" }],
  hasSetup: true,
  hasAuth: false,
  ...over,
  status: { enabled: false, roles: [], url: "http://a" },
});

/** Fake requests answering from a table, plus a log of every call and callback.
 * @param {Record<string, RequestResult>} answers @param {AgentDescriptor[] | null} [catalog] */
function rig(answers, catalog = null) {
  /** @type {unknown[][]} */
  const log = [];
  /** @param {string} verb @returns {(...a: unknown[]) => Promise<RequestResult>} */
  const req =
    (verb) =>
    (...a) => {
      log.push([verb, ...a]);
      return Promise.resolve(answers[verb] ?? { ok: false });
    };
  return {
    log,
    deps: {
      requests: { check: req("check"), auth: req("auth"), setup: req("setup") },
      /** @param {import("./card-flow.js").CardStatus} s */
      onStatus: (s) => log.push(["status", s.tone, s.text]),
      /** @param {string} t */
      onOutput: (t) => log.push(["output", t]),
      loadCatalog: () => {
        log.push(["load"]);
        return Promise.resolve(catalog);
      },
      /** @param {AgentDescriptor} d */
      onRefreshed: (d) => log.push(["refreshed", d.id, d.hasAuth]),
    },
  };
}

void test("Test sends the typed values and shows the verdict; a failed request shows the restart hint", async () => {
  const d = agent();
  const ok = rig({ check: { ok: true, data: { ok: true, version: "2" } } });
  await runTest(ok.deps, d, initialDraft(d));
  assert.deepEqual(ok.log, [
    ["status", "pending", "Testing…"],
    ["check", "hermes", { url: "http://a" }],
    ["status", "ok", "✓ Ready — v2"],
  ]);
  const bad = rig({});
  await runTest(bad.deps, d, initialDraft(d));
  assert.deepEqual(bad.log.at(-1), [
    "status",
    "bad",
    "✗ Test failed — is the UI server up to date? (restart it)",
  ]);
});

void test("Sign in shows its trimmed output and each of the three outcomes", async () => {
  const d = agent();
  /** @param {unknown} data */
  const last = async (data) => {
    const r = rig({ auth: { ok: true, data } });
    await runAuth(r.deps, d, true);
    return r.log;
  };
  const opened = await last({ opened: true, output: "  go to x \n" });
  assert.deepEqual(opened.slice(0, 2), [
    ["status", "pending", "Checking Hermes sign-in…"],
    ["auth", "hermes", true],
  ]);
  assert.deepEqual(opened.slice(2), [
    ["output", "go to x"],
    ["status", "ok", "→ Sign-in opened in your browser. Finish there, then Test."],
  ]);
  assert.deepEqual((await last({ authed: true })).at(-1), [
    "status",
    "ok",
    "✓ Already signed in. RESTART the session to activate.",
  ]);
  assert.deepEqual((await last({ error: "no cli" })).at(-1), [
    "status",
    "bad",
    "✗ Sign-in check failed — no cli",
  ]);
  assert.deepEqual((await last({})).at(-1), [
    "status",
    "bad",
    "✗ Sign-in check failed — see the output below",
  ]);
});

void test("a rejected sign-in or setup request shows its failure text and nothing else", async () => {
  const a = rig({});
  await runAuth(a.deps, agent(), false);
  assert.deepEqual(a.log.at(-1), [
    "status",
    "bad",
    "✗ Sign-in request failed — is the UI server up to date?",
  ]);
  const s = rig({});
  await runSetup(s.deps, agent({ hasAuth: true }));
  assert.deepEqual(s.log.slice(1), [
    ["setup", "hermes"],
    ["status", "bad", "✗ Setup request failed — is the UI server up to date?"],
  ]);
});

void test("a failed setup shows output and error, reloads nothing and signs in nothing", async () => {
  const r = rig({ setup: { ok: true, data: { ok: false, error: "boom", output: "log" } } });
  await runSetup(r.deps, agent({ hasAuth: true }));
  assert.deepEqual(r.log, [
    ["status", "pending", "Setting up Hermes…"],
    ["setup", "hermes"],
    ["output", "log"],
    ["status", "bad", "✗ Setup failed — boom"],
  ]);
});

void test("setup: output, status, reload, refresh, then the non-forced sign-in of the fresh agent", async () => {
  const fresh = agent({ hasAuth: true });
  const r = rig(
    {
      setup: { ok: true, data: { ok: true, manual: "Open the portal.", output: "done" } },
      auth: { ok: true, data: { authed: true } },
    },
    [agent({ id: "codex" }), fresh],
  );
  await runSetup(r.deps, agent());
  assert.deepEqual(r.log, [
    ["status", "pending", "Setting up Hermes…"],
    ["setup", "hermes"],
    ["output", "done"],
    ["status", "ok", "✓ Set up. Open the portal. RESTART the session to activate."],
    ["load"],
    ["refreshed", "hermes", true],
    ["status", "pending", "Checking Hermes sign-in…"],
    ["auth", "hermes", false],
    ["output", ""],
    ["status", "ok", "✓ Already signed in. RESTART the session to activate."],
  ]);
});

void test("setup with no auth flow stops after the refresh; a failed reload keeps the card", async () => {
  const r = rig({ setup: { ok: true, data: { ok: true } } }, [agent()]);
  await runSetup(r.deps, agent());
  assert.deepEqual(r.log.slice(-2), [["load"], ["refreshed", "hermes", false]]);
  const none = rig({ setup: { ok: true, data: { ok: true } } }, null);
  await runSetup(none.deps, agent());
  assert.deepEqual(none.log.at(-1), ["load"]);
});

void test("Save: an error answer or a failed request keeps the window open with its text", () => {
  assert.equal(saveError({ ok: true, data: {} }), null);
  assert.equal(saveError({ ok: true, data: { error: "bad key" } }), "bad key");
  const failed = "Save failed. Stop and start this project in the hub, then try again.";
  assert.equal(saveError({ ok: false }), failed);
  assert.equal(saveError({ ok: true, data: null }), failed);
});

/** Requests that stay pending until the test resolves them, in any order.
 * @returns {{ log: unknown[][], deps: import("./card-flow.js").FlowDeps, answer: (i: number, r: RequestResult) => Promise<void> }} */
function heldRig() {
  /** @type {unknown[][]} */
  const log = [];
  /** @type {((r: RequestResult) => void)[]} */
  const held = [];
  const req = () =>
    new Promise((resolve) => {
      held.push(resolve);
    });
  return {
    log,
    deps: {
      requests: { check: req, auth: req, setup: req },
      onStatus: (s) => log.push(["status", s.text]),
      onOutput: (t) => log.push(["output", t]),
      loadCatalog: () => {
        log.push(["load"]);
        return Promise.resolve([agent({ hasAuth: true })]);
      },
      onRefreshed: (d) => log.push(["refreshed", d.id]),
    },
    answer: async (i, r) => {
      held[i]?.(r);
      for (let n = 0; n < 10; n++) await Promise.resolve(); // let the flow run its awaits
    },
  };
}

void test("op gate: two Tests answering in reverse order — the newer status stays", async () => {
  const h = heldRig();
  const gate = makeOpGate();
  const d = agent();
  void runTest(gate.begin(h.deps), d, initialDraft(d)); // the automatic Test, saved URL
  void runTest(gate.begin(h.deps), d, initialDraft(d)); // the user's Test, new URL
  await h.answer(1, { ok: true, data: { ok: false, error: "refused" } });
  const afterNewer = h.log.length;
  await h.answer(0, { ok: true, data: { ok: true } });
  assert.equal(h.log.length, afterNewer, "the older answer writes nothing");
  assert.doesNotMatch(String(h.log.at(-1)?.[1]), /✓/);
});

void test("op gate: a Set up superseded by a Test writes nothing more; its reload still runs", async () => {
  const h = heldRig();
  const gate = makeOpGate();
  const d = agent();
  void runSetup(gate.begin(h.deps), d);
  void runTest(gate.begin(h.deps), d, initialDraft(d));
  const before = h.log.length;
  await h.answer(0, { ok: true, data: { ok: true, output: "done " } });
  assert.deepEqual(h.log.slice(before), [["load"]], "no output, status, refresh from the setup");
});

void test("op gate: the current operation's calls pass through; the superseded one's never land", async () => {
  const h = heldRig();
  const gate = makeOpGate();
  const d = agent();
  void runTest(gate.begin(h.deps), d, initialDraft(d)); // operation 1, left pending
  void runSetup(gate.begin(h.deps), agent({ hasAuth: true })); // operation 2
  await h.answer(1, { ok: true, data: { ok: true, output: "setup log" } });
  await h.answer(2, { ok: true, data: { opened: true, output: " sign " } }); // its chained sign-in
  await h.answer(0, { ok: true, data: { ok: true, version: "9" } }); // operation 1 answers last
  assert.deepEqual(h.log, [
    ["output", ""],
    ["status", "Testing…"],
    ["output", ""],
    ["status", "Setting up Hermes…"],
    ["output", "setup log"],
    ["status", "✓ Set up. RESTART the session to activate."],
    ["load"],
    ["refreshed", "hermes"],
    ["status", "Checking Hermes sign-in…"],
    ["output", "sign"],
    ["status", "→ Sign-in opened in your browser. Finish there, then Test."],
  ]);
});

void test("op gate: a new operation clears the previous one's output before it starts", async () => {
  /** @type {Record<string, RequestResult>} */
  const answers = { setup: { ok: true, data: { ok: true, output: "old setup log" } } };
  const r = rig(answers, null);
  const gate = makeOpGate();
  await runSetup(gate.begin(r.deps), agent());
  delete answers["setup"]; // the second Set up fails at the request
  const before = r.log.length;
  await runSetup(gate.begin(r.deps), agent());
  assert.deepEqual(r.log.slice(before), [
    ["output", ""],
    ["status", "pending", "Setting up Hermes…"],
    ["setup", "hermes"],
    ["status", "bad", "✗ Setup request failed — is the UI server up to date?"],
  ]);
});

void test("Apply & restart: an error answer or a failed save request shows its text, no restart", () => {
  assert.deepEqual(restartPlan({ ok: true, data: { error: "bad key" } }), {
    kind: "error",
    text: "bad key",
  });
  assert.deepEqual(restartPlan({ ok: false }), {
    kind: "error",
    text: "Save failed. Stop and start this project in the hub, then try again.",
  });
});

void test("Apply & restart: a saved answer restarts", () => {
  assert.deepEqual(restartPlan({ ok: true, data: {} }), { kind: "restart" });
});
