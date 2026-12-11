// The built-in AskUserQuestion is refused in a project session (#112): it gives the owner no card.
// A refusal is observed as the deny decision and its message, with no prompt (waited stays empty).
// GAME_DIR is a temp dir with an empty board.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const project = mkdtempSync(path.join(tmpdir(), "xm-sessperm-ask-"));
process.env.GAME_DIR = project;
after(() => {
  rmSync(project, { recursive: true, force: true });
});

const { installFeatures } = await import("../start/install-features.js");
installFeatures();
const { ASK_BUILTIN_REFUSED, makeCallerQueue, makeCanUseTool } =
  await import("./session-permissions.js");

test("AskUserQuestion is denied with the mcp__ui__ask message, for the main session and a sub-agent, with no prompt", async () => {
  /** @type {string[]} */
  const waited = [];
  const canUse = makeCanUseTool({
    session: /** @type {any} */ ({ policy: "all", autonomousActive: true }),
    sessionAllowed: new Set(["AskUserQuestion"]),
    waitFor: /** @type {any} */ (async (/** @type {string} */ k) => (waited.push(k), {})),
    log: () => undefined,
    agentByTool: new Map([["tu2", "coder"]]),
    callers: makeCallerQueue(),
  });
  const input = { questions: [{ question: "Ship the docs today?" }] };
  for (const toolUseID of ["tu1", "tu2"]) {
    const r = await canUse("AskUserQuestion", input, {
      toolUseID,
      requestId: "r1",
      signal: new AbortController().signal,
    });
    assert.deepEqual(r, { behavior: "deny", message: ASK_BUILTIN_REFUSED }, toolUseID);
  }
  assert.match(ASK_BUILTIN_REFUSED, /Use mcp__ui__ask with the issue number/);
  assert.deepEqual(waited, []);
});
