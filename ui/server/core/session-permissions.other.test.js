// #288: Other on a permission card is never a yes. The owner's words (`values.words`) come back as a
// deny carrying them, whatever else the reply says, and nothing is remembered for the session: on the
// generic card (Allow once / Always / Deny) and on a consequential card (one call only). The approver
// is called directly with a fake waitFor. GAME_DIR is a temp dir.
import { test } from "node:test";
import assert from "node:assert/strict";
import { testTempDir } from "../../lib/test-temp-dir.js";

process.env.GAME_DIR = testTempDir("xm-sessother-");
const { makeCallerQueue, makeCanUseTool } = await import("./session-permissions.js");

/** An approver whose every card is answered with `reply`. @param {Record<string, unknown>} reply */
function setup(reply) {
  /** @type {string[]} */
  const waited = [];
  const sessionAllowed = /** @type {Set<string>} */ (new Set());
  const canUse = makeCanUseTool({
    session: /** @type {any} */ ({ policy: "ask", autonomousActive: false }),
    sessionAllowed,
    waitFor: /** @type {any} */ (
      async (/** @type {string} */ kind) => {
        waited.push(kind);
        return reply;
      }
    ),
    log: () => undefined,
    agentByTool: new Map(),
    callers: makeCallerQueue(),
    pausedNow: () => null,
  });
  /** @param {string} tool @param {Record<string, unknown>} input */
  const call = (tool, input) =>
    canUse(tool, input, { toolUseID: "tu1", requestId: "r1", signal: new AbortController().signal }); // prettier-ignore
  return { call, waited, sessionAllowed };
}

const OTHER = { allow: true, always: true, values: { words: " wait for the review " } };

test("the generic card: Other denies with his words and remembers nothing, even sent with allow and always", async () => {
  const { call, waited, sessionAllowed } = setup(OTHER);
  const r = /** @type {{ behavior: string, message: string }} */ (await call("mcp__x__thing", { a: 1 })); // prettier-ignore
  assert.deepEqual(waited, ["permission"]);
  assert.equal(r.behavior, "deny");
  assert.match(r.message, /^Denied from the web UI\n\nThe owner answered Other: nothing is approved\..*wait for the review$/s); // prettier-ignore
  assert.equal(sessionAllowed.size, 0);
});

test("a consequential card (a package install): Other denies with the card's reason and his words", async () => {
  const { call, waited } = setup(OTHER);
  const r = /** @type {{ behavior: string, message: string }} */ (await call("Bash", { command: "npm install left-pad" })); // prettier-ignore
  assert.deepEqual(waited, ["permission"]);
  assert.equal(r.behavior, "deny");
  assert.match(r.message, /The owner answered Other: nothing is approved\..*wait for the review$/s);
});

test("without words the cards answer as before", async () => {
  const yes = setup({ allow: true, always: true });
  const r = /** @type {{ behavior: string }} */ (await yes.call("mcp__x__thing", { a: 1 }));
  assert.equal(r.behavior, "allow");
  assert.equal(yes.sessionAllowed.size, 1);
});
