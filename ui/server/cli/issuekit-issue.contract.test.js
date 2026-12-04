// intake → contract → show (#114 delivery c): the body issuekit filed (intake) is kept ONCE as the
// `original` comment when `record --kind contract` replaces it, and `show --piece prd` still reads an
// old PRD link that survives only inside that kept comment. The real renderRecord, cmdRecord and
// pieceOf; a fake gh answers every call (no network); the project is a temp folder.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { cmdRecord } from "./issuekit-record.js";
import { answerHowFar } from "./issuekit-record.fixture.js";
import { pieceOf } from "./issuekit-show.js";
import { parseObject } from "./issuekit-lib.js";
import { renderRecord } from "../../lib/issue-kinds.js";
import { kindOf } from "../../lib/issue-texts.js";

/** @typedef {{ args: string[], input?: string }} Call */

const ok = (/** @type {unknown} */ v) => ({ status: 0, out: JSON.stringify(v), err: "" });

/** A fake gh: the issue body and comments answer reads; a POST gets id 900; writes are recorded.
 * @param {string} body @param {Array<{ id: number, body: string }>} [comments] */
function fakeGh(body, comments = []) {
  /** @type {Call[]} */
  const calls = [];
  /** @param {string[]} args @param {{ input?: string }} [opts] */
  const gh = (args, opts) => {
    calls.push({ args, input: opts?.input });
    if (args.includes("POST")) return ok({ id: 900 });
    if (args[0] === "issue") return { status: 0, out: "", err: "" };
    if (args[1]?.endsWith("/comments")) return ok([comments]);
    return ok({ body });
  };
  return { gh, calls };
}

const contract = {
  what: "the stats page lists every session",
  why: "sessions vanish",
  doneWhen: ["the page lists all sessions"],
  notInScope: "styling",
  howFar: "merged",
  proof: "open Stats",
  businessRules: ['"keep it short"'],
};

/** Runs the real contract path; the calls it made. @param {ReturnType<typeof fakeGh>} fake */
function recordContract(fake) {
  cmdRecord(
    ["7"],
    { kind: "contract", "from-file": "-", repo: "octo/app" },
    {
      gh: fake.gh,
      cwd: answerHowFar(mkdtempSync(path.join(tmpdir(), "intake-contract-")), "merged"),
      log: () => {},
      readInput: () => JSON.stringify(contract),
    },
  );
  return fake.calls.filter((c) => c.args.includes("POST") || c.args[0] === "issue");
}

/** @param {Call | undefined} c */
const posted = (c) => {
  const b = parseObject(c?.input ?? "")?.body;
  return typeof b === "string" ? b : "";
};

test("intake body → contract: the intake text is kept ONCE as `original`, the body becomes the contract", () => {
  const intake = renderRecord(
    "intake",
    { whatHappened: "the stats page is blank", steps: ["finish a session", "open Stats"] },
    { issue: 7 },
  );
  const fake = fakeGh(intake);
  const [kept, edit, ...more] = recordContract(fake);
  assert.equal(more.length, 0, "exactly two writes: the kept copy, then the body");
  assert.equal(kindOf(posted(kept)), "original");
  assert.match(
    posted(kept),
    /\n> \*\*What happened:\*\* the stats page is blank\n> \*\*Steps to reproduce:\*\*\n> 1\. finish a session/,
  );
  assert.equal(
    (posted(kept).match(/the stats page is blank/g) ?? []).length,
    1,
    "kept once, not twice",
  );
  assert.deepEqual(edit?.args, ["issue", "edit", "7", "-R", "octo/app", "--body-file", "-"]);
  assert.ok(edit?.input?.startsWith("What: the stats page lists every session\n"));
  assert.ok(edit?.input?.endsWith("<!-- issuekit:record kind=contract -->"));
  // the rerun finds the kept comment and writes only the body
  const again = fakeGh(intake, [{ id: 55, body: posted(kept) }]);
  assert.deepEqual(
    recordContract(again).map((c) => c.args[0]),
    ["issue"],
  );
});

test("an old PRD link that survives only in the kept original is still printed by --piece prd", () => {
  const old = [
    "**What happened:** the page is blank",
    "",
    "**PRD:** design/stats.md",
    "",
    "**Acceptance**",
    "- GET /stats returns 200",
    "- [human check] it reads well",
  ].join("\n");
  const [kept, edit] = recordContract(fakeGh(old));
  const issue = {
    number: 7,
    title: "t",
    body: edit?.input ?? "",
    comments: [{ body: posted(kept) }],
  };
  assert.ok(!(edit?.input ?? "").includes("PRD:"), "the new body no longer carries the link");
  assert.equal(
    pieceOf(issue, "prd"),
    [
      "old PRD link in the body of #7:",
      "**PRD:** design/stats.md",
      "",
      "**Acceptance**",
      "- GET /stats returns 200",
      "- [human check] it reads well",
    ].join("\n"),
  );
});
