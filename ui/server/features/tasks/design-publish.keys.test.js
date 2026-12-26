// #265 slice 4: the records written on a flow's issue go to the issue's own list. In a project of
// three repos x, y, z (owner acme) with their own issue lists, the Design and Plan comments and the
// design-drop comment of `x#1` land on issue 1 of acme/x, and the How far of `x#1` is read there; a
// bare number goes where it went before. gh is a stub (the drop poster: a fake `gh` first on PATH).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"; // prettier-ignore
import { tmpdir } from "node:os";
import path from "node:path";

/** @typedef {import("../../../lib/types.js").FlowState} FlowState */

// GAME_DIR (the drop poster's PROJECT_DIR) is set before any module that reads config.js loads.
const WS = realpathSync(mkdtempSync(path.join(tmpdir(), "xm-keyed-records-")));
process.env.GAME_DIR = WS;
const { issueTarget, publishDesign } = await import("./design-publish.js");
const { readIssueHowFar } = await import("../../mcp-tools/publish-tool.ctx.js");
const ONE = realpathSync(mkdtempSync(path.join(tmpdir(), "xm-one-records-")));
after(() => {
  rmSync(WS, { recursive: true, force: true });
  rmSync(ONE, { recursive: true, force: true });
});
mkdirSync(path.join(WS, ".xenomoon"));
const XYZ = ["x", "y", "z"].map((n) => ({ name: n, path: n, remote: `git@github.com:acme/${n}.git` })); // prettier-ignore
writeFileSync(path.join(WS, ".xenomoon", "workspace.json"), JSON.stringify({ version: 1, repos: XYZ })); // prettier-ignore
for (const r of XYZ) mkdirSync(path.join(WS, r.name));
writeFileSync(path.join(ONE, ".issuekit.json"), JSON.stringify({ repo: "acme/x" }));

/** @type {FlowState} */
const FLOW = {
  issue: "x#1",
  at: "design",
  triage: 0,
  fix: 0,
  design: {
    lines: { ui: "no change", api: "no change", server: "one function", db: "no change", external: "no change", deploy: "no change", test: "unit tests", notDelivered: "none" }, // prettier-ignore
    slices: [{ n: 1, title: "First", text: "do one", done: false }],
    approvedAt: "2026-12-26T10:00:00Z",
  },
};

/** A `run` stub answering like git and gh; it logs each gh line. @param {string} dir */
function stubRun(dir) {
  /** @type {string[]} */
  const calls = [];
  /** @type {import("./design-publish.js").RunFn} */
  const run = (cmd, args) => {
    const line = [cmd, ...args].join(" ");
    if (cmd === "gh") calls.push(line);
    const ok = (/** @type {string} */ out) => ({ status: 0, out, err: "" });
    if (cmd === "git") return ok(dir);
    if (line.includes("-X POST")) return ok('{"id": 7}');
    if (line.includes("issue view")) return ok(JSON.stringify({ body: "How far: push" }));
    return ok("[]");
  };
  return { calls, run };
}

test("issueTarget: x#1 → acme/x and 1; y#1 → acme/y; a bare number keeps the project's repo and the number as given", () => {
  const s = stubRun(WS);
  assert.deepEqual(issueTarget(WS, "x#1", s.run), { repo: "acme/x", number: "1" });
  assert.deepEqual(issueTarget(WS, "y#1", s.run), { repo: "acme/y", number: "1" });
  assert.deepEqual(issueTarget(ONE, "84", stubRun(ONE).run), { repo: "acme/x", number: "84" });
  const w = issueTarget(WS, "w#1", s.run);
  assert.match("error" in w ? w.error : "", /^nothing was written: issue w#1: repo "w" is not a GitHub repo/); // prettier-ignore
});

test("the Design and Plan records of x#1 land on issue 1 of acme/x, headed #1", () => {
  const s = stubRun(WS);
  /** @type {{ repo: string, issue: string | number, body: string }[]} */
  const writes = [];
  /** @type {import("./design-publish.js").PublishDeps["upsertComment"]} */
  const upsertComment = (i) => (writes.push(i), { id: "7", created: true });
  const r = publishDesign({ issue: "x#1", flow: FLOW, projectDir: WS }, { run: s.run, upsertComment }); // prettier-ignore
  assert.deepEqual(r, { ids: { design: "7", plan: "7" }, failed: [] });
  assert.deepEqual(writes.map((w) => [w.repo, w.issue]), [["acme/x", "1"], ["acme/x", "1"]]); // prettier-ignore
  assert.match(writes[0]?.body ?? "", /## 🔬 DESIGN — #1\n/);
  const real = stubRun(WS);
  publishDesign({ issue: "x#1", flow: FLOW, projectDir: WS }, { run: real.run });
  assert.ok(real.calls.includes("gh api -X POST repos/acme/x/issues/1/comments --input -"), real.calls.join(" | ")); // prettier-ignore
});

test("a bare number is written as before: the project's repo, the number as given", () => {
  const s = stubRun(ONE);
  publishDesign({ issue: "84", flow: { ...FLOW, issue: "84" }, projectDir: ONE }, { run: s.run });
  assert.ok(s.calls.includes("gh api -X POST repos/acme/x/issues/84/comments --input -"), s.calls.join(" | ")); // prettier-ignore
});

test("the How far of x#1 is read on issue 1 of acme/x", () => {
  const s = stubRun(WS);
  assert.equal(readIssueHowFar("x#1", WS, { run: s.run }), "push");
  assert.deepEqual(s.calls, ["gh issue view 1 -R acme/x --json body"]);
});

// ── the design-drop poster, through its real entry (defaultPostDrop), PROJECT_DIR = WS ────────────
const bin = realpathSync(mkdtempSync(path.join(tmpdir(), "xm-keyed-gh-")));
after(() => {
  rmSync(bin, { recursive: true, force: true });
});
const ghLog = path.join(bin, "gh.log");
writeFileSync(path.join(bin, "gh"), `#!/bin/sh\necho "$*" >> "${ghLog}"\ncat >/dev/null\n`);
chmodSync(path.join(bin, "gh"), 0o755);
process.env.PATH = `${bin}${path.delimiter}${process.env.PATH ?? ""}`;
const { defaultPostDrop } = await import("../../mcp-tools/design-drop.js");

test("the design-drop comment of x#1 goes on issue 1 of acme/x", () => {
  writeFileSync(ghLog, "");
  assert.deepEqual(defaultPostDrop({ issue: "x#1", body: "Dropped F1" }), { ok: true });
  assert.deepEqual(readFileSync(ghLog, "utf8").split("\n").filter(Boolean), ["issue comment 1 --repo acme/x --body-file -"]); // prettier-ignore
});
