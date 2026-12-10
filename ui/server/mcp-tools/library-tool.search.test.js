// The `library` tool's `search` in-process on temp folders: the three libraries, the filters, the
// cap, missing roots, and `issue` switching the client part to the change folder.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createRecord } from "../features/library/record-ops.js";
import { makeLibraryTool } from "./library-tool.js";
import { SEARCH_CAP } from "./library-tool.search.js";

const tmp = (/** @type {string} */ p) => mkdtempSync(path.join(tmpdir(), `library-search-${p}-`));

/** A project, a change folder for issue 7, a domain library, and `search` over them. */
function setup() {
  const projectDir = tmp("project");
  const changeDir = tmp("change");
  const domainDir = tmp("domain");
  const t = makeLibraryTool({
    projectDir,
    changeDirFor: (n) => (n === 7 ? changeDir : null),
    domainLibraryDir: domainDir,
  });
  /** @param {Record<string, unknown>} input */
  const search = async (input) =>
    /** @type {{ content: { text: string }[], isError?: boolean }} */ (
      await t.handler(/** @type {any} */ ({ action: "search", ...input }), {})
    );
  return { projectDir, changeDir, domainDir, search };
}

/** Write one record straight into a root. @param {string} root @param {string} kind
 * @param {string} slug @param {string} [status] */
function put(root, kind, slug, status = "stable") {
  const sections = { why: "Because." };
  createRecord(
    { root, domainRoot: null },
    {
      kind,
      slug,
      description: `Cache ${slug}.`,
      title: `T ${slug}`,
      status,
      by: "agent:t",
      sections,
    },
  );
}

test("search lists a hit from the client, internal and domain library, each named", async () => {
  const { projectDir, domainDir, search } = setup();
  put(path.join(projectDir, "docs/library"), "decisions", "a");
  put(path.join(projectDir, ".claude/library"), "findings", "b");
  put(domainDir, "verdicts", "c");
  const r = await search({ query: "CACHE" });
  assert.equal(r.isError, undefined, r.content[0]?.text);
  assert.equal(
    r.content[0]?.text,
    [
      "[client] decisions/a (stable) T a — Cache a.",
      "[internal] findings/b (stable) T b — Cache b.",
      "[domain] verdicts/c (stable) T c — Cache c.",
    ].join("\n"),
  );
});

test("search keeps only the given kind and status", async () => {
  const { projectDir, search } = setup();
  const root = path.join(projectDir, "docs/library");
  put(root, "decisions", "a");
  put(root, "decisions", "d", "draft");
  put(root, "findings", "b");
  const byKind = await search({ query: "cache", kind: "findings" });
  assert.equal(byKind.content[0]?.text, "[client] findings/b (stable) T b — Cache b.");
  const byStatus = await search({ query: "cache", status: "draft" });
  assert.equal(byStatus.content[0]?.text, "[client] decisions/d (draft) T d — Cache d.");
});

test("search shows at most the cap and counts the rest", async () => {
  const { projectDir, search } = setup();
  const root = path.join(projectDir, "docs/library");
  for (let i = 0; i < SEARCH_CAP + 2; i++) put(root, "findings", `r${String(i).padStart(2, "0")}`);
  const lines = (await search({ query: "cache" })).content[0]?.text.split("\n") ?? [];
  assert.equal(lines.length, SEARCH_CAP + 1);
  assert.equal(lines.at(-1), "2 more: narrow the query, or give kind or status");
});

test("search over missing roots is no error and says nothing matched", async () => {
  const projectDir = path.join(tmp("empty"), "none");
  const t = makeLibraryTool({ projectDir, changeDirFor: () => null, domainLibraryDir: projectDir });
  const r = /** @type {{ content: { text: string }[], isError?: boolean }} */ (
    await t.handler(/** @type {any} */ ({ action: "search", query: "x" }), {})
  );
  assert.equal(r.isError, undefined);
  assert.equal(
    r.content[0]?.text,
    'No record matches "x" in the client, internal or domain library.',
  );
});

test("search with an issue reads that issue's change folder instead of the project's client part", async () => {
  const { projectDir, changeDir, search } = setup();
  put(path.join(projectDir, "docs/library"), "decisions", "main");
  put(path.join(changeDir, "docs/library"), "decisions", "change");
  const r = await search({ query: "cache", issue: 7 });
  assert.equal(r.content[0]?.text, "[client] decisions/change (stable) T change — Cache change.");
});

test("search lists the records held on open flows, marked with their issue, and no done flow's", async () => {
  const rule = { kind: "business-rules", slug: "refund-30", title: "Refunds", description: "Cache refunds for 30 days.", sections: { why: "W." } }; // prettier-ignore
  const tasks = [
    { id: "t9", kind: "flow", status: "in_progress", title: "#9", flow: { issue: "9", at: "design", triage: 0, fix: 0, held: [rule] } }, // prettier-ignore
    { id: "t5", kind: "flow", status: "done", title: "#5", flow: { issue: "5", at: "done", triage: 0, fix: 0, held: [{ ...rule, slug: "old" }] } }, // prettier-ignore
  ];
  const t = makeLibraryTool(/** @type {any} */ ({ projectDir: tmp("held"), changeDirFor: () => null, readTasks: () => tasks })); // prettier-ignore
  /** @param {Record<string, unknown>} input */
  const text = async (input) => /** @type {{ content: { text: string }[] }} */ (await t.handler(/** @type {any} */ ({ action: "search", ...input }), {})).content[0]?.text; // prettier-ignore
  assert.equal(await text({ query: "REFUNDS" }), "[held on #9] business-rules/refund-30 (draft) Refunds — Cache refunds for 30 days."); // prettier-ignore
  assert.match(String(await text({ query: "refunds", kind: "findings" })), /^No record matches/);
});
