// #162: the rejection of a Publish review finding over a fake review, tree, git, gh and store
// write. Only the senior-analyst; bound to the kept review's head; evidence a path:line of that
// commit; posted first, saved only after the post.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

process.env.XENOMOON_DOMAIN ??= "webapp";
process.env.GAME_DIR = mkdtempSync(path.join(tmpdir(), "xeno-reject-"));
const { rejectFinding } = await import("./reject-finding-tool.js");
const { makeCanUseTool, makeCallerQueue, REJECT_FINDING_TOOL } = await import("../core/session-permissions.js"); // prettier-ignore
const { trackMessage } = await import("../core/session-stream-tracker.js");

const HEAD = "a".repeat(40);
const NEWER = "b".repeat(40);
const FILE = "line\n".repeat(10);
/** @type {import("../../lib/types.js").ReviewRecord} */
const review = {
  head: HEAD,
  counts: { p0: 1, p1: 1, p2: 0, p3: 0 },
  text: "",
  findings: [
    { id: "F1", severity: "P0", title: "Data loss", text: "## [P0] Data loss" },
    { id: "F2", severity: "P1", title: "A hole", text: "## [P1] A hole" },
  ],
};
const input = { issue: 162, head: HEAD, id: "F2", kind: "not-caused", reason: "Older code.", evidence: "ui/lib/x.js:10" }; // prettier-ignore

/** A fake world. @param {{ postFails?: boolean, kept?: typeof review }} [o] */
function rig(o = {}) {
  /** @type {string[]} */ const posted = [];
  /** @type {unknown[]} */ const saved = [];
  /** @type {string[][]} */ const gitArgs = [];
  /** @type {import("./reject-finding-tool.js").RejectDeps} */
  const deps = {
    callers: makeCallerQueue(),
    send: () => {},
    projectDir: "/p",
    readReview: () => o.kept ?? review,
    locate: () => ({ worktree: "/w", branch: "change/x", head: NEWER, main: "/m" }),
    git: (/** @type {string[]} */ args) => {
      gitArgs.push(args);
      return args[2] === `${HEAD}:ui/lib/x.js` ? { code: 0, stdout: FILE } : { code: 128, stdout: "" }; // prettier-ignore
    },
    gh: (/** @type {string[]} */ args, /** @type {{ input?: string }} */ opts) => {
      posted.push(`${args.join(" ")}\n${opts.input}`);
      return o.postFails ? { code: 1, stdout: "", stderr: "boom" } : { code: 0, stdout: "", stderr: "" }; // prettier-ignore
    },
    write: (
      /** @type {string | number} */ issue,
      /** @type {string} */ id,
      /** @type {unknown} */ rej,
    ) => {
      saved.push({ issue, id, rej });
      return { state: /** @type {any} */ ({}), list: [] };
    },
    now: () => "2026-12-11T00:00:00.000Z",
  };
  return { deps, posted, saved, gitArgs };
}

test("a valid P1 rejection is posted on the pull request, then saved on the finding", () => {
  const w = rig();
  const text = rejectFinding(input, "xenomoon:senior-analyst", w.deps);
  assert.match(text, /^RECORDED: F2 \[P1\] "A hole"/);
  assert.doesNotMatch(text, /owner's card/);
  assert.equal(w.posted.length, 1);
  assert.match(w.posted[0] ?? "", /^pr comment change\/x --body-file -\n\*\*Review finding rejected\*\* \(#162\): F2 \[P1\] A hole/); // prettier-ignore
  assert.match(w.posted[0] ?? "", /- evidence: ui\/lib\/x\.js:10/);
  assert.deepEqual(w.saved, [{ issue: "162", id: "F2", rej: { kind: "not-caused", reason: "Older code.", evidence: "ui/lib/x.js:10", head: HEAD, by: "xenomoon:senior-analyst", at: "2026-12-11T00:00:00.000Z" } }]); // prettier-ignore
  assert.deepEqual(w.gitArgs, [["cat-file", "blob", `${HEAD}:ui/lib/x.js`]]);
});

test("a rejected P0 is told it stands only after the owner's card", () => {
  const text = rejectFinding({ ...input, id: "F1", kind: "cannot-happen" }, "senior-analyst", rig().deps); // prettier-ignore
  assert.match(text, /^RECORDED: F1 \[P0\].*stands only after the owner's card/s);
});

test("a stale head, an unknown id or an already rejected finding is refused, nothing posted", () => {
  const rejected = { ...review, findings: review.findings?.map((f) => ({ ...f, rejection: /** @type {any} */ ({ kind: "not-caused", by: "senior-analyst" }) })) }; // prettier-ignore
  for (const [over, kept, why] of /** @type {const} */ ([
    [{ head: NEWER }, review, /is not the head of its kept review/],
    [{ id: "F9" }, review, /F9 is not a finding of the review .*F1, F2/],
    [{}, rejected, /F2 is already rejected/],
    [{}, { ...review, findings: undefined }, /could not be read/],
  ])) {
    const w = rig({ kept: /** @type {typeof review} */ (kept) });
    assert.match(rejectFinding({ ...input, ...over }, "senior-analyst", w.deps), why);
    assert.deepEqual([w.posted, w.saved], [[], []]);
  }
});

test("bad evidence, an empty reason or another kind is refused, nothing posted", () => {
  for (const [over, why] of /** @type {const} */ ([
    [{ evidence: "ui/lib/gone.js:1" }, /ui\/lib\/gone\.js does not exist in commit a{12}/],
    [{ evidence: "ui/lib/x.js:11" }, /has 10 lines .* line 11 does not exist/],
    [{ evidence: "ui/lib/x.js" }, /is not a path:line of the repository. Only a path:line of the reviewed commit/], // prettier-ignore
    [{ evidence: "/etc/passwd:1" }, /not a path:line of the repository/],
    [{ evidence: "db://orders/42:1" }, /database row, is not accepted/],
    [{ evidence: "../x.js:1" }, /not a path:line of the repository/],
    [{ reason: "  " }, /reason is empty/],
    [{ kind: "harmless" }, /kind must be "not-caused" or "cannot-happen"/],
  ])) {
    const w = rig();
    const text = rejectFinding({ ...input, ...over }, "senior-analyst", w.deps);
    assert.match(text, /^REFUSED: /, text);
    assert.match(text, why);
    assert.deepEqual([w.posted, w.saved], [[], []]);
  }
});

test("a caller that is not the senior-analyst is refused in the handler and by canUseTool", async () => {
  for (const caller of ["main", "unknown", "xenomoon:builder"]) {
    const w = rig();
    assert.match(rejectFinding(input, caller, w.deps), /^REFUSED: Only the senior-analyst/);
    assert.deepEqual([w.posted, w.saved], [[], []]);
  }
  // The senior-analyst's call under a foreground spawn: the stream tracker places it (#162 fix 1).
  const spawn = (/** @type {string} */ id, /** @type {string | null} */ parent) => /** @type {import("@anthropic-ai/claude-agent-sdk").SDKMessage} */ (/** @type {unknown} */ ({ type: "assistant", parent_tool_use_id: parent, message: { content: [{ type: "tool_use", id, name: "Agent", input: {} }] } })); // prettier-ignore
  const d = { agentByTool: new Map(), bgSpawns: new Set(), bgBoard: new Map(), runningByTask: new Map(), send: () => undefined }; // prettier-ignore
  trackMessage(spawn("sa-spawn", null), d);
  trackMessage(spawn("t-sa", "sa-spawn"), d);
  const callers = makeCallerQueue();
  const canUse = makeCanUseTool({
    session: /** @type {any} */ ({ policy: "all" }),
    sessionAllowed: new Set(),
    waitFor: /** @type {any} */ (async () => ({ allow: true })),
    log: () => {},
    agentByTool: new Map([
      ["t-sa", "xenomoon:senior-analyst"],
      ["t-b", "builder"],
    ]),
    callers,
    pausedNow: () => null,
  });
  const ask = async (/** @type {string} */ id) => /** @type {{ behavior: string, message?: string }} */ (await canUse(REJECT_FINDING_TOOL, input, /** @type {any} */ ({ toolUseID: id, signal: new AbortController().signal }))); // prettier-ignore
  const main = await ask("t-main");
  assert.equal(main.behavior, "deny");
  assert.match("message" in main ? String(main.message) : "", /Only the senior-analyst.*this call: the orchestrator/s); // prettier-ignore
  assert.equal((await ask("t-b")).behavior, "deny");
  assert.equal((await ask("t-sa")).behavior, "allow");
  assert.equal(callers.take(REJECT_FINDING_TOOL, { _meta: { "claudecode/toolUseId": "t-sa" } }), "xenomoon:senior-analyst"); // prettier-ignore
});

test("a failed post saves nothing and says so", () => {
  const w = rig({ postFails: true });
  const text = rejectFinding(input, "senior-analyst", w.deps);
  assert.match(text, /^NOT RECORDED: the rejection could not be posted .*gh exit 1: boom.*Nothing was saved/); // prettier-ignore
  assert.equal(w.posted.length, 1);
  assert.deepEqual(w.saved, []);
});
