// The record texts written on an issue (#114): marks, the Design and Plan comments, and
// the size refusals. Pure functions only.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DESIGN_LINES,
  LIMITS,
  RECORD_KINDS,
  checkDesignText,
  kindOf,
  markOf,
  renderDesign,
  renderPlan,
  togetherWords,
} from "./issue-texts.js";
import { DESIGN_LINES as SERVER_LINES } from "../server/features/tasks/design-record.js";

/** @typedef {import("./types.js").DesignRecord} DesignRecord */

/** @returns {DesignRecord} */
const record = () => ({
  lines: {
    ui: "a board column",
    api: "no change",
    server: "a renderer",
    db: "no change",
    external: "gh comment",
    deploy: "no change",
    test: "unit tests",
    notDelivered: "none",
  },
  slices: [
    { n: 1, title: "Render", text: "write the texts", done: true },
    { n: 2, title: "Post", text: "post the comment", done: false },
  ],
  approvedAt: "2026-11-29T00:00:00.000Z",
});

test("markOf and kindOf round-trip every kind; anything else is null", () => {
  assert.deepEqual(
    [...RECORD_KINDS],
    [
      "design",
      "plan",
      "screening",
      "triage",
      "waiting",
      "qa",
      "review",
      "proof",
      "attempt",
      "contract",
      "intake",
      "prd",
      "original",
      "library",
    ],
  );
  assert.ok(Object.isFrozen(RECORD_KINDS));
  for (const k of RECORD_KINDS) {
    assert.equal(markOf(k), `<!-- issuekit:record kind=${k} -->`);
    assert.equal(kindOf(`${markOf(k)}\nbody`), k);
  }
  assert.equal(kindOf("plain comment"), null);
  assert.equal(kindOf("text\n<!-- issuekit:record kind=design -->"), null);
  assert.equal(kindOf("<!-- issuekit:record kind=other -->"), null);
  assert.equal(kindOf(undefined), null);
  assert.throws(() => markOf("other"), /not a record kind/);
});

test("the label table has one home: the server re-exports the lib's", () => {
  assert.equal(SERVER_LINES, DESIGN_LINES);
});

test("renderDesign: mark, heading, the eight lines in order, the slices, no ticks", () => {
  const text = renderDesign(record(), { issue: 114 });
  assert.equal(
    text,
    [
      "<!-- issuekit:record kind=design -->",
      "## 🔬 DESIGN — #114",
      "",
      "- **UI:** a board column",
      "- **API:** no change",
      "- **Server:** a renderer",
      "- **DB:** no change",
      "- **External:** gh comment",
      "- **Deploy:** no change",
      "- **Test and proof:** unit tests",
      "- **Not delivered:** none",
      "",
      "**Slices**",
      "",
      "1. **Render**: write the texts",
      "2. **Post**: post the comment",
    ].join("\n"),
  );
  assert.equal(kindOf(text), "design");
});

test("renderDesign: a text of several lines stays inside its list item, indented", () => {
  const r = record();
  r.lines.ui = "first\nsecond";
  r.slices = [{ n: 1, title: "Render", text: "one\n\ntwo", done: false }];
  const text = renderDesign(r, { issue: 114 });
  assert.ok(text.includes("- **UI:** first\n  second\n- **API:**"), text);
  assert.ok(text.endsWith("1. **Render**: one\n\n   two"), text);
});

test("renderPlan: mark, heading, one line per slice title, no ticks", () => {
  const text = renderPlan(record(), { issue: 114 });
  assert.equal(
    text,
    ["<!-- issuekit:record kind=plan -->", "## 📋 PLAN — #114", "", "1. Render", "2. Post"].join(
      "\n",
    ),
  );
  assert.equal(kindOf(text), "plan");
});

test("LIMITS is one frozen table with the numbers", () => {
  assert.ok(Object.isFrozen(LIMITS) && Object.isFrozen(LIMITS.design.line));
  assert.deepEqual(JSON.parse(JSON.stringify(LIMITS)), {
    design: {
      line: { lines: 3, chars: 400 },
      sliceTitle: { lines: 1, chars: 80 },
      sliceText: { lines: 3, chars: 400 },
      whole: { lines: 40, chars: 8000 },
    },
    plan: { whole: { headLines: 2, chars: 4000 } },
  });
});

test("checkDesignText accepts a Design within every limit", () => {
  const r = record();
  assert.deepEqual(checkDesignText(r.lines, r.slices), {});
  const edge = { ...r.lines, ui: "x".repeat(400), api: "a\nb\nc" };
  assert.deepEqual(checkDesignText(edge, [{ title: "t".repeat(80), text: "y" }]), {});
});

test("checkDesignText refuses a line over its limit, naming label, value, limit and fix", () => {
  const r = record();
  const long = checkDesignText({ ...r.lines, server: "x".repeat(401) }, r.slices);
  assert.equal(
    long.error,
    'the line "Server" is 401 characters long, over the limit of 400: shorten it; nothing is cut.',
  );
  assert.deepEqual(checkDesignText({ ...r.lines, test: "a\n\nb\n \nc" }, r.slices), {});
  const tall = checkDesignText({ ...r.lines, test: "a\nb\nc\nd" }, r.slices);
  assert.match(
    String(tall.error),
    /^the line "Test and proof" is 4 lines long, over the limit of 3: shorten it/,
  );
});

test("checkDesignText refuses a slice title or text over its limit", () => {
  const r = record();
  const title = checkDesignText(r.lines, [
    { title: "ok", text: "ok" },
    { title: "t".repeat(81), text: "x" },
  ]);
  assert.match(
    String(title.error),
    /^slice 2 title is 81 characters long, over the limit of 80: shorten it; nothing is cut\.$/,
  );
  const twoLines = checkDesignText(r.lines, [{ title: "a\nb", text: "x" }]);
  assert.match(String(twoLines.error), /^slice 1 title is 2 lines long, over the limit of 1/);
  const text = checkDesignText(r.lines, [{ title: "t", text: "x".repeat(401) }]);
  assert.match(String(text.error), /^slice 1 text is 401 characters long, over the limit of 400/);
});

test("checkDesignText refuses a rendered Design over its whole limit", () => {
  const r = record();
  const fits = Array.from({ length: 29 }, () => ({ title: "t", text: "x" }));
  assert.deepEqual(checkDesignText(r.lines, fits), {});
  const many = Array.from({ length: 30 }, () => ({ title: "t", text: "x" }));
  const lines = checkDesignText(r.lines, many);
  assert.match(
    String(lines.error),
    /^the rendered Design is 41 lines long, over the limit of 40: shorten the lines or the slices; nothing is cut\.$/,
  );
  const wide = Array.from({ length: 20 }, () => ({ title: "t", text: "x".repeat(400) }));
  const chars = checkDesignText(r.lines, wide);
  assert.match(
    String(chars.error),
    /^the rendered Design is \d+ characters long, over the limit of 8000: shorten the lines or the slices; nothing is cut\.$/,
  );
});

/** @param {number} n @param {string} [c] */
const rep = (n, c = "x") => c.repeat(n);
/** @returns {Record<string, string>} */
const lineset = () => ({ ...record().lines });

test("checkDesignText: a slice text of exactly 400 characters or 3 lines passes, one over is refused", () => {
  const ok = (/** @type {string} */ text) => checkDesignText(lineset(), [{ title: "t", text }]);
  assert.deepEqual(ok(rep(400)), {});
  assert.deepEqual(ok("a\nb\nc"), {});
  assert.match(
    String(ok(rep(401)).error),
    /^slice 1 text is 401 characters long, over the limit of 400:/,
  );
  assert.match(
    String(ok("a\nb\nc\nd").error),
    /^slice 1 text is 4 lines long, over the limit of 3:/,
  );
});

test("checkDesignText: the rendered Design of exactly 8000 characters passes, 8001 is refused with both numbers", () => {
  /** @param {number} extra */
  const build = (extra) => {
    const l = lineset();
    l.ui = rep(1 + extra);
    return { l, s: Array.from({ length: 18 }, () => ({ title: "t", text: rep(400) })) };
  };
  const size = (/** @type {number} */ extra) => {
    const { l, s } = build(extra);
    return [
      ...renderDesign(
        { lines: /** @type {any} */ (l), slices: /** @type {any} */ (s), approvedAt: "" },
        { issue: 1 },
      ),
    ].length;
  };
  const extra = 8000 - size(0);
  assert.ok(extra > 0 && extra < 400, `setup: extra ${extra}`);
  const fit = build(extra);
  assert.equal(size(extra), 8000);
  assert.deepEqual(checkDesignText(fit.l, fit.s), {});
  const over = build(extra + 1);
  assert.equal(
    checkDesignText(over.l, over.s).error,
    "the rendered Design is 8001 characters long, over the limit of 8000: shorten the lines or the slices; nothing is cut.",
  );
});

test("checkDesignText counts code points, not UTF-16 units: 400 emoji fit, 401 do not", () => {
  const emoji = "😀";
  assert.deepEqual(
    checkDesignText({ ...lineset(), ui: rep(400, emoji) }, [{ title: "t", text: "x" }]),
    {},
  );
  assert.match(
    String(
      checkDesignText({ ...lineset(), ui: rep(401, emoji) }, [{ title: "t", text: "x" }]).error,
    ),
    /^the line "UI" is 401 characters long/,
  );
});

test("checkDesignText names the label of every Design line and the number of the slice", () => {
  for (const { id, label } of DESIGN_LINES) {
    const e = checkDesignText({ ...lineset(), [id]: rep(401) }, [{ title: "t", text: "x" }]).error;
    assert.equal(
      e,
      `the line "${label}" is 401 characters long, over the limit of 400: shorten it; nothing is cut.`,
    );
  }
  const s = [
    { title: "t", text: "x" },
    { title: "t", text: "x" },
    { title: rep(81), text: "x" },
  ];
  assert.match(String(checkDesignText(lineset(), s).error), /^slice 3 title is 81 characters/);
  s[2] = { title: "t", text: rep(401) };
  assert.match(String(checkDesignText(lineset(), s).error), /^slice 3 text is 401 characters/);
});

test("checkDesignText over a limit returns only an error: no text, no cut value, input unchanged", () => {
  const l = { ...lineset(), ui: rep(500) };
  const s = [{ title: "t", text: "x" }];
  const before = structuredClone({ l, s });
  const r = checkDesignText(l, s);
  assert.deepEqual(Object.keys(r), ["error"]);
  assert.deepEqual({ l, s }, before);
  assert.equal(l.ui.length, 500);
});

test("kindOf: a leading blank line or CRLF still reads the mark; text after it, a quote or another case does not", () => {
  const mark = markOf("design");
  assert.equal(kindOf(`\n\n  ${mark}  \nbody`), "design");
  assert.equal(kindOf(`${mark}\r\nbody`), "design");
  assert.equal(kindOf(`${mark} trailing\nbody`), null);
  assert.equal(kindOf(`> ${mark}\nbody`), null);
  assert.equal(kindOf("<!-- issuekit:record kind=Design -->"), null);
  assert.equal(kindOf(`first line\n${mark}`), null);
  assert.equal(kindOf(42), null);
  for (const bad of ["", "Design", "design -->", "other", "design\nplan"])
    assert.throws(() => markOf(bad), /not a record kind/, bad);
});

test("render keeps a hostile text inside its list item: only the mark and the heading start a line", () => {
  const r = record();
  r.lines.ui = "a --> b\n# Heading\n- item\n<!-- issuekit:record kind=plan -->";
  r.lines.api = "# starts with hash";
  r.lines.server = "- starts with dash";
  r.slices = [{ n: 1, title: "T", text: "## x\n<!-- issuekit:record kind=plan -->", done: false }];
  for (const text of [renderDesign(r, { issue: 114 }), renderPlan(r, { issue: 114 })]) {
    assert.equal(kindOf(text), text.includes("DESIGN") ? "design" : "plan");
    const top = text.split("\n").filter((l) => /^(<!--|#)/.test(l));
    assert.equal(top.length, 2, text);
    assert.match(String(top[0]), /^<!-- issuekit:record kind=(design|plan) -->$/);
    assert.match(String(top[1]), /^## (🔬 DESIGN|📋 PLAN) — #114$/);
  }
});

test("render trims leading and trailing blank lines of a text", () => {
  const r = record();
  r.lines.ui = "\n\n  a  \n\n";
  r.slices = [{ n: 1, title: "\nT\n", text: "\n\nx\n", done: false }];
  const text = renderDesign(r, { issue: 1 });
  assert.ok(text.includes("- **UI:** a\n- **API:**"), text);
  assert.ok(text.endsWith("1. **T**: x"), text);
});

test("Windows line endings (CRLF and lone CR) are LF before measuring and rendering", () => {
  const r = record();
  r.lines.ui = "a\r\nb";
  r.lines.api = "c\rd";
  const text = renderDesign(r, { issue: 1 });
  assert.ok(!text.includes("\r"), JSON.stringify(text));
  assert.ok(text.includes("- **UI:** a\n  b\n- **API:** c\n  d\n"), JSON.stringify(text));
  const l = { ...record().lines, ui: "x\r\n\r\ny" };
  assert.deepEqual(checkDesignText(l, record().slices), {});
  const four = { ...record().lines, ui: "1\r2\r3\r4" };
  assert.match(String(checkDesignText(four, record().slices).error), /"UI" is 4 lines long/);
});

test("a title with ** breaks the bold of its slice (pinned)", () => {
  const r = record();
  r.slices = [{ n: 1, title: "**b**", text: "x", done: false }];
  assert.ok(renderDesign(r, { issue: 1 }).endsWith("1. ****b****: x"));
});

test("checkDesignText refuses <!-- or --> in a line, a slice title or a slice text, naming the field", () => {
  const ok = record();
  for (const mark of ["<!--", "-->"]) {
    const l = { ...ok.lines, db: `see ${mark} note` };
    const e = String(checkDesignText(l, ok.slices).error);
    assert.ok(e.startsWith(`the line "DB" contains "${mark}": remove it`), e);
    const t = String(checkDesignText(ok.lines, [{ title: `T ${mark}`, text: "x" }]).error);
    assert.ok(t.startsWith(`slice 1 title contains "${mark}"`), t);
    const x = String(checkDesignText(ok.lines, [{ title: "T", text: `x ${mark}` }]).error);
    assert.ok(x.startsWith(`slice 1 text contains "${mark}"`), x);
  }
  assert.deepEqual(checkDesignText(ok.lines, ok.slices, { issue: 114 }), {});
});

test("render and check throw on an issue that is not a positive integer; a digit string is fine", () => {
  const r = record();
  for (const bad of [0, -1, 1.5, "", "abc", "0", "01", null, undefined, NaN]) {
    assert.throws(
      () => renderDesign(r, { issue: /** @type {any} */ (bad) }),
      /not a positive integer/,
      String(bad),
    );
    assert.throws(
      () => renderPlan(r, { issue: /** @type {any} */ (bad) }),
      /not a positive integer/,
      String(bad),
    );
  }
  for (const bad of [0, "x", -3])
    assert.throws(
      () => checkDesignText(r.lines, r.slices, { issue: /** @type {any} */ (bad) }),
      /not a positive integer/,
    );
  assert.ok(renderPlan(r, { issue: "114" }).includes("## 📋 PLAN — #114"));
  assert.deepEqual(checkDesignText(r.lines, r.slices), {});
});

test("togetherWords: nothing for none, then one slice, two, three, in plain words", () => {
  assert.equal(togetherWords([]), "");
  assert.equal(togetherWords([3]), "Can be built together with slice 3.");
  assert.equal(togetherWords([3, 4]), "Can be built together with slices 3 and 4.");
  assert.equal(togetherWords([2, 3, 4]), "Can be built together with slices 2, 3 and 4.");
});

/** A record of three slices; slice 1 lists slice 2 on one side only (as checkDesign sees it). */
const marked = () => {
  const r = record();
  r.slices = [
    { n: 1, title: "Render", text: "write the texts", together: [2], done: true },
    { n: 2, title: "Post", text: "post the comment", done: false },
    { n: 3, title: "Show", text: "draw it", done: false },
  ];
  return r;
};

test("renderDesign: a marked slice carries its mark as one more line in its item, read two-way; an unmarked slice is unchanged", () => {
  const text = renderDesign(marked(), { issue: 114 });
  assert.ok(
    text.endsWith(
      [
        "1. **Render**: write the texts",
        "   Can be built together with slice 2.",
        "2. **Post**: post the comment",
        "   Can be built together with slice 1.",
        "3. **Show**: draw it",
      ].join("\n"),
    ),
    text,
  );
});

test("renderPlan: the mark follows the title on the slice's line, also on a finished slice; an unmarked line is unchanged", () => {
  const text = renderPlan(marked(), { issue: 114 });
  assert.equal(
    text,
    [
      "<!-- issuekit:record kind=plan -->",
      "## 📋 PLAN — #114",
      "",
      "1. Render — Can be built together with slice 2.",
      "2. Post — Can be built together with slice 1.",
      "3. Show",
    ].join("\n"),
  );
});

test("checkDesignText: the marks count toward the whole Design limit, two-way; at the limit with marks passes, one line over is refused naming the limit", () => {
  /** @param {number} k */
  const slices = (k) =>
    Array.from({ length: k }, (_, i) => ({
      title: "t",
      text: "x",
      ...(i === 0 ? { together: [2] } : {}),
    }));
  assert.deepEqual(checkDesignText(lineset(), slices(27)), {});
  assert.equal(
    checkDesignText(lineset(), slices(28)).error,
    "the rendered Design is 41 lines long, over the limit of 40: shorten the lines or the slices; nothing is cut.",
  );
});
