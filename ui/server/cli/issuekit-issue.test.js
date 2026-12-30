// issuekit new / patch / close (#114 delivery c): fields in, no free-text door. A fake gh answers
// every call; no test reaches gh or the network. The cwd is a temp folder.
import { test } from "node:test";
import assert from "node:assert/strict";
import { testTempDir } from "../../lib/test-temp-dir.js";
import { cmdNew, cmdPatch, cmdClose } from "./issuekit-issue.js";
import { renderRecord } from "../../lib/issue-kinds.js";

/** @typedef {import("./issuekit-lib.js").RunResult} RunResult */
/** @typedef {{ args: string[], input?: string }} Call */

/** A fake gh: `search` answers `dups`, everything else succeeds. @param {unknown[]} [dups] */
function fakeGh(dups = []) {
  /** @type {Call[]} */
  const calls = [];
  /** @param {string[]} args @param {{ input?: string }} [opts] @returns {RunResult} */
  const gh = (args, opts) => {
    calls.push({ args, input: opts?.input });
    if (args[0] === "search") return { status: 0, out: JSON.stringify(dups), err: "" };
    if (args[1] === "create")
      return { status: 0, out: "https://github.com/octo/app/issues/9", err: "" };
    return { status: 0, out: "", err: "" };
  };
  return { gh, calls };
}

/** @param {Call[]} calls */
const writes = (calls) => calls.filter((c) => c.args[0] === "issue");

const cwd = testTempDir("issuekit-issue-");
process.env.XENOMOON_REGISTRY = `${cwd}/no-registry.json`; // `close` reads the install registry
const fields = {
  whatHappened: "the stats page is blank",
  steps: ["finish a session", "open Stats"],
};

/** Runs `fn` with the fake; the printed lines, the exit code, or the refusal.
 * @param {(deps: import("./issuekit-issue.js").IssueDeps) => void} fn
 * @param {ReturnType<typeof fakeGh>} fake @param {string} [input]
 * @param {Record<string, string | undefined>} [env] the shell's variables: none, outside a project session */
function run(fn, fake, input = JSON.stringify(fields), env = {}) {
  /** @type {string[]} */
  const lines = [];
  /** @type {number | null} */
  let code = null;
  try {
    fn({
      gh: fake.gh,
      cwd,
      log: (l) => lines.push(l),
      readInput: () => input,
      env,
      exit: (c) => {
        code = c;
      },
    });
  } catch (e) {
    return { lines, code, error: /** @type {Error} */ (e).message };
  }
  return { lines, code, error: null };
}

const NEW = { title: "Stats page blank", "from-file": "-", repo: "octo/app" };

test("new: the body is the intake text built from the fields, sent on stdin; the result printed as before", () => {
  const fake = fakeGh();
  const r = run((d) => {
    cmdNew([], { ...NEW, label: "bug,feedback" }, d);
  }, fake);
  assert.equal(r.error, null);
  assert.deepEqual(r.lines, ["created: https://github.com/octo/app/issues/9"]);
  const [create] = writes(fake.calls);
  assert.deepEqual(create?.args, [
    "issue",
    "create",
    "-R",
    "octo/app",
    "--title",
    "Stats page blank",
    "--body-file",
    "-",
    "--label",
    "bug",
    "--label",
    "feedback",
  ]);
  assert.equal(create?.input, renderRecord("intake", fields, { issue: 1 }));
  assert.equal(fake.calls[0]?.args[0], "search", "the duplicate check runs first");
});

test("new: --body-file and --symptom-file are refused, naming --from-file and the intake fields; nothing reaches gh", () => {
  for (const flag of ["body-file", "symptom-file"]) {
    const fake = fakeGh();
    const r = run((d) => {
      cmdNew([], { ...NEW, [flag]: "x.md" }, d);
    }, fake);
    assert.match(r.error ?? "", new RegExp(`--${flag} is closed: .*--from-file`));
    assert.match(r.error ?? "", /Fields of intake: .*whatHappened/);
    assert.match(r.error ?? "", /Nothing was created/);
    assert.equal(fake.calls.length, 0);
  }
});

test("new: fields the intake kind refuses create nothing and list the fields", () => {
  /** @type {Array<[string, RegExp]>} */
  const cases = [
    [JSON.stringify({ expected: "x" }), /the required field "whatHappened" is missing/],
    [JSON.stringify({ whatHappened: "x", extra: "y" }), /"extra" is not a field of intake/],
    [JSON.stringify({ whatHappened: "a".repeat(501) }), /over the limit of 500/],
    ["not json", /is not a JSON object/],
  ];
  for (const [input, rx] of cases) {
    const fake = fakeGh();
    const r = run(
      (d) => {
        cmdNew([], NEW, d);
      },
      fake,
      input,
    );
    assert.match(r.error ?? "", rx, input);
    assert.match(r.error ?? "", /Nothing was created\. Fields of intake: /);
    assert.equal(fake.calls.length, 0);
  }
  const fake = fakeGh();
  const r = run((d) => {
    cmdNew([], { title: "t", repo: "octo/app" }, d);
  }, fake);
  assert.match(r.error ?? "", /--from-file is missing/);
  assert.equal(fake.calls.length, 0);
});

test("new: a title over one line of 120 characters is refused; 120 is taken", () => {
  for (const title of ["a".repeat(121), "one\ntwo"]) {
    const fake = fakeGh();
    const r = run((d) => {
      cmdNew([], { ...NEW, title }, d);
    }, fake);
    assert.match(r.error ?? "", /title .*(over the limit of 120|more than one line)/);
    assert.equal(fake.calls.length, 0);
  }
  const fake = fakeGh();
  assert.equal(
    run((d) => {
      cmdNew([], { ...NEW, title: "é".repeat(120) }, d);
    }, fake).error,
    null,
  );
  assert.equal(writes(fake.calls).length, 1);
});

test("new: an open issue with the title stops it with exit 2 unless --force", () => {
  const dups = [{ number: 3, title: "Stats page blank", url: "https://x/3" }];
  const fake = fakeGh(dups);
  const r = run((d) => {
    cmdNew([], NEW, d);
  }, fake);
  assert.equal(r.code, 2);
  assert.deepEqual(r.lines, [
    "Possible duplicate open issue(s) — pass --force to create anyway:",
    "  #3 Stats page blank\n    https://x/3",
  ]);
  assert.equal(writes(fake.calls).length, 0);
  const forced = fakeGh(dups);
  run((d) => {
    cmdNew([], { ...NEW, force: true }, d);
  }, forced);
  assert.equal(writes(forced.calls).length, 1);
});

test("patch: --body-file is refused naming record contract and record prd; nothing reaches gh", () => {
  const fake = fakeGh();
  const r = run((d) => {
    cmdPatch("7", { "body-file": "-", repo: "octo/app" }, d);
  }, fake);
  assert.match(r.error ?? "", /--body-file is closed/);
  assert.match(r.error ?? "", /issuekit record 7 --kind contract/);
  assert.match(r.error ?? "", /issuekit record 7 --kind prd/);
  assert.equal(fake.calls.length, 0);
});

test("patch: title and labels work as before; a title over 120 is refused", () => {
  const fake = fakeGh();
  const flags = { title: "New", "add-label": "a,b", "remove-label": "c", repo: "octo/app" };
  const r = run((d) => {
    cmdPatch("7", flags, d);
  }, fake);
  assert.deepEqual(r.lines, ["patched ✓ #7"]);
  assert.deepEqual(fake.calls[0]?.args, [
    "issue",
    "edit",
    "7",
    "-R",
    "octo/app",
    "--title",
    "New",
    "--add-label",
    "a",
    "--add-label",
    "b",
    "--remove-label",
    "c",
  ]);
  const long = fakeGh();
  const bad = run((d) => {
    cmdPatch("7", { title: "a".repeat(121), repo: "octo/app" }, d);
  }, long);
  assert.match(bad.error ?? "", /over the limit of 120: shorten it\. Nothing was changed/);
  assert.equal(long.calls.length, 0);
  const none = fakeGh();
  assert.match(
    run((d) => {
      cmdPatch("7", { repo: "octo/app" }, d);
    }, none).error ?? "",
    /at least one/,
  );
  assert.equal(none.calls.length, 0);
});

test("close: --comment is refused naming record proof and resolve; nothing reaches gh", () => {
  const fake = fakeGh();
  const r = run((d) => {
    cmdClose("7", { comment: "done", repo: "octo/app" }, d);
  }, fake);
  assert.match(r.error ?? "", /--comment is closed/);
  assert.match(r.error ?? "", /issuekit record 7 --kind proof/);
  assert.match(r.error ?? "", /issuekit resolve 7/);
  assert.equal(fake.calls.length, 0);
});

test("close: plain, or with --reason completed|not planned; another reason is refused", () => {
  const plain = fakeGh();
  assert.deepEqual(
    run((d) => {
      cmdClose("7", { repo: "octo/app" }, d);
    }, plain).lines,
    ["closed ✓ #7"],
  );
  assert.deepEqual(plain.calls[0]?.args, ["issue", "close", "7", "-R", "octo/app"]);
  const why = fakeGh();
  run((d) => {
    cmdClose("7", { reason: "not planned", repo: "octo/app" }, d);
  }, why);
  assert.deepEqual(why.calls[0]?.args.slice(-2), ["--reason", "not planned"]);
  const bad = fakeGh();
  const r = run((d) => {
    cmdClose("7", { reason: "duplicate", repo: "octo/app" }, d);
  }, bad);
  assert.match(r.error ?? "", /--reason "duplicate" is not one of "completed", "not planned"/);
  assert.equal(bad.calls.length, 0);
});

// ── delivery c: hunting what the tests above miss ─────────────────────────────────────────────

/** `new` with `input` as the --from-file text; the refusal, the calls and the created count.
 * @param {string} input @param {Record<string, string | boolean>} [flags] */
function tryNew(input, flags = {}) {
  const fake = fakeGh();
  const r = run(
    (d) => {
      cmdNew([], { ...NEW, ...flags }, d);
    },
    fake,
    input,
  );
  return { ...r, fake };
}

test("new: every field over its intake limit, an unknown field, no whatHappened, a non-object file: refused, zero gh calls", () => {
  /** @type {Array<[string, unknown, RegExp]>} */
  const over = [
    ["expected", "e".repeat(301), /"expected" is 301 characters long, over the limit of 300/],
    ["area", "a".repeat(151), /"area" is 151 characters long, over the limit of 150/],
    ["env", "v".repeat(151), /"env" is 151 characters long, over the limit of 150/],
    ["whatHappened", "a\nb\nc\nd", /"whatHappened" is 4 lines long, over the limit of 3/],
    ["steps", ["1", "2", "3", "4", "5", "6", "7"], /"steps" is 7 lines long, over the limit of 6/],
    ["steps", "one", /"steps" must be a list/],
    ["bogus", "x", /"bogus" is not a field of intake/],
  ];
  for (const [name, value, rx] of over) {
    const r = tryNew(JSON.stringify({ ...fields, [name]: value }));
    assert.match(r.error ?? "", rx, name);
    assert.match(r.error ?? "", /Nothing was created/);
    assert.equal(r.fake.calls.length, 0, name);
  }
  for (const input of [JSON.stringify({ expected: "x" }), "[]", "null", '"text"', "5", ""]) {
    const r = tryNew(input);
    assert.match(r.error ?? "", /Nothing was created/, input);
    assert.equal(r.fake.calls.length, 0, input);
  }
  const noFile = tryNew("{}", { "from-file": true });
  assert.match(noFile.error ?? "", /--from-file is missing/);
  assert.equal(noFile.fake.calls.length, 0);
});

test("new: a title of 121 characters (emoji count once) or two lines is refused before gh; 120 emoji pass", () => {
  for (const title of ["😀".repeat(121), "a\nb", "a\r\nb"]) {
    const r = tryNew(JSON.stringify(fields), { title });
    assert.match(r.error ?? "", /Nothing was created/, JSON.stringify(title));
    assert.equal(r.fake.calls.length, 0);
  }
  const ok = tryNew(JSON.stringify(fields), { title: "😀".repeat(120) });
  assert.equal(ok.error, null);
  assert.equal(writes(ok.fake.calls).length, 1);
});

test("new: a valid file makes ONE issue create, the body on stdin ends with the intake mark, labels are trimmed", () => {
  const r = tryNew(JSON.stringify(fields), { label: "bug, feedback" });
  assert.equal(r.error, null);
  const creates = r.fake.calls.filter((c) => c.args[1] === "create");
  assert.equal(creates.length, 1);
  assert.ok(creates[0]?.input?.endsWith("<!-- issuekit:record kind=intake -->"));
  assert.deepEqual(creates[0]?.args.slice(-4), ["--label", "bug", "--label", "feedback"]);
  assert.equal(
    r.fake.calls.filter((c) => c.args[0] === "issue").length,
    1,
    "nothing else is written",
  );
});

test("new: the duplicate stop comes before the create (a search first, no create); --force still searches, then creates once", () => {
  const dups = [{ number: 3, title: "Stats page blank", url: "https://x/3" }];
  const stopped = fakeGh(dups);
  run((d) => {
    cmdNew([], NEW, d);
  }, stopped);
  assert.deepEqual(
    stopped.calls.map((c) => c.args[0]),
    ["search"],
  );
  const forced = fakeGh(dups);
  run((d) => {
    cmdNew([], { ...NEW, force: true }, d);
  }, forced);
  assert.deepEqual(
    forced.calls.map((c) => c.args[0]),
    ["search", "issue"],
  );
});

test("new: a refused field set never reaches the duplicate search (zero gh calls, even with --force)", () => {
  const r = tryNew("{}", { force: true });
  assert.match(r.error ?? "", /whatHappened/);
  assert.equal(r.fake.calls.length, 0);
});

test("new: a title of only spaces is not a title", () => {
  const r = tryNew(JSON.stringify(fields), { title: "   " });
  assert.notEqual(r.error, null, "an issue must not be created with a blank title");
  assert.equal(writes(r.fake.calls).length, 0);
});

test("patch: every refused flag makes zero gh calls and names the replacement command", () => {
  const fake = fakeGh();
  const body = run((d) => {
    cmdPatch("7", { title: "T", "body-file": "x.md", repo: "octo/app" }, d);
  }, fake);
  assert.match(body.error ?? "", /issuekit record 7 --kind contract/);
  const bare = run((d) => {
    cmdPatch("7", { title: "T", "body-file": true, repo: "octo/app" }, d);
  }, fake);
  assert.match(bare.error ?? "", /issuekit record 7 --kind prd/);
  const noNum = run((d) => {
    cmdPatch("", { title: "T", repo: "octo/app" }, d);
  }, fake);
  assert.match(noNum.error ?? "", /needs an issue number/);
  const multi = run((d) => {
    cmdPatch("7", { title: "a\nb", repo: "octo/app" }, d);
  }, fake);
  assert.match(multi.error ?? "", /more than one line: write it on one line\. Nothing was changed/);
  assert.equal(fake.calls.length, 0);
});

test("patch: label-only and title-only calls are the argument lists issuekit made before", () => {
  // HEAD (git show HEAD:ui/server/cli/issuekit.js): ["issue","edit",N,"-R",repo, then "--title" T, then
  // one "--add-label" / "--remove-label" per trimmed, non-empty name], gh called with {}.
  const labels = fakeGh();
  run((d) => {
    cmdPatch("7", { "add-label": "a, b,,", "remove-label": "c", repo: "octo/app" }, d);
  }, labels);
  assert.deepEqual(labels.calls[0]?.args, [
    "issue",
    "edit",
    "7",
    "-R",
    "octo/app",
    "--add-label",
    "a",
    "--add-label",
    "b",
    "--remove-label",
    "c",
  ]);
  const title = fakeGh();
  run((d) => {
    cmdPatch(7, { title: "New title", repo: "octo/app" }, d);
  }, title);
  assert.deepEqual(title.calls[0]?.args, [
    "issue",
    "edit",
    "7",
    "-R",
    "octo/app",
    "--title",
    "New title",
  ]);
  assert.equal(title.calls[0]?.input, undefined, "no stdin, as before");
});

test("patch: a flag with no usable value changes nothing and calls no gh", () => {
  for (const flags of [{}, { "add-label": "," }, { title: "" }, { "add-label": true }]) {
    const fake = fakeGh();
    const r = run((d) => {
      cmdPatch("7", { ...flags, repo: "octo/app" }, d);
    }, fake);
    assert.match(
      r.error ?? "",
      /at least one of --title --add-label --remove-label/,
      JSON.stringify(flags),
    );
    assert.equal(fake.calls.length, 0);
  }
});

test("close: --comment in any form is refused naming the replacements; zero gh calls", () => {
  for (const comment of ["done", "", true]) {
    const fake = fakeGh();
    const r = run((d) => {
      cmdClose("7", { comment, repo: "octo/app" }, d);
    }, fake);
    assert.match(
      r.error ?? "",
      /--comment is closed; nothing was closed.*record 7 --kind proof.*resolve 7/s,
    );
    assert.equal(fake.calls.length, 0, JSON.stringify(comment));
  }
  const noNum = fakeGh();
  assert.match(
    run((d) => {
      cmdClose("", { repo: "octo/app" }, d);
    }, noNum).error ?? "",
    /needs an issue number/,
  );
  assert.equal(noNum.calls.length, 0);
});

test("close: a plain close and a --reason close make the calls they made before (--reason is gh's own flag)", () => {
  // HEAD: ["issue","close",N,"-R",repo] (+ "--comment" C, now closed); nothing else.
  for (const reason of ["completed", "not planned"]) {
    const fake = fakeGh();
    run((d) => {
      cmdClose(7, { reason, repo: "octo/app" }, d);
    }, fake);
    assert.deepEqual(fake.calls[0]?.args, [
      "issue",
      "close",
      "7",
      "-R",
      "octo/app",
      "--reason",
      reason,
    ]);
  }
  const empty = fakeGh();
  const r = run((d) => {
    cmdClose("7", { reason: true, repo: "octo/app" }, d);
  }, empty);
  assert.match(r.error ?? "", /--reason "true" is not one of/);
  assert.equal(empty.calls.length, 0);
});
