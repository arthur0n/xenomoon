// #294: each client record of an issue built outside the hub gets its own issue comment (repo,
// path, full text), found again by its mark; a hub-built project posts nothing. A fake gh and an
// in-memory board: no real GitHub, no real git.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "../../../lib/test-temp-dir.js";

const root = testTempDir("xeno-record-comments-");
mkdirSync(path.join(root, ".xenomoon"), { recursive: true });
process.env.GAME_DIR = root;
const { postRecordComments, postAllRecordComments } = await import("./record-comments.js");
const { editRecordOutside } = await import("./record-comments.edit.js");
const { landSources, rendered } = await import("../library/land.js");
const { makeLibraryTool } = await import("../../mcp-tools/library-tool.js");

/** @typedef {import("../../../lib/types.js").Task} Task */
/** @typedef {import("../../../lib/types.js").FlowState} FlowState */

const DECISION = { sentence: "Refunds are paid back to the card used.", why: "The owner said so.", audience: "client", title: "Refund to the card" }; // prettier-ignore
const INTERNAL = { sentence: "The refund job runs at night.", why: "Load.", audience: "internal" };
const RULE = { kind: /** @type {const} */ ("business-rules"), slug: "refund-within-30-days", title: "Refunds within 30 days", description: "A refund is accepted within 30 days of delivery.", sections: { why: "The owner: we refund within 30 days." } }; // prettier-ignore

/** A fake gh over one issue's comments; `fail` makes every POST fail. */
function fakeGh() {
  const s = { fail: false, postsLeft: Infinity, calls: /** @type {string[]} */ ([]), comments: /** @type {{ id: number, body: string }[]} */ ([]) }; // prettier-ignore
  let next = 100;
  /** @param {string[]} args @param {{ input?: string }} [opts] */
  const gh = (args, opts = {}) => {
    s.calls.push(args.join(" "));
    const url = String(args.find((a) => a.startsWith("repos/")));
    /** @type {unknown} */
    const sent = JSON.parse(opts.input ?? "{}");
    const body = sent && typeof sent === "object" && "body" in sent ? String(sent.body) : "";
    if (args.includes("POST")) {
      if (s.fail || s.postsLeft-- <= 0) return { status: 1, out: "", err: "HTTP 502 Bad Gateway" };
      s.comments.push({ id: next, body });
      return { status: 0, out: JSON.stringify({ id: next++ }), err: "" };
    }
    if (args.includes("PATCH")) {
      const c = s.comments.find((x) => x.id === Number(url.split("/").pop()));
      if (!c) return { status: 1, out: "", err: "HTTP 404 Not Found" };
      c.body = body;
      return { status: 0, out: "{}", err: "" };
    }
    return { status: 0, out: JSON.stringify([s.comments]), err: "" };
  };
  return { s, gh };
}

/** A board with the open flow of issue 9 (one client decision to keep, one internal, one held
 * rule) and the post seams over it. @param {Record<string, unknown>} [flow] */
function rig(flow = {}) {
  const f = /** @type {FlowState} */ (/** @type {unknown} */ ({ issue: "9", at: "build", triage: 0, fix: 0, design: { keep: [DECISION, INTERNAL] }, held: [RULE], ...flow })); // prettier-ignore
  const b = { board: /** @type {Task[]} */ ([{ id: "t9", kind: "flow", status: "in_progress", title: "#9 · Build", created: "", owner: "agent", flow: f }]) }; // prettier-ignore
  const { s, gh } = fakeGh();
  const deps = {
    readTasks: () => b.board,
    writeFlow: (
      /** @type {string} */ issue,
      /** @type {(f: FlowState) => { state?: FlowState }} */ fn,
    ) => {
      const t = b.board.find((x) => x.flow?.issue === issue);
      const state = /** @type {FlowState} */ (fn(/** @type {FlowState} */ (t?.flow)).state);
      b.board = b.board.map((x) => (x === t ? { ...x, flow: state } : x));
      return { state };
    },
    buildOutside: () => true,
    target: () => ({ repo: "acme/x", number: "9" }),
    codeRepo: (/** @type {string | null} */ child) => `acme/${child ?? "x"}`,
    gh,
  };
  const flowOf = () => /** @type {FlowState} */ (b.board[0]?.flow);
  return { b, s, deps, flowOf };
}

const DECISION_PATH = "docs/library/decisions/9-refund-to-the-card.md";
const RULE_PATH = "docs/library/business-rules/refund-within-30-days.md";

test("approve 1 client decision + 1 rule: 2 comments, each with its repo, path and full text; internal: none", () => {
  const { s, deps, flowOf } = rig();
  const line = postRecordComments(9, deps);
  assert.match(String(line), /posted acme\/x docs\/library\/decisions\/9-refund-to-the-card\.md, posted acme\/x docs\/library\/business-rules\/refund-within-30-days\.md/); // prettier-ignore
  assert.equal(s.comments.length, 2);
  const [d, r] = s.comments;
  assert.equal(d?.body.split("\n")[0], `<!-- issuekit:record kind=library repo=acme/x path=${DECISION_PATH} -->`); // prettier-ignore
  assert.equal(r?.body.split("\n")[0], `<!-- issuekit:record kind=library repo=acme/x path=${RULE_PATH} -->`); // prettier-ignore
  assert.match(String(d?.body), /- \*\*Repo:\*\* acme\/x\n- \*\*Path:\*\* `docs\/library\/decisions\/9-refund-to-the-card\.md`/); // prettier-ignore
  assert.match(String(d?.body), /````markdown\n---\n[\s\S]*Refunds are paid back to the card used\.[\s\S]*\n````$/); // prettier-ignore
  assert.match(String(r?.body), /A refund is accepted within 30 days of delivery\./);
  assert.deepEqual(flowOf().recordComments?.map((c) => [c.repo, c.path, c.id]), [["acme/x", DECISION_PATH, "100"], ["acme/x", RULE_PATH, "101"]]); // prettier-ignore
});

test("a posted record is not posted twice: a quiet call makes no gh call; a changed text replaces its comment", () => {
  const { s, deps, b, flowOf } = rig();
  postRecordComments(9, deps);
  s.calls.length = 0;
  assert.equal(postRecordComments(9, deps), null);
  assert.deepEqual(s.calls, []);
  const t = /** @type {Task} */ (b.board[0]);
  b.board = [{ ...t, flow: { ...flowOf(), held: [{ ...RULE, description: "A refund is accepted within 14 days." }] } }]; // prettier-ignore
  postRecordComments(9, deps);
  assert.equal(s.comments.length, 2);
  assert.match(String(s.comments[1]?.body), /within 14 days/);
});

test("a failed post saves no receipt and is tried again; a lost receipt finds its comment by the mark, never a 2nd", () => {
  const { s, deps, b, flowOf } = rig();
  s.fail = true;
  const line = String(postRecordComments(9, deps));
  assert.match(line, /^Record comments of #9 not posted: .*HTTP 502.*The hub tries again at each landing sweep and before Done\.$/); // prettier-ignore
  assert.equal(flowOf().recordComments, undefined);
  s.fail = false;
  postRecordComments(9, deps);
  assert.equal(flowOf().recordComments?.length, 2);
  const t = /** @type {Task} */ (b.board[0]);
  b.board = [{ ...t, flow: { ...flowOf(), recordComments: [] } }]; // an older flow: its list reads empty
  postRecordComments(9, deps);
  assert.equal(s.comments.length, 2);
  assert.deepEqual(
    flowOf().recordComments?.map((c) => c.id),
    ["100", "101"],
  );
});

test("a record that left the issue gets its comment withdrawn, and it comes back as a full text", () => {
  const { s, deps, b, flowOf } = rig();
  postRecordComments(9, deps);
  const t = /** @type {Task} */ (b.board[0]);
  b.board = [{ ...t, flow: { ...flowOf(), held: [] } }];
  assert.match(
    String(postRecordComments(9, deps)),
    /withdrawn acme\/x docs\/library\/business-rules/,
  );
  assert.match(String(s.comments[1]?.body), /withdrawn[\s\S]*do not commit it/);
  assert.equal(flowOf().recordComments?.find((c) => c.path === RULE_PATH)?.withdrawn, true);
  b.board = [{ ...t, flow: { ...flowOf(), held: [RULE] } }];
  postRecordComments(9, deps);
  assert.equal(flowOf().recordComments?.find((c) => c.path === RULE_PATH)?.withdrawn, undefined);
  assert.equal(s.comments.length, 2);
});

test("two records with one name post nothing and say why (F11)", () => {
  const probe = rig();
  const id = String(landSources(probe.flowOf(), "9")[0]?.id);
  const { s, deps } = rig({ held: [{ ...RULE, kind: "decisions", slug: id.split("/")[1] }] }); // a decision held under the kept one's name
  assert.match(String(postRecordComments(9, deps)), /stores decisions\/9-refund-to-the-card twice .*no record comment was posted/); // prettier-ignore
  assert.deepEqual(s.calls, []);
});

test("a hub-built project posts nothing, also in the sweep (F8)", () => {
  const { s, deps } = rig();
  const hub = { ...deps, buildOutside: () => false };
  assert.equal(postRecordComments(9, hub), null);
  assert.deepEqual(postAllRecordComments(hub), []);
  assert.deepEqual(s.calls, []);
  assert.equal(postAllRecordComments(deps).length, 1);
  assert.equal(s.comments.length, 2);
});

test("an outside amend reads the record from main, posts its new full text, writes no file in the repo (F6)", async () => {
  const { s, deps, flowOf } = rig({ held: [] });
  const old = rendered({ id: `business-rules/${RULE.slug}`, audience: "client", ...RULE }, 9);
  /** @type {string[][]} */
  const asked = [];
  const git = (/** @type {string} */ _dir, /** @type {string[]} */ args) => {
    asked.push(args);
    if (args[0] === "ls-tree") return { status: 0, out: `${RULE_PATH}\n` };
    if (args[0] === "show") return { status: 0, out: old };
    return { status: 1, out: "" };
  };
  const repo = testTempDir("xeno-record-repo-");
  const t = makeLibraryTool(/** @type {any} */ ({ projectDir: repo, changeDirFor: () => repo, buildOutside: () => true, editOutside: (/** @type {{ issue?: number }} */ i, /** @type {(root: string) => string[]} */ w) => editRecordOutside(i, w, { ...deps, git, folderOf: () => repo }) })); // prettier-ignore
  const r = /** @type {{ content: { text: string }[], isError?: boolean }} */ (await t.handler(/** @type {any} */ ({ action: "amend", audience: "client", issue: 9, ref: `business-rules/${RULE.slug}`, note: "Now 14 days.", consequences: "A refund after 14 days is refused." }), {})); // prettier-ignore
  assert.equal(r.isError, undefined, r.content[0]?.text);
  assert.match(String(r.content[0]?.text), /^Record comments of #9: posted acme\/x docs\/library\/business-rules\/refund-within-30-days\.md\.$/); // prettier-ignore
  assert.equal(s.comments.length, 1);
  assert.match(String(s.comments[0]?.body), /A refund after 14 days is refused\./);
  assert.deepEqual(asked[2], ["show", `refs/heads/main:${RULE_PATH}`]);
  assert.equal(flowOf().recordComments?.[0]?.edit, true);
  assert.equal(existsSync(path.join(repo, "docs")), false);
  // The sweep posts the stored decision only: an edit is never withdrawn by it.
  assert.equal(
    postRecordComments(9, deps),
    `Record comments of #9: posted acme/x ${DECISION_PATH}.`,
  );
  assert.equal(postRecordComments(9, deps), null);
  assert.equal(flowOf().recordComments?.[0]?.withdrawn, undefined);
});

const NEW = { ...RULE, slug: "refund-within-14-days", title: "Refunds within 14 days", description: "A refund is accepted within 14 days of delivery." }; // prettier-ignore
/** The library tool over `deps` with main holding `records` (fake git, no file in the repo).
 * @param {import("./record-comments.js").PostDeps} deps @param {(typeof RULE)[]} records */
function editTool(deps, records) {
  const files = new Map(records.map((r) => [`docs/library/${r.kind}/${r.slug}.md`, rendered({ id: `${r.kind}/${r.slug}`, audience: "client", ...r }, 9)])); // prettier-ignore
  const git = (/** @type {string} */ _dir, /** @type {string[]} */ args) => {
    if (args[0] === "ls-tree") return { status: 0, out: [...files.keys()].join("\n") };
    if (args[0] === "show") return { status: 0, out: String(files.get(String(args[1]).split(":")[1] ?? "")) }; // prettier-ignore
    return { status: 1, out: "" };
  };
  const repo = testTempDir("xeno-record-repo-");
  const t = makeLibraryTool(/** @type {any} */ ({ projectDir: repo, changeDirFor: () => repo, buildOutside: () => true, editOutside: (/** @type {{ issue?: number }} */ i, /** @type {(root: string) => string[]} */ w) => editRecordOutside(i, w, { ...deps, git, folderOf: () => repo }) })); // prettier-ignore
  return async (/** @type {Record<string, unknown>} */ input) => /** @type {{ content: { text: string }[], isError?: boolean }} */ (await t.handler(/** @type {any} */ ({ audience: "client", issue: 9, ...input }), {})); // prettier-ignore
}

test("fix 2: a held record amended outside shares one comment; withdrawing it withdraws every entry on that comment", async () => {
  const { s, deps, b, flowOf } = rig();
  postRecordComments(9, deps);
  const call = editTool(deps, [RULE]);
  const r = await call({ action: "amend", ref: `business-rules/${RULE.slug}`, note: "Now 14 days.", consequences: "A refund after 14 days is refused." }); // prettier-ignore
  assert.equal(r.isError, undefined, r.content[0]?.text);
  assert.equal(s.comments.length, 2);
  const t = /** @type {Task} */ (b.board[0]);
  b.board = [{ ...t, flow: { ...flowOf(), held: [] } }];
  postRecordComments(9, deps);
  const onRule = flowOf().recordComments?.filter((c) => c.path === RULE_PATH) ?? [];
  assert.deepEqual(onRule.map((c) => [c.id, !!c.edit, c.withdrawn]), [["101", false, true], ["101", true, true]]); // prettier-ignore
});

test("fix 3: a replace whose second comment fails is refused with run-it-again; the rerun updates, never doubles", async () => {
  const { s, deps, flowOf } = rig({ held: [], design: { keep: [] } });
  const call = editTool(deps, [RULE, NEW]);
  const input = { action: "replace", ref: `business-rules/${RULE.slug}`, newRef: `business-rules/${NEW.slug}`, note: "14 days now.", consequences: "The 30-day rule is gone." }; // prettier-ignore
  s.postsLeft = 1;
  const r = await call(input);
  assert.equal(r.isError, true);
  assert.match(String(r.content[0]?.text), /Not posted: .*HTTP 502.*Run the same amend or replace again/); // prettier-ignore
  assert.equal(flowOf().recordComments?.length, 1);
  s.postsLeft = Infinity;
  const again = await call(input);
  assert.equal(again.isError, undefined, again.content[0]?.text);
  assert.equal(s.comments.length, 2);
  assert.equal(flowOf().recordComments?.filter((c) => c.edit).length, 2);
});

test("fix 4: the fence around the record is longer than any backtick run inside it", async () => {
  const { recordBody } = await import("./record-comments.sources.js");
  assert.match(recordBody("acme/x", RULE_PATH, "plain\n"), /\n````markdown\nplain\n````$/);
  const body = recordBody("acme/x", RULE_PATH, "a\n````js\nx\n````\nb");
  assert.match(body, /\n`````markdown\na\n````js\nx\n````\nb\n`````$/);
});
