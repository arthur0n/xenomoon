// node:test coverage for temp-leftovers (#289, slices 10 and 11). Every decision is fed facts, so
// no test reads the real /tmp, /private/tmp or session logs; the only real deletes happen inside a
// folder made here with testTempDir. The mkdtemp text is built by joining strings.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { testTempDir } from "../../lib/test-temp-dir.js";
import {
  BIRTH_WINDOW_MS,
  HOLD_MS,
  decide,
  keepMatches,
  matchesPrefix,
  prefixesIn,
  testPrefixes,
} from "./temp-leftovers.rules.js";
import { commandMaking, tracesFromLog } from "./temp-leftovers.trace.js";
import {
  CHANGED,
  factsOf,
  openPaths,
  planBase,
  removeLeftover,
  runLeftovers,
} from "./temp-leftovers.js";

/** @typedef {import("./temp-leftovers.rules.js").Facts} Facts */
/** @typedef {import("./temp-leftovers.rules.js").Context} Context */
/** @typedef {import("./temp-leftovers.rules.js").Identity} Identity */

const NOW = Date.parse("2026-12-27T12:00:00Z");
const UID = process.getuid?.() ?? 0;
const OLD = NOW - HOLD_MS - 1000;
const ID = { dev: 1, ino: 2, birthtimeMs: OLD, mtimeMs: OLD, ctimeMs: OLD };

/** @param {Partial<Facts>} over @returns {Facts} */
const facts = (over = {}) => ({
  path: `/T/${over.name ?? "x-AbC123"}`,
  name: "x-AbC123",
  isSymlink: false,
  isDir: true,
  uid: UID,
  birthtimeMs: OLD,
  newestChangeMs: OLD,
  hasGit: false,
  bytes: 10,
  complete: true,
  id: ID,
  ...over,
});
/** @param {Partial<Context>} over @returns {Context} */
const ctx = (over = {}) => ({
  kind: "test",
  now: NOW,
  uid: UID,
  keep: [],
  prefixes: new Set(["x-"]),
  traces: [],
  open: [],
  ...over,
});

/** Run `fn` with TMPDIR set to `dir`, so the delete accepts `dir` as its base.
 * @template T @param {string} dir @param {() => T} fn @returns {T} */
function inTmpdir(dir, fn) {
  const before = process.env.TMPDIR;
  process.env.TMPDIR = dir;
  try {
    return fn();
  } finally {
    if (before === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = before;
  }
}

const realFs = {
  readdir: (/** @type {string} */ d) => readdirSync(d),
  lstat: (/** @type {string} */ p) => lstatSync(p),
};

test("a test folder with a known prefix is deleted; each never-rule keeps it", () => {
  assert.deepEqual(decide(facts(), ctx()), { verdict: "delete", why: "a test folder" });
  /** @type {[Partial<Facts>, Partial<Context>, string][]} */
  const cases = [
    [{ name: ".x-AbC123" }, { prefixes: new Set([".x-"]) }, "hidden"],
    [{ name: "claude-AbC123" }, { prefixes: new Set(["claude-"]) }, "a claude- folder"],
    [{}, { keep: ["x-AbC123"] }, "--keep"],
    [{}, { keep: ["x-*"] }, "--keep"],
    [{ isSymlink: true }, {}, "a symlink"],
    [{ uid: UID + 1 }, {}, "not yours"],
    [{}, { open: ["/T/x-AbC123/a.txt"] }, "in use"],
    [{}, { open: null }, "lsof failed, use unknown"],
    [{ newestChangeMs: NOW - HOLD_MS + 1000 }, {}, "changed in the last 48 h"],
    [{ complete: false }, {}, "part of it could not be read"],
  ];
  for (const [f, c, why] of cases) assert.deepEqual(decide(facts(f), ctx(c)), { verdict: "kept", why }); // prettier-ignore
  assert.equal(decide(facts(), ctx({ open: ["/T/x-AbC1234"] })).verdict, "delete");
  assert.equal(decide(facts(), ctx({ keep: ["x-AbC12"] })).verdict, "delete");
});

test("a name is a test's only as an exact prefix plus 6 letters or digits", () => {
  const p = new Set(["x-"]);
  assert.equal(matchesPrefix("x-AbC123", p), true);
  assert.equal(matchesPrefix("x-AbC12", p), false);
  assert.equal(matchesPrefix("x-AbC1234", p), false);
  assert.equal(matchesPrefix("xx-AbC123", p), false);
  assert.equal(matchesPrefix("x-AbC.23", p), false);
  assert.equal(keepMatches("fix234-a", ["fix234*"]), true);
  assert.equal(keepMatches("fix234-a", ["fix234"]), false);
  assert.equal(decide(facts({ name: "y-AbC123" }), ctx()).verdict, "untraced");
});

test("prefixes come only from real calls in code: one-argument testTempDir and direct mkdtemp", () => {
  const MK = ["mkdtemp", "Sync"].join("");
  const src = [
    `const a = testTempDir("a-");`,
    `const b = testTempDir("b-", "/tmp");`,
    `const c = ${MK}(path.join(tmpdir(), "c-"));`,
    `const d = ${MK}(path.join(root, "d-"));`,
    `const e = testTempDir(\`e-\${n}\`);`,
    `// testTempDir("archive-")`,
    `/* ${MK}(path.join(tmpdir(), "old-")) */`,
    `const s = "testTempDir('str-')";`,
    `const t = x.testTempDir("method-");`,
    `const r = /testTempDir("archive-")/;`,
    `const q = /${MK}(join(tmpdir(), "regex-"))/;`,
  ].join("\n");
  assert.deepEqual(prefixesIn("ui/x.test.js", src).sort(), ["a-", "c-"]);
});

test("only a specific prefix grants ownership: 6 characters or more, ending in - . or _", () => {
  const src = ["r", "tl-ok-", "tl.ok.", "tl_ok_", "abcdefg", "ab-cd"]
    .map((p) => `testTempDir("${p}");`)
    .join("\n");
  const set = testPrefixes(["ui/x.test.js"], () => src);
  assert.deepEqual([...set].sort(), ["tl-ok-", "tl.ok.", "tl_ok_"]);
  assert.equal(matchesPrefix("reports", set), false);
});

/** A /private/tmp folder's facts and a trace that proves it. */
const PRIV = { path: "/private/tmp/xm289-a.Q1w2E3", name: "xm289-a.Q1w2E3", birthtimeMs: OLD };
const TRACE = { exact: "xm289-a.Q1w2E3", ts: OLD + 30_000, ok: true };

test("a /private/tmp folder is deleted only with all four proofs", () => {
  const c = ctx({ kind: "private", traces: [TRACE] });
  assert.deepEqual(decide(facts(PRIV), c), { verdict: "delete", why: "made by a session" });
  /** @type {[Partial<Facts>, import("./temp-leftovers.trace.js").Trace[], string][]} */
  const cases = [
    [{}, [], "no session log made it"],
    [{}, [{ ...TRACE, exact: "xm289-a.Q1w2E4" }], "no session log made it"],
    [{}, [{ ...TRACE, ok: false }], "the logged call that made it failed"],
    [{}, [{ ...TRACE, ts: OLD + BIRTH_WINDOW_MS + 1 }], "made at another time than the logged call"], // prettier-ignore
    [{ hasGit: true }, [TRACE], "a .git inside"],
  ];
  for (const [f, traces, why] of cases) {
    const d = decide(facts({ ...PRIV, ...f }), ctx({ kind: "private", traces }));
    assert.deepEqual(d, { verdict: "untraced", why });
  }
  const roll = facts({ path: "/private/tmp/roll243", name: "roll243" });
  const exact = [{ exact: "roll243", ts: OLD, ok: true }];
  assert.equal(decide(roll, ctx({ kind: "private", traces: exact })).verdict, "delete");
  assert.equal(decide(roll, ctx({ kind: "private", traces: exact, keep: ["roll243"] })).verdict, "kept"); // prettier-ignore
});

test("only a simple mkdir without -p or a simple mktemp -d is a making; compound is not", () => {
  assert.deepEqual(commandMaking("rtk mkdir /tmp/roll243"), { mkdir: "roll243" });
  assert.deepEqual(commandMaking("mkdir '/private/tmp/qa359/'"), { mkdir: "qa359" });
  assert.deepEqual(commandMaking("mktemp -d /tmp/xm289-a.XXXXXX"), {
    template: { prefix: "xm289-a.", xs: 6 },
  });
  for (const no of [
    "mkdir /tmp/owner-work || true",
    "mkdir /tmp/a; ls",
    "mkdir /tmp/a && cd /tmp/a",
    "mkdir /tmp/a | cat",
    "(mkdir /tmp/a)",
    "mkdir /tmp/a > /dev/null",
    "mkdir -p /tmp/roll243",
    "mkdir /tmp/a /tmp/b/c",
    "mkdir /tmp/a /tmp/b",
    "mkdir -v /tmp/a",
    "mkdir /tmp/a ./b",
    "mkdir /tmp/$D",
    'D=$(mktemp -d /tmp/xm289-a.XXXXXX) && cd "$D"',
    "mktemp /tmp/xm289-a.XXXXXX",
    "mktemp -d /tmp/a.XXXXXX /tmp/b.XXXXXX",
  ])
    assert.equal(commandMaking(no), null, no);
});

/** One session-log line. @param {string} ts @param {object[]} content */
const line = (ts, content) => JSON.stringify({ ts, dir: "in", type: "event", message: { type: "x", message: { content } } }); // prettier-ignore
/** @param {string} id @param {string} command */
const use = (id, command) => ({ type: "tool_use", id, name: "Bash", input: { command } });
/** @param {string} id @param {unknown} content @param {boolean} [is_error] */
const result = (id, content, is_error) => ({ type: "tool_result", tool_use_id: id, content, is_error }); // prettier-ignore

test("a log proves a folder only for an unambiguous making with its own result", () => {
  const lines = [
    line("2026-12-01T10:00:00Z", [use("a", "mkdir /tmp/ok1")]),
    line("2026-12-01T10:00:01Z", [result("a", "", false)]),
    line("2026-12-01T10:01:00Z", [use("b", "mkdir /tmp/bad1")]),
    line("2026-12-01T10:01:01Z", [result("b", "mkdir: File exists", true)]),
    line("2026-12-01T10:02:00Z", [use("c", "mkdir /tmp/owner-work || true")]),
    line("2026-12-01T10:02:01Z", [result("c", "", false)]),
    line("2026-12-01T10:03:00Z", [use("d", "mktemp -d /tmp/xm289-a.XXXXXX")]),
    line("2026-12-01T10:03:01Z", [result("d", [{ type: "text", text: "/tmp/xm289-a.Q1w2E3\n" }], false)]), // prettier-ignore
    line("2026-12-01T10:04:00Z", [use("e", "mktemp -d /tmp/xm289-b.XXXXXX")]),
    line("2026-12-01T10:04:01Z", [result("e", "/tmp/other.Q1w2E3", false)]),
    line("2026-12-01T10:05:00Z", [use("f", "mktemp -d /tmp/xm289-c.XXXXXX")]),
    line("2026-12-01T10:05:01Z", [result("f", "", false)]),
    line("2026-12-01T10:06:00Z", [use("g", "mkdir /tmp/none1")]),
    "not json mkdir",
  ];
  assert.deepEqual(
    tracesFromLog(lines).map((x) => [x.exact, x.ok, x.ts]),
    [
      ["ok1", true, Date.parse("2026-12-01T10:00:00Z")],
      ["bad1", false, Date.parse("2026-12-01T10:01:00Z")],
      ["xm289-a.Q1w2E3", true, Date.parse("2026-12-01T10:03:00Z")],
    ],
  );
});

test("success needs is_error written as false, and a mkdir result with any text is a failure", () => {
  const lines = [
    line("2026-12-01T10:00:00Z", [use("a", "mkdir /tmp/owner-work")]),
    line("2026-12-01T10:00:01Z", [result("a", "mkdir: /tmp/owner-work: File exists")]),
    line("2026-12-01T10:01:00Z", [use("b", "mkdir /tmp/owner-two")]),
    line("2026-12-01T10:01:01Z", [result("b", "mkdir: /tmp/owner-two: File exists", false)]),
    line("2026-12-01T10:02:00Z", [use("c", "mkdir /tmp/no-flag")]),
    line("2026-12-01T10:02:01Z", [result("c", "")]),
    line("2026-12-01T10:03:00Z", [use("d", "mktemp -d /tmp/xm289-d.XXXXXX")]),
    line("2026-12-01T10:03:01Z", [result("d", "/tmp/xm289-d.Q1w2E3")]),
  ];
  assert.deepEqual(
    tracesFromLog(lines).map((x) => [x.exact, x.ok]),
    [
      ["owner-work", false],
      ["owner-two", false],
      ["no-flag", false],
      ["xm289-d.Q1w2E3", false],
    ],
  );
});

test("lsof counts only when it ends with status 0 and a list; anything else is unknown", () => {
  /** @type {string[][]} */
  const calls = [];
  const out = "p1\nn/a/b\nf3\nn/c\n";
  const ok = (/** @type {string} */ cmd, /** @type {string[]} */ args) => {
    calls.push([cmd, ...args]);
    return { status: 0, stdout: out };
  };
  assert.deepEqual(openPaths(ok), ["/a/b", "/c"]);
  assert.equal(calls[0]?.[0], "lsof");
  assert.equal(
    openPaths(() => ({ status: 1, stdout: out })),
    null,
  );
  assert.equal(
    openPaths(() => ({ status: null, signal: "SIGKILL", stdout: out })),
    null,
  );
  assert.equal(
    openPaths(() => ({ status: null, error: new Error("ENOENT"), stdout: "" })),
    null,
  );
});

/** @param {string} p @returns {Identity} */
const idOf = (p) => {
  const st = lstatSync(p);
  return { dev: st.dev, ino: st.ino, birthtimeMs: st.birthtimeMs, mtimeMs: st.mtimeMs, ctimeMs: st.ctimeMs }; // prettier-ignore
};

test("the delete refuses a base that is no temp base, a non-child, a symlink and a file", () => {
  const dir = realpathSync(testTempDir("temp-leftovers-"));
  mkdirSync(path.join(dir, "sub", "deep"), { recursive: true });
  symlinkSync(path.join(dir, "sub"), path.join(dir, "link"));
  writeFileSync(path.join(dir, "file"), "x");
  assert.match(String(removeLeftover("/nowhere", "/nowhere/a", ID)), /not a temp base/);
  inTmpdir(dir, () => {
    const sub = path.join(dir, "sub");
    assert.match(String(removeLeftover(dir, path.join(sub, "deep"), ID)), /not directly in/);
    assert.match(String(removeLeftover(dir, path.join(dir, ".."), ID)), /not directly in/);
    assert.match(String(removeLeftover(dir, path.join(dir, "link"), ID)), /symlink/);
    assert.match(String(removeLeftover(dir, path.join(dir, "file"), ID)), /not a folder/);
    assert.equal(existsSync(path.join(sub, "deep")), true);
    assert.equal(removeLeftover(dir, sub, idOf(sub)), null);
    assert.equal(existsSync(sub), false);
  });
});

test("the delete keeps a folder that is not the one listed: other inode, new content, replaced", () => {
  const dir = realpathSync(testTempDir("temp-leftovers-"));
  const a = path.join(dir, "a");
  mkdirSync(a);
  inTmpdir(dir, () => {
    const listed = idOf(a);
    assert.equal(removeLeftover(dir, a, { ...listed, ino: listed.ino + 1 }), CHANGED);
    assert.equal(removeLeftover(dir, a, { ...listed, ctimeMs: listed.ctimeMs - 1 }), CHANGED);
    writeFileSync(path.join(a, "new"), "x");
    const after = idOf(a);
    assert.equal(removeLeftover(dir, a, { ...listed, mtimeMs: after.mtimeMs - 1 }), CHANGED);
    rmSync(a, { recursive: true });
    mkdirSync(a);
    assert.equal(removeLeftover(dir, a, after), CHANGED);
    assert.equal(existsSync(a), true);
  });
});

test("a dry run deletes nothing; --delete deletes only what the rules allow", () => {
  const dir = realpathSync(testTempDir("temp-leftovers-"));
  for (const n of ["x-AbC123", "x-Kep123", "other"]) mkdirSync(path.join(dir, n, "in"), { recursive: true }); // prettier-ignore
  const deps = {
    bases: [{ dir, kind: /** @type {const} */ ("test") }],
    fs: realFs,
    open: () => [],
    traces: () => [],
    prefixes: () => new Set(["x-"]),
    now: Date.now() + 3 * HOLD_MS,
    uid: UID,
    remove: removeLeftover,
  };
  inTmpdir(dir, () => {
    // the delete is allowed here, so only the dry run can hold it back
    const dry = runLeftovers(["--keep", "x-Kep*"], deps);
    assert.deepEqual(readdirSync(dir).sort(), ["other", "x-AbC123", "x-Kep123"]);
    assert.match(dry.text, /dry run/);
    assert.match(dry.text, /would delete \(1, .*\):\n {2}.*x-AbC123 {2}\d/);
    assert.match(dry.text, /kept \(1, .*\):\n {2}.*x-Kep123 .*--keep/);
    const r = runLeftovers(["--delete", "--keep", "x-Kep*"], deps);
    assert.deepEqual(r.failed, []);
    assert.match(r.text, /^deleted \(1/m);
  });
  assert.deepEqual(readdirSync(dir).sort(), ["other", "x-Kep123"]);
});

test("a folder that changes between the list and the delete is kept as changed since listed", () => {
  const dir = realpathSync(testTempDir("temp-leftovers-"));
  mkdirSync(path.join(dir, "x-AbC123"));
  const r = inTmpdir(dir, () =>
    runLeftovers(["--delete"], {
      bases: [{ dir, kind: "test" }],
      fs: realFs,
      open: () => [],
      traces: () => [],
      prefixes: () => new Set(["x-"]),
      now: Date.now() + 3 * HOLD_MS,
      uid: UID,
      remove: (base, target, listed) => {
        writeFileSync(path.join(target, "late"), "x");
        return removeLeftover(base, target, listed);
      },
    }),
  );
  assert.equal(existsSync(path.join(dir, "x-AbC123", "late")), true);
  assert.deepEqual(r.failed, []);
  assert.match(r.text, /kept \(1, .*\):\n {2}.*x-AbC123 .*changed since listed/);
});

test("the 48 h hold reads ctime and birth time of the root and every entry, not only mtime", () => {
  const recent = NOW - 1000;
  /** @param {boolean} dir @param {{ ctimeMs?: number, birthtimeMs?: number }} [t] */
  const st = (dir, t = {}) =>
    /** @type {import("node:fs").Stats} */ (
      /** @type {unknown} */ ({
        isSymbolicLink: () => false,
        isDirectory: () => dir,
        size: 1,
        uid: UID,
        dev: 1,
        ino: 2,
        mtimeMs: OLD,
        birthtimeMs: OLD,
        ctimeMs: OLD,
        ...t,
      })
    );
  /** @type {[string, { ctimeMs?: number, birthtimeMs?: number }][]} */
  const cases = [
    ["/T/x-AbC123/f", { ctimeMs: recent }], // a nested entry: only ctime is recent
    ["/T/x-AbC123/f", { birthtimeMs: recent }], // a nested entry: only birth time is recent
    ["/T/x-AbC123", { birthtimeMs: recent }], // the root: only birth time is recent
  ];
  for (const [where, t] of cases) {
    const fs = {
      readdir: (/** @type {string} */ d) => (d === "/T/x-AbC123" ? ["f"] : []),
      lstat: (/** @type {string} */ p) => st(!p.endsWith("/f"), p === where ? t : {}),
    };
    const f = factsOf("/T", "x-AbC123", fs);
    assert.equal(f.newestChangeMs, recent, `${where} ${JSON.stringify(t)}`);
    assert.deepEqual(decide(f, ctx()), { verdict: "kept", why: "changed in the last 48 h" });
  }
});

test("a real folder with a deeply nested .git is not deleted, even with full creation proof", () => {
  const dir = realpathSync(testTempDir("temp-leftovers-"));
  mkdirSync(path.join(dir, "with-git", "a", "b", "c", ".git"), { recursive: true });
  mkdirSync(path.join(dir, "no-git", "a", "b", "c"), { recursive: true });
  const traces = ["with-git", "no-git"].map((exact) => ({
    exact,
    ts: lstatSync(path.join(dir, exact)).birthtimeMs,
    ok: true,
  }));
  const rows = planBase(dir, ctx({ kind: "private", traces, now: Date.now() + 3 * HOLD_MS }), realFs); // prettier-ignore
  assert.deepEqual(
    rows.map((r) => [path.basename(r.path), r.verdict, r.why]),
    [
      ["no-git", "delete", "made by a session"],
      ["with-git", "untraced", "a .git inside"],
    ],
  );
});
