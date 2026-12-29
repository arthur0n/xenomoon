// `issuekit attempt` / `issuekit resolve` (#114): the comment text is the `attempt` kind, long
// output is saved in the evidence folder (never pasted), a refusal writes and saves nothing. A
// fake gh answers every call; no test reaches gh or the network. Each project is a temp folder.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "../../lib/test-temp-dir.js";
import { cmdAttempt, cmdResolve } from "./issuekit-attempt.js";
import { parseObject } from "./issuekit-lib.js";
import { ATTEMPT_RE, resultOf } from "./issuekit-show.js";
import { markOf } from "../../lib/issue-texts.js";

/** @typedef {import("./issuekit-lib.js").RunResult} RunResult */
/** @typedef {{ args: string[], input?: string }} Call */

// `resolve --close` reads the install registry: none here.
process.env.XENOMOON_REGISTRY = path.join(testTempDir("attempt-reg-"), "none.json");
const ok = (/** @type {unknown} */ v) => ({ status: 0, out: JSON.stringify(v), err: "" });
const OLD =
  "<!-- issuekit:attempt n=1 result=failed -->\n## 🔁 Attempt 1 — ❌ FAILED\n**Hypothesis:** x";
const NEW = `${markOf("attempt")}\n<!-- issuekit:attempt n=2 result=partial -->\n## 🔁 Attempt 2`;

/** A fake gh: `issue view` answers the comments, a POST answers an id, `failWrites` makes the
 * POST answer HTTP 500. @param {{ comments?: string[], failWrites?: boolean }} [o] */
function fakeGh({ comments = [OLD, NEW, "a person's comment"], failWrites = false } = {}) {
  /** @type {Call[]} */
  const calls = [];
  /** @param {string[]} args @param {{ input?: string }} [opts] @returns {RunResult} */
  const gh = (args, opts) => {
    calls.push({ args, input: opts?.input });
    if (args[0] === "issue" && args[1] === "view")
      return ok({ comments: comments.map((body) => ({ body })) });
    if (args.includes("POST")) {
      if (failWrites) return { status: 1, out: "", err: "HTTP 500" };
      comments.push(String(parseObject(opts?.input ?? "{}")?.body)); // the thread grows
      return ok({ id: 901 });
    }
    return { status: 0, out: "", err: "" };
  };
  return { gh, calls };
}

/** @param {Call[]} calls */
const writes = (calls) =>
  calls.filter(
    (c) => c.args.includes("-X") || ["edit", "close", "comment"].includes(c.args[1] ?? ""),
  );
/** @param {Call[]} calls */
const posted = (calls) => {
  const b = parseObject(calls.find((c) => c.args.includes("POST"))?.input ?? "")?.body;
  return typeof b === "string" ? b : "";
};
/** @param {Call[]} calls @param {string} label */
const labelled = (calls, label) =>
  calls.some(
    (c) => c.args[1] === "edit" && c.args.includes("--add-label") && c.args.includes(label),
  );

const tmp = (/** @type {string} */ p) => testTempDir(p);
/** Put TMPDIR back as it was. Assigning undefined would store the text "undefined" (Linux CI has no TMPDIR).
 * @param {string | undefined} was */
const restoreTmpdir = (was) => {
  if (was === undefined) delete process.env.TMPDIR;
  else process.env.TMPDIR = was;
};
/** @param {string} dir */
const evidenceFiles = (dir) => {
  const d = path.join(dir, ".xenomoon", "evidence", "octo__app", "7");
  return existsSync(d) ? readdirSync(d) : [];
};
/** A source file outside the project. @param {string} text */
const source = (text) => {
  const p = path.join(tmp("attempt-src-"), "out.txt");
  writeFileSync(p, text);
  return p;
};

/** Runs a command; the printed lines, or the refusal.
 * @param {typeof cmdAttempt} cmd @param {Record<string, string | boolean>} flags
 * @param {ReturnType<typeof fakeGh>} fake @param {string} cwd @param {unknown} [json] */
function run(cmd, flags, fake, cwd, json) {
  /** @type {string[]} */
  const lines = [];
  try {
    cmd(
      ["7"],
      { repo: "octo/app", ...(json === undefined ? {} : { "from-file": "-" }), ...flags },
      {
        gh: fake.gh,
        cwd,
        now: new Date("2026-11-29T15:00:00Z"),
        log: (l) => lines.push(l),
        readInput: () => JSON.stringify(json),
      },
    );
  } catch (e) {
    return { error: /** @type {Error} */ (e).message, lines };
  }
  return { lines };
}

const fields = {
  hypothesis: "the cache is stale",
  approach: "clear it",
  touched: "a.js:1,b.js",
  conclusion: "no: still stale",
};

test("attempt: one new comment through the attempt kind, numbered after old and new attempts; readers and labels work", () => {
  const fake = fakeGh();
  const r = run(cmdAttempt, { result: "failed" }, fake, tmp("attempt-p-"), fields);
  assert.equal(r.error, undefined);
  const body = posted(fake.calls);
  assert.ok(
    body.startsWith(
      `${markOf("attempt")}\n<!-- issuekit:attempt n=3 result=failed -->\n## 🔁 Attempt 3 — ❌ FAILED\n`,
    ),
  );
  assert.match(body, /\*\*Touched:\*\* `a\.js:1`, `b\.js`/);
  assert.match(body, /\*\*Conclusion \/ DO-NOT-RETRY:\*\* no: still stale/);
  assert.ok(ATTEMPT_RE.test(body));
  assert.equal(resultOf(body), "failed");
  assert.ok(labelled(fake.calls, "issuekit:attempted"));
  assert.ok(!labelled(fake.calls, "issuekit:blocked"));
  assert.match(r.lines[0] ?? "", /logged Attempt 3 \(failed\) on #7: comment 901/);
  const blocked = fakeGh({ comments: [] });
  run(cmdAttempt, { result: "blocked" }, blocked, tmp("attempt-p-"), fields);
  assert.match(posted(blocked.calls), /n=1 result=blocked/);
  assert.ok(labelled(blocked.calls, "issuekit:blocked"));
});

test("attempt: --commands-file / --evidence-file are saved in the evidence folder, the comment carries the paths, not the content", () => {
  const fake = fakeGh();
  const dir = tmp("attempt-p-");
  const flags = {
    result: "partial",
    "commands-file": source("npm test\nCMD-OUTPUT-1"),
    "evidence-file": source("EVIDENCE-2"),
  };
  const r = run(cmdAttempt, flags, fake, dir, fields);
  assert.equal(r.error, undefined);
  const body = posted(fake.calls);
  assert.doesNotMatch(body, /CMD-OUTPUT-1|EVIDENCE-2/);
  const saved = evidenceFiles(dir).sort();
  assert.deepEqual(saved, [
    "2026-11-29T15-00-00Z-attempt-2.txt",
    "2026-11-29T15-00-00Z-attempt.txt",
  ]);
  assert.match(
    body,
    /\*\*Commands \(verbatim\):\*\* in `\.xenomoon\/evidence\/octo__app\/7\/2026-11-29T15-00-00Z-attempt\.txt`/,
  );
  assert.match(
    body,
    /\*\*Evidence \(verbatim\):\*\* in `\.xenomoon\/evidence\/octo__app\/7\/2026-11-29T15-00-00Z-attempt-2\.txt`/,
  );
  const ev = path.join(dir, ".xenomoon", "evidence", "octo__app", "7");
  assert.equal(readFileSync(path.join(ev, saved[1] ?? ""), "utf8"), "npm test\nCMD-OUTPUT-1");
});

test("attempt: inline output over its limit is refused, names the file flag, calls no gh and saves no file", () => {
  /** @type {Array<[Record<string, unknown>, Record<string, string>, RegExp]>} */
  const cases = [
    [{ commands: "x\n".repeat(30) }, { "evidence-file": source("e") }, /--commands-file/],
    [{ evidence: "y".repeat(501) }, { "commands-file": source("c") }, /--evidence-file/],
  ];
  for (const [inline, files, re] of cases) {
    const fake = fakeGh();
    const dir = tmp("attempt-p-");
    const r = run(cmdAttempt, { result: "failed", ...files }, fake, dir, { ...fields, ...inline });
    assert.match(r.error ?? "", re);
    assert.match(r.error ?? "", /Nothing was written/);
    assert.equal(fake.calls.length, 0);
    assert.equal(writes(fake.calls).length, 0);
    assert.deepEqual(evidenceFiles(dir), []);
  }
});

test("attempt: a failed write discards every file saved in that run", () => {
  const fake = fakeGh({ failWrites: true });
  const dir = tmp("attempt-p-");
  const flags = { result: "failed", "commands-file": source("c"), "evidence-file": source("e") };
  const r = run(cmdAttempt, flags, fake, dir, fields);
  assert.match(r.error ?? "", /gh failed to create a comment .*Nothing was written/);
  assert.deepEqual(evidenceFiles(dir), []);
  assert.ok(!labelled(fake.calls, "issuekit:attempted"));
});

test("attempt: bad input is refused with what to do, before any gh call", () => {
  /** @type {Array<[Record<string, string>, unknown, RegExp]>} */
  const cases = [
    [{ result: "maybe" }, fields, /--result must be one of: failed\|fixed\|partial\|blocked/],
    [
      { result: "failed" },
      { ...fields, result: "fixed" },
      /"result" is not a field you give: use only/,
    ],
    [{ result: "failed" }, { hypothesis: "h" }, /required field "conclusion" is missing: give it/],
    [
      { result: "failed", "commands-file": "-" },
      fields,
      /only one of --from-file, --commands-file, --evidence-file can read stdin/,
    ],
  ];
  for (const [flags, json, re] of cases) {
    const fake = fakeGh();
    const dir = tmp("attempt-p-");
    assert.match(run(cmdAttempt, flags, fake, dir, json).error ?? "", re);
    assert.equal(fake.calls.length, 0);
    assert.deepEqual(evidenceFiles(dir), []);
  }
});

test("resolve: a FIXED attempt with the root cause and the fix, then the label and the close", () => {
  const fake = fakeGh({ comments: [] });
  const r = run(
    cmdResolve,
    { cause: "the key was read before load", fix: "load first", close: true },
    fake,
    tmp("attempt-p-"),
  );
  assert.equal(r.error, undefined);
  const body = posted(fake.calls);
  assert.match(body, /<!-- issuekit:attempt n=1 result=fixed -->\n## 🔁 Attempt 1 — ✅ FIXED/);
  assert.match(body, /\*\*Approach:\*\* load first/);
  assert.match(
    body,
    /\*\*Conclusion \/ DO-NOT-RETRY:\*\* ROOT CAUSE \(verified\): the key was read before load/,
  );
  assert.ok(labelled(fake.calls, "issuekit:resolved"));
  assert.ok(fake.calls.some((c) => c.args[1] === "close"));
  assert.match(r.lines[0] ?? "", /resolved #7 \(Attempt 1, label issuekit:resolved, closed\)/);
});

test("resolve: a cause over the conclusion limit is refused; nothing written, labelled or closed", () => {
  const fake = fakeGh();
  const r = run(cmdResolve, { cause: "c".repeat(300), close: true }, fake, tmp("attempt-p-"));
  assert.match(r.error ?? "", /resolve #7: .*"conclusion".*Nothing was written/);
  assert.equal(fake.calls.length, 0);
  assert.match(
    run(cmdResolve, {}, fakeGh(), tmp("attempt-p-")).error ?? "",
    /resolve needs --cause/,
  );
});

test("attempt: the number follows old-shape and new-shape attempts, and the attempts this command wrote", () => {
  const fake = fakeGh({ comments: [OLD, "a person's comment", NEW] });
  const dir = tmp("attempt-p-");
  run(cmdAttempt, { result: "failed" }, fake, dir, fields);
  const second = run(cmdAttempt, { result: "partial" }, fake, dir, fields);
  assert.match(second.lines[0] ?? "", /logged Attempt 4 \(partial\) on #7/);
  assert.match(
    fake.calls.filter((c) => c.args.includes("POST")).at(-1)?.input ?? "",
    /n=4 result=partial/,
  );
  const lone = fakeGh({
    comments: ["<!-- issuekit:attempt n=9 result=fixed -->\nold shape alone"],
  });
  assert.match(
    run(cmdAttempt, { result: "failed" }, lone, dir, fields).lines[0] ?? "",
    /Attempt 2 /,
  );
});

test("resolve --close: comment, then label, then close, in that order; a failed comment write means no label call and no close call", () => {
  const fake = fakeGh({ comments: [] });
  run(cmdResolve, { cause: "c", fix: "f", close: true }, fake, tmp("attempt-p-"));
  const at = (/** @type {(c: Call) => boolean} */ f) => fake.calls.findIndex(f);
  const comment = at((c) => c.args.includes("POST"));
  const label = at((c) => c.args[1] === "edit");
  const close = at((c) => c.args[1] === "close");
  assert.ok(comment >= 0 && comment < label && label < close, `${comment} ${label} ${close}`);
  const broken = fakeGh({ comments: [], failWrites: true });
  const r = run(cmdResolve, { cause: "c", close: true }, broken, tmp("attempt-p-"));
  assert.match(r.error ?? "", /resolve #7: gh failed to create a comment .*Nothing was written/);
  assert.deepEqual(r.lines, []);
  assert.equal(broken.calls.filter((c) => c.args[1] === "edit" || c.args[1] === "close").length, 0);
});

test("attempt: both `commands` and --commands-file are refused with nothing saved and no write", () => {
  // FINDING if this fails: the command would write a comment that carries both.
  const fake = fakeGh();
  const dir = tmp("attempt-p-");
  const r = run(
    cmdAttempt,
    { result: "failed", "commands-file": source("long output") },
    fake,
    dir,
    { ...fields, commands: "npm test" },
  );
  assert.ok(r.error, "refused");
  assert.deepEqual(evidenceFiles(dir), []);
  assert.equal(writes(fake.calls).length, 0);
  assert.equal(fake.calls.length, 0);
});

test("attempt and resolve: --from-file - reads stdin exactly once; commands-file - and from-file - together are refused", () => {
  const fake = fakeGh({ comments: [] });
  /** @type {string[]} */
  const reads = [];
  /** @type {import("./issuekit-attempt.js").AttemptDeps} */
  const deps = {
    gh: fake.gh,
    cwd: tmp("attempt-p-"),
    log: () => {},
    readInput: (s) => {
      reads.push(s);
      return JSON.stringify(fields);
    },
  };
  cmdAttempt(["7"], { result: "failed", repo: "octo/app", "from-file": "-" }, deps);
  assert.deepEqual(reads, ["-"]);
  cmdResolve(["7"], { cause: "c", repo: "octo/app", "from-file": "-" }, deps);
  assert.deepEqual(reads, ["-", "-"]);
  const before = fake.calls.length;
  assert.throws(() => {
    cmdAttempt(
      ["7"],
      { result: "failed", repo: "octo/app", "from-file": "-", "commands-file": "-" },
      deps,
    );
  }, /only one of --from-file, --commands-file, --evidence-file can read stdin/);
  // the refusal comes after the fields were read, but before any gh call
  assert.equal(fake.calls.length, before);
});

// ── fix round 1 (#114) ─────────────────────────────────────────────────────────────────────

test("attempt: the count ignores a kept original that quotes an attempt marker and an inline marker", () => {
  const quoted = `${markOf("original")}\nkept:\n\n> <!-- issuekit:attempt n=99 result=fixed -->`;
  const inline = "I saw <!-- issuekit:attempt n=50 result=fixed --> somewhere";
  const fake = fakeGh({ comments: [OLD, quoted, inline, NEW] });
  const r = run(cmdAttempt, { result: "failed" }, fake, tmp("attempt-p-"), fields);
  assert.match(r.lines[0] ?? "", /logged Attempt 3 \(failed\) on #7/);
});

test("attempt: a temp copy made for --commands-file - / --evidence-file - is removed on success, on a failed save and on a failed write", () => {
  const temp = tmp("attempt-tmpdir-");
  const was = process.env.TMPDIR;
  /** @param {string} text @param {{ failWrites?: boolean }} o @param {string} flag */
  const once = (text, o, flag) => {
    const fake = fakeGh({ comments: [], ...o });
    const dir = tmp("attempt-p-");
    process.env.TMPDIR = temp;
    try {
      cmdAttempt(
        ["7"],
        { result: "failed", repo: "octo/app", [flag]: "-", hypothesis: "h", conclusion: "c" },
        { gh: fake.gh, cwd: dir, log: () => {}, readInput: () => text },
      );
      return { error: undefined, dir, fake };
    } catch (e) {
      return { error: /** @type {Error} */ (e).message, dir, fake };
    } finally {
      restoreTmpdir(was);
    }
  };
  for (const flag of ["commands-file", "evidence-file"]) {
    const good = once("out\n", {}, flag);
    assert.equal(good.error, undefined, flag);
    assert.equal(evidenceFiles(good.dir).length, 1, `${flag}: saved in the evidence folder`);
    assert.deepEqual(readdirSync(temp), [], `${flag}: success leaves no temp file`);
    const bin = once("a\u0000b", {}, flag);
    assert.match(String(bin.error), /not text/, flag);
    assert.equal(writes(bin.fake.calls).length, 0, `${flag}: no write`);
    assert.deepEqual(readdirSync(temp), [], `${flag}: a failed save leaves no temp file`);
    const down = once("out\n", { failWrites: true }, flag);
    assert.match(String(down.error), /gh failed/, flag);
    assert.deepEqual(evidenceFiles(down.dir), [], `${flag}: the saved file is discarded`);
    assert.deepEqual(readdirSync(temp), [], `${flag}: a failed write leaves no temp file`);
  }
});

// ── fix round 2 (#114): no temp copy and no folder outlives a refused run ────────────────────

test("attempt: a temp copy whose write creates the file and then throws (disk full) is removed", () => {
  const temp = tmp("attempt-tmpdir-");
  const was = process.env.TMPDIR;
  /** @param {Record<string, string>} flags @param {number} failAt */
  const once = (flags, failAt) => {
    const fake = fakeGh({ comments: [] });
    let n = 0;
    const cwd = tmp("attempt-p-");
    process.env.TMPDIR = temp;
    try {
      cmdAttempt(
        ["7"],
        { result: "failed", repo: "octo/app", hypothesis: "h", conclusion: "c", ...flags },
        {
          gh: fake.gh,
          cwd,
          log: () => {},
          readInput: () => "out\n",
          writeTemp: (file, body) => {
            writeFileSync(file, body.slice(0, 1));
            if (++n === failAt) throw new Error("ENOSPC: no space left on device");
            writeFileSync(file, body);
          },
        },
      );
      return { error: undefined, fake };
    } catch (e) {
      return { error: /** @type {Error} */ (e).message, fake };
    } finally {
      restoreTmpdir(was);
    }
  };
  for (const flag of ["commands-file", "evidence-file"]) {
    const r = once({ [flag]: "-" }, 1);
    assert.match(String(r.error), /ENOSPC/, flag);
    assert.deepEqual(writes(r.fake.calls), [], `${flag}: no gh write`);
    assert.deepEqual(readdirSync(temp), [], `${flag}: the half-written temp copy is removed`);
  }
});

test("attempt: a refused run in a fresh project leaves no .xenomoon folder at all", () => {
  for (const [why, o, evidence] of /** @type {const} */ ([
    ["a refused second file", {}, "a\u0000b"],
    ["a failed write", { failWrites: true }, "e"],
  ])) {
    const fake = fakeGh(o);
    const dir = tmp("attempt-p-");
    const flags = {
      result: "failed",
      "commands-file": source("c"),
      "evidence-file": source(evidence),
    };
    const r = run(cmdAttempt, flags, fake, dir, fields);
    assert.match(r.error ?? "", /Nothing was written/, why);
    const tried = fake.calls.some((c) => c.args.includes("POST"));
    assert.equal(tried, "failWrites" in o, `${why}: a POST only when the write itself fails`);
    assert.ok(!labelled(fake.calls, "issuekit:attempted"), `${why}: no label`);
    assert.equal(existsSync(path.join(dir, ".xenomoon")), false, `${why}: no folder left`);
  }
});

test("attempt: a refused run keeps another issue's evidence folder and file; only its own new empty folders go", () => {
  const dir = tmp("attempt-p-");
  const other = path.join(dir, ".xenomoon", "evidence", "octo__app", "6");
  mkdirSync(other, { recursive: true });
  writeFileSync(path.join(other, "kept.txt"), "kept");
  const fake = fakeGh({ failWrites: true });
  const flags = { result: "failed", "commands-file": source("c"), "evidence-file": source("e") };
  const r = run(cmdAttempt, flags, fake, dir, fields);
  assert.match(r.error ?? "", /Nothing was written/);
  assert.equal(readFileSync(path.join(other, "kept.txt"), "utf8"), "kept");
  assert.deepEqual(readdirSync(path.join(dir, ".xenomoon", "evidence", "octo__app")), ["6"]);
});
