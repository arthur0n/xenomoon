// #319 through the tasks tool: route "bug" on an issue's first move, by the main agent, with the
// owner's typed words, starts the issue at Triage with its route and request saved; every failed
// check takes today's path (Screening) and says why. GAME_DIR is a temp dir; no GitHub is read
// (the folder has no repo).
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "../../lib/test-temp-dir.js";

const scratch = testTempDir("xeno-tasktool-route-");
process.env.GAME_DIR = scratch;
const store = await import("../features/tasks/tasks-store.js");
const { makeTaskTool } = await import("./task-tool.js");
const { textOf, args } = await import("./task-tool-test-support.js");
const { noteOwnerText } = await import("../core/owner-requests.js");
const { installFeatures } = await import("../start/install-features.js");
installFeatures();
const { handleClientMessage } = await import("../core/session-client-messages.js");
const { makeWaitFor } = await import("../core/connection.js");
const { routedOp } = await import("./task-tool.route.js");

beforeEach(() => {
  rmSync(path.join(scratch, ".xenomoon"), { recursive: true, force: true });
});

const AT = "2026-12-29T10:00:00.000Z";

/** The owner's chat: what he typed, kept as the server keeps it (a card answer is never typed
 * input, so it never reaches noteOwnerText). @param {string[]} typed */
function chat(typed) {
  /** @type {import("../core/owner-requests.js").RequestsHolder} */
  const ls = { id: null };
  for (const t of typed) noteOwnerText(ls, t, AT, scratch);
  return ls;
}

/** One call of the tool in a session whose kept requests are `ls`'s.
 * @param {{ ownerRequests?: import("../core/owner-requests.js").OwnerRequest[] }} ls @param {Record<string, unknown>} input */
async function call(ls, input) {
  const t = makeTaskTool(
    () => {},
    "k1",
    () => ls.ownerRequests ?? [],
  );
  return textOf(await t.handler(/** @type {any} */ (args({ op: "flow", _by: "main", ...input })), {})); // prettier-ignore
}
/** @param {number} n */
const flowOf = (n) => store.readTasks().find((x) => x.flow?.issue === String(n))?.flow;

test("route tool: the schema takes route bug and a request", () => {
  const shape = makeTaskTool(() => {}).inputSchema;
  assert.ok(shape.route.safeParse("bug").success);
  assert.ok(!shape.route.safeParse("feature").success);
  assert.ok(shape.request.safeParse("x").success);
});

test("route tool: two bugs in one request start at Triage with the route and the request; no placed mark", async () => {
  const ls = chat(["Two bugs: #84 login fails and #85 the list is empty"]);
  const out = await call(ls, { issue: 84, route: "bug", request: "Two bugs: #84 login fails" });
  assert.match(out, /^#84 is at Triage/);
  assert.doesNotMatch(out, /Route bug not taken/);
  const f = flowOf(84);
  assert.equal(f?.at, "triage");
  assert.equal(f?.route, "bug");
  assert.equal(f?.request, "Two bugs: #84 login fails");
  assert.equal(f?.placed, undefined);
  await call(ls, { issue: 85, route: "bug", request: "#85 the list is empty" });
  assert.equal(flowOf(85)?.at, "screening", "that part says no bug: today's path");
  await call(ls, { issue: 86, route: "bug", request: "Two bugs: #84 login fails and #85 the list is empty" }); // prettier-ignore
  assert.equal(flowOf(86)?.route, undefined, "a request that names other issues only");
});

test("route tool: two requests in one chat, only the one with the word gets the route", async () => {
  const ls = chat(["the checkout is down, outage", "add a CSV export to #90"]);
  await call(ls, { issue: 89, route: "bug", request: "the checkout is down, outage" });
  assert.equal(flowOf(89)?.route, "bug");
  const out = await call(ls, { issue: 90, route: "bug", request: "add a CSV export to #90" });
  assert.match(out, /Route bug not taken: the request does not say bug or outage\. #90 takes today's path\./); // prettier-ignore
  assert.equal(flowOf(90)?.at, "screening");
  assert.equal(flowOf(90)?.route, undefined);
});

/** What the page and the inbox of the session got. @type {{ sent: Record<string, unknown>[], pushed: unknown[] }} */
const seen = { sent: [], pushed: [] };

/** One browser message through the production handler, into the live session `ls`.
 * @param {import("../core/session-client-messages.js").PendingHolder} ls @param {object} msg */
function page(ls, msg) {
  handleClientMessage(Buffer.from(JSON.stringify(msg)), {
    log: () => {},
    send: (m) => seen.sent.push(/** @type {Record<string, unknown>} */ (m)),
    inbox: { push: (m) => seen.pushed.push(m) },
    holder: ls,
    session: /** @type {import("../core/session.js").SessionState} */ ({ policy: "default" }),
  });
}

test("route tool: only the chat box's typed words count; a card reply, a board answer and a page-built text do not", async () => {
  /** @type {import("../core/session-client-messages.js").PendingHolder} */
  const ls = { pending: new Map(), activitySeq: 0, id: null };
  // A real open card (the ask tool's wait) and a real open board question.
  /** @type {Record<string, unknown>[]} */
  const cards = [];
  const answered = makeWaitFor((m) => cards.push(/** @type {Record<string, unknown>} */ (m)), ls)("question", { questions: [] }); // prettier-ignore
  mkdirSync(path.join(scratch, ".xenomoon"), { recursive: true });
  const q = { id: "q9", title: "Which page?", owner: "user", status: "pending", kind: "question", created: AT }; // prettier-ignore
  writeFileSync(path.join(scratch, ".xenomoon", "tasks.json"), JSON.stringify([q]));
  seen.sent = [];
  seen.pushed = [];
  const typed = "the login is down, an outage on #84";
  page(ls, { type: "user_input", text: typed, images: [], cid: "c1" });
  const card = { id: cards[0]?.id, boot: cards[0]?.boot };
  page(ls, { type: "reply", ...card, payload: { other: "a bug in #85 checkout" } });
  assert.deepEqual(await answered, { other: "a bug in #85 checkout" }, "the card is answered");
  assert.deepEqual(seen.sent.find((m) => m.type === "reply_result"), { type: "reply_result", id: card.id, applied: true, boot: card.boot }); // prettier-ignore
  page(ls, { type: "task_update", op: "update", id: "q9", answer: "a bug in #86 search" });
  assert.equal(store.readTasks().find((t) => t.id === "q9")?.answer, "a bug in #86 search");
  assert.ok(!seen.sent.some((m) => m.type === "task_refused"), "the board answer is taken");
  // The page-built text: transcript-view.js saveOutcome makes it with `built: true`; a server test
  // may not import ui/app (layer borders), so the mark is written here and transcript-view.test.js
  // holds the producer.
  page(ls, { type: "user_input", text: "Harvest the bug transcript for #87", cid: "c2", built: true }); // prettier-ignore
  assert.equal(seen.pushed.length, 3, "the typed turn, the board answer's turn, the built turn reach the agent"); // prettier-ignore
  assert.deepEqual(
    ls.ownerRequests?.map((r) => r.text),
    [typed],
    "only the typed turn is kept",
  );
  await call(ls, { issue: 84, route: "bug", request: "an outage on #84" });
  assert.equal(flowOf(84)?.route, "bug");
  for (const [n, request] of /** @type {const} */ ([
    [85, "a bug in #85 checkout"],
    [86, "a bug in #86 search"],
    [87, "Harvest the bug transcript for #87"],
  ])) {
    // prettier-ignore
    const out = await call(ls, { issue: n, route: "bug", request });
    assert.match(out, /Route bug not taken: the request is not words the owner typed in this chat\./, request); // prettier-ignore
    assert.equal(flowOf(n)?.at, "screening");
  }
});

test("route tool: a link names its issue with the project's repo; another repo's issue of that number is not this one", () => {
  const config = path.join(scratch, ".issuekit.json");
  writeFileSync(config, JSON.stringify({ repo: "acme/x" }));
  try {
    // routedOp alone: the store's move would read the issue on GitHub once a repo is named.
    const ls = chat(["a bug, see https://github.com/acme/x/issues/84", "an outage, like acme/y#85"]); // prettier-ignore
    const requests = ls.ownerRequests ?? [];
    /** @param {number} issue @param {string} request */
    const routed = (issue, request) =>
      routedOp({ op: "flow", issue, _by: "main", route: "bug", request }, requests);
    const link = routed(84, "a bug, see https://github.com/acme/x/issues/84");
    assert.deepEqual([link.note, link.op._route], [undefined, "bug"]);
    const other = routed(85, "an outage, like acme/y#85");
    assert.equal(other.note, "Route bug not taken: the owner's request names acme/y#85, not #85. #85 takes today's path."); // prettier-ignore
  } finally {
    rmSync(config, { force: true });
  }
});

test("route tool: a helper agent cannot set it; a later step and a second move do not take it", async () => {
  const ls = chat(["outage on #84"]);
  const helper = await call(ls, { issue: 84, route: "bug", request: "outage on #84", _by: "background" }); // prettier-ignore
  assert.match(helper, /only the main session sets the bug route/);
  assert.equal(flowOf(84)?.route, undefined);
  const placed = await call(ls, {
    issue: 91,
    to: "design",
    route: "bug",
    request: "outage on #84",
  });
  assert.match(placed, /a bug starts at Triage, not at "design"/);
  const again = await call(ls, { issue: 84, to: "triage", route: "bug", request: "outage on #84" });
  assert.match(again, /Route bug not taken: #84 was already in the flow/);
  assert.equal(flowOf(84)?.route, undefined);
});
