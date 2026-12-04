// mcp__ui__research_check (#119 row A4a): the usable decision, the Verification section, and each
// refusal leaving the file byte-identical. A temp folder is the bound project.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const project = mkdtempSync(path.join(tmpdir(), "xm-rcheck-"));
process.env.GAME_DIR = project;
after(() => {
  rmSync(project, { recursive: true, force: true });
});

const { decideUsable, verificationSection, runResearchCheck } =
  await import("./research-check-tool.js");
const { researchFileText } = await import("./hermes-delivery.js");
const { buildUiServer } = await import("./ui-server.js");

const research = path.join(project, ".xenomoon", "research");
mkdirSync(research, { recursive: true });
const URL = "https://example.com/doc";
/** @param {"verified" | "not found" | "differs"} verdict */
const c = (verdict) => ({ claim: "X is 2", url: URL, verdict, note: "page says 3" });
/** @param {number} bad @param {number} total */
const mix = (bad, total) =>
  Array.from({ length: total }, (_, i) => ({
    ...c(i < bad ? "not found" : "verified"),
    claim: `X is ${i}`,
  }));
const ANSWER = `answer, source ${URL}`;
let n = 0;
/** A fresh research file. @param {string} [text] */
function fresh(text = researchFileText("q?", ANSWER)) {
  const f = path.join(research, `f${n++}.md`);
  writeFileSync(f, text);
  return f;
}
/** @param {unknown} r */
const textOf = (r) => /** @type {{ content: { text: string }[] }} */ (r).content[0]?.text ?? "";
/** @param {unknown} r */
const isError = (r) => /** @type {{ isError?: boolean }} */ (r).isError === true;

void test("decideUsable: 0 claims no; 3/3 yes; 1 of 3 bad yes; 2 of 3 bad no; 2 of 6 bad yes", () => {
  assert.deepEqual(decideUsable([]), { usable: false, reason: "no claims" });
  assert.equal(decideUsable(mix(0, 3)).usable, true);
  assert.equal(decideUsable(mix(1, 3)).usable, true);
  assert.equal(decideUsable(mix(2, 3)).usable, false);
  assert.equal(decideUsable(mix(2, 6)).usable, true);
  assert.equal(decideUsable([c("verified"), c("differs"), c("differs")]).usable, false);
});

void test("verificationSection: one line per claim, the count line, the verdict line", () => {
  const s = verificationSection([c("verified"), { ...c("differs"), claim: "a\nb" }]);
  assert.equal(
    s,
    "\n## Verification\n\n" +
      `- verified — X is 2 — ${URL} — page says 3\n` +
      `- differs — a b — ${URL} — page says 3\n\n` +
      "Verified 1/2 · not found 0 · differs 1\nNOT USABLE: 1 of 2 claims not found or differ (more than one third)\n",
  );
});

void test("runResearchCheck appends the section and returns only the two summary lines", () => {
  const f = fresh();
  const r = runResearchCheck({ file: f, checks: mix(1, 3) }, project);
  assert.ok(!isError(r), textOf(r));
  assert.equal(textOf(r), "Verified 2/3 · not found 1 · differs 0\nUSABLE");
  assert.equal(
    readFileSync(f, "utf8"),
    researchFileText("q?", ANSWER) + verificationSection(mix(1, 3)),
  );
});

/** Assert a refusal naming `why` and the file unchanged. @param {string} f @param {object} input @param {RegExp} why */
function refused(f, input, why) {
  const before = readFileSync(f, "utf8");
  const r = runResearchCheck(/** @type {any} */ ({ file: f, ...input }), project);
  assert.ok(isError(r), textOf(r));
  assert.match(textOf(r), why);
  assert.equal(readFileSync(f, "utf8"), before);
}

void test("refuses a file outside .xenomoon/research/ (relative .., absolute elsewhere, symlink)", () => {
  const outside = path.join(project, "out.md");
  writeFileSync(outside, researchFileText("q", "a"));
  const ok = { checks: [c("verified")] };
  refused(outside, ok, /must be inside/);
  refused(outside, { ...ok, file: "../../out.md" }, /must be inside/);
  // A path outside that does not exist is refused as outside before any file-system lookup.
  const gone = runResearchCheck({ file: "../../gone.md", ...ok }, project);
  assert.match(textOf(gone), /must be inside/);
  const link = path.join(research, "link.md");
  symlinkSync(outside, link);
  refused(outside, { ...ok, file: link }, /must be inside/);
});

void test("refuses a missing file, a file without the UNVERIFIED line, a second check", () => {
  const r = runResearchCheck({ file: path.join(research, "none.md"), checks: [] }, project);
  assert.ok(isError(r));
  assert.match(textOf(r), /does not exist/);
  refused(fresh("plain text\n"), { checks: [c("verified")] }, /does not start with/);
  const f = fresh();
  assert.ok(!isError(runResearchCheck({ file: f, checks: [c("verified")] }, project)));
  refused(f, { checks: [c("verified")] }, /already has a Verification section/);
});

void test("refuses malformed checks: bad verdict, differs without note, empty claim, non-URL", () => {
  const f = fresh();
  refused(f, { checks: [{ ...c("verified"), verdict: "maybe" }] }, /verdict must be one of/);
  refused(f, { checks: [{ claim: "x", url: URL, verdict: "differs" }] }, /needs a note/);
  refused(f, { checks: [{ ...c("verified"), claim: " " }] }, /claim is empty/);
  refused(f, { checks: [{ ...c("verified"), url: "file:///etc" }] }, /http\(s\) URL/);
  refused(f, { checks: "x" }, /must be a list/);
});

void test('"not found" with no url (missing or empty) is accepted and written as "no source URL"', () => {
  const f = fresh();
  const checks = [
    { claim: "X is 2", verdict: "not found" },
    { claim: "Y is 3", url: " ", verdict: "not found" },
  ];
  const r = runResearchCheck({ file: f, checks }, project);
  assert.ok(!isError(r), textOf(r));
  const body = readFileSync(f, "utf8");
  assert.match(body, /^- not found — X is 2 — no source URL$/m);
  assert.match(body, /^- not found — Y is 3 — no source URL$/m);
});

void test('"verified" and "differs" with no url are refused', () => {
  const f = fresh();
  refused(f, { checks: [{ claim: "x", verdict: "verified" }] }, /http\(s\) URL/);
  refused(f, { checks: [{ claim: "x", url: "", verdict: "differs", note: "n" }] }, /http\(s\) URL/);
});

void test("refuses a claim listed twice (case and whitespace aside): it would dilute the ratio", () => {
  const f = fresh();
  const dup = [c("verified"), { ...c("verified"), claim: " x  IS\n2 " }, c("not found")];
  refused(f, { checks: dup }, /claim "x IS 2" is listed more than once/);
});

void test("only end punctuation is ignored in a claim: inner . - / keep claims apart", () => {
  const dup = [c("verified"), { ...c("verified"), claim: "X is 2." }];
  refused(fresh(), { checks: dup }, /claim "X is 2\." is listed more than once/);
  const pairs = [
    ["Latency is 1.5 ms", "Latency is 15 ms"],
    ["X is -5", "X is 5"],
    ["Speed in m/s", "Speed in ms"],
    ["Цена 1.5", "Цена 15"],
  ];
  for (const [a, b] of pairs) {
    const checks = [
      { ...c("verified"), claim: a },
      { ...c("verified"), claim: b },
    ];
    const r = runResearchCheck({ file: fresh(), checks }, project);
    assert.ok(!isError(r), `${a} / ${b}: ${textOf(r)}`);
  }
});

void test("url match is whole-URL and answer-only; trailing /, #fragment and brackets", () => {
  const doc = "https://example.com/doc";
  const f = fresh(researchFileText(`see ${doc}`, "cites (https://example.com/document#top)."));
  refused(f, { checks: [{ ...c("verified"), url: doc }] }, /is not in the research file/);
  const g = fresh(researchFileText("q", `cites "${doc}/#a";`));
  const r = runResearchCheck({ file: g, checks: [{ ...c("verified"), url: `${doc}#b` }] }, project);
  assert.ok(!isError(r), textOf(r));
  const foo = "https://example.com/Foo_(bar)";
  for (const cited of [`<${foo}>`, `(${foo}).`]) {
    const h = fresh(researchFileText("q", `see ${cited}`));
    const ok = runResearchCheck({ file: h, checks: [{ ...c("verified"), url: foo }] }, project);
    assert.ok(!isError(ok), `${cited}: ${textOf(ok)}`);
  }
});

void test("only the exact server heading counts as a Verification section", () => {
  const f = fresh(`${researchFileText("q", ANSWER)}\n## Verification  \n##\tVerification\n`);
  assert.ok(!isError(runResearchCheck({ file: f, checks: [c("verified")] }, project)));
});

void test("refuses a url the research file does not contain; the file's own url passes", () => {
  const f = fresh();
  const other = "https://example.com/other";
  refused(
    f,
    { checks: [{ ...c("verified"), url: other }] },
    /url https:\/\/example\.com\/other is not in/,
  );
  assert.ok(
    !isError(
      runResearchCheck({ file: f, checks: [{ ...c("verified"), url: ` ${URL} ` }] }, project),
    ),
  );
});

void test("a symlinked research root leading outside the project is refused", () => {
  const proj = mkdtempSync(path.join(tmpdir(), "xm-rcheck-link-"));
  const away = mkdtempSync(path.join(tmpdir(), "xm-rcheck-away-"));
  try {
    mkdirSync(path.join(proj, ".xenomoon"));
    symlinkSync(away, path.join(proj, ".xenomoon", "research"));
    const f = path.join(away, "r.md");
    writeFileSync(f, researchFileText("q", ANSWER));
    const before = readFileSync(f, "utf8");
    const r = runResearchCheck({ file: "r.md", checks: [c("verified")] }, proj);
    assert.ok(isError(r), textOf(r));
    assert.match(textOf(r), /must be inside/);
    assert.equal(readFileSync(f, "utf8"), before);
  } finally {
    rmSync(proj, { recursive: true, force: true });
    rmSync(away, { recursive: true, force: true });
  }
});

void test("zero claims writes the section with NOT USABLE: no claims", () => {
  const r = runResearchCheck({ file: fresh(), checks: [] }, project);
  assert.equal(textOf(r), "Verified 0/0 · not found 0 · differs 0\nNOT USABLE: no claims");
});

void test("buildUiServer registers research_check (served as mcp__ui__research_check)", () => {
  const noop = () => undefined;
  const server = /** @type {{ name: string, instance: { _registeredTools: object } }} */ (
    /** @type {unknown} */ (
      buildUiServer(
        /** @type {any} */ ({
          waitFor: noop,
          send: noop,
          hermesPush: noop,
          disarm: noop,
          log: noop,
        }),
      )
    )
  );
  assert.equal(server.name, "ui");
  assert.ok(Object.keys(server.instance._registeredTools).includes("research_check"));
});
