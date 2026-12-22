// issuekit commit --force --reason (#114 delivery c): the reason of an override is one line of
// at most 300 characters. A fake gh records every call; nothing reaches gh or the network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  recordOverrideOrRefuse,
  REASON_MAX,
  withSubjectIssue,
  gatePayload,
  commitMessage,
  commitArgs,
  assertSameRepo,
  cmdCommit,
} from "./issuekit-commit.js";
import { run } from "./issuekit-lib.js";

/** @typedef {import("./issuekit-lib.js").RunResult} RunResult */

/** @param {string | null} [body] the issue body `issue view` prints (none: empty output, as before;
 * null: the fetch fails, exit 1) */
function fakeGh(body) {
  /** @type {string[][]} */
  const calls = [];
  /** @param {string[]} args @returns {RunResult} */
  const gh = (args) => {
    calls.push(args);
    const labels = ["committed", "fixed-pending-deploy", "needs-deploy"].map((name) => ({ name }));
    if (args[0] === "issue" && args[1] === "view" && body === null)
      return { status: 1, out: "", err: "gh: not found" };
    if (args[0] === "issue" && args[1] === "view" && body !== undefined)
      return { status: 0, out: JSON.stringify({ body }), err: "" };
    return { status: 0, out: args[0] === "label" ? JSON.stringify(labels) : "", err: "" };
  };
  return { gh, calls };
}

/** @param {string} reason @param {ReturnType<typeof fakeGh>} fake */
const override = (reason, fake) => {
  recordOverrideOrRefuse("octo/app", "7", { force: true, reason }, "ask", "no QA", fake.gh);
};

test("commit override: a reason over one line of 300 characters is refused; nothing is posted", () => {
  assert.equal(REASON_MAX, 300);
  for (const reason of ["a".repeat(301), "Arthur decided\nbecause"]) {
    const fake = fakeGh();
    assert.throws(() => {
      override(reason, fake);
    }, /over the limit of one line of 300 characters: shorten it .*Nothing was posted or committed/);
    assert.equal(fake.calls.length, 0);
  }
});

test("commit override: 301 characters and a trailing or CRLF line end are refused; nothing is posted", () => {
  for (const reason of ["é".repeat(301), "a\n", "a\r\nb"]) {
    const fake = fakeGh();
    assert.throws(() => {
      override(reason, fake);
    }, /Nothing was posted or committed/);
    assert.equal(fake.calls.length, 0, JSON.stringify(reason));
  }
});

test("commit override: no reason (empty, missing, a bare flag) is refused with the 'human decides' message; nothing is posted", () => {
  for (const reason of /** @type {Array<string | boolean | undefined>} */ (["", true, undefined])) {
    const fake = fakeGh();
    assert.throws(() => {
      recordOverrideOrRefuse("octo/app", "7", { force: true, reason }, "ask", "no QA", fake.gh);
    }, /A human decides this one/);
    assert.equal(fake.calls.length, 0);
  }
});

test("commit override: a reason of only spaces is no reason; nothing is posted", () => {
  for (const reason of [" ", "   ", "\t "]) {
    const fake = fakeGh();
    assert.throws(() => {
      override(reason, fake);
    }, /A human decides this one.*\n.*a reason is required.*Nothing was posted or committed/s);
    assert.equal(fake.calls.length, 0, JSON.stringify(reason));
  }
});

test("commit override: a CR anywhere, a trailing one too, is more than one line; nothing is posted", () => {
  for (const reason of ["a\r", "a\rb", "\ra", "a \r "]) {
    const fake = fakeGh();
    assert.throws(() => {
      override(reason, fake);
    }, /the --reason is more than one line.*Nothing was posted or committed/);
    assert.equal(fake.calls.length, 0, JSON.stringify(reason));
  }
});

test("commit override: the limit counts the trimmed reason; spaces around it are not posted", () => {
  const fake = fakeGh();
  override(`  ${"é".repeat(300)}  `, fake);
  assert.equal(fake.calls.length, 1);
  assert.ok(fake.calls[0]?.[6]?.includes(`**Reason given:** ${"é".repeat(300)}\n`));
  const fake2 = fakeGh();
  assert.throws(() => {
    override(` ${"é".repeat(301)} `, fake2);
  }, /301 characters long/);
  assert.equal(fake2.calls.length, 0);
});

test("commit override: a reason of 300 characters posts the same comment as before", () => {
  const fake = fakeGh();
  const reason = "é".repeat(300);
  override(reason, fake);
  assert.equal(fake.calls.length, 1);
  assert.deepEqual(fake.calls[0]?.slice(0, 6), [
    "issue",
    "comment",
    "7",
    "-R",
    "octo/app",
    "--body",
  ]);
  assert.equal(
    fake.calls[0]?.[6],
    `## ⚠️ COMMIT GATE OVERRIDDEN\n\n**Gate said:** ask — no QA\n**Reason given:** ${reason}\n\n*issuekit commit --force*`,
  );
});

// #5: the issue reference counts only in the subject; the gate gets the number in the payload.
test("commit message: a subject without (#N) gets it at the end of the subject; the body is kept", () => {
  const body = "\n\nWhy: the body\nsecond line (no ref)\n";
  assert.equal(withSubjectIssue(`fix: a thing${body}`, "5"), `fix: a thing (#5)${body}`);
});

test("commit message: (#N) in the subject is kept as is; (#N) only in the body still adds it to the subject", () => {
  const inSubject = "fix: a thing (#5)\n\nbody";
  assert.equal(withSubjectIssue(inSubject, "5"), inSubject);
  assert.equal(withSubjectIssue("fix: a thing\n\nsee (#5)", "5"), "fix: a thing (#5)\n\nsee (#5)");
});

test("commit message: a one-line message ends with (#N); a CRLF subject gets it at the end of its text", () => {
  assert.equal(withSubjectIssue("fix: a thing", "5"), "fix: a thing (#5)");
  assert.equal(withSubjectIssue("fix: a thing\r\n\r\nbody", "5"), "fix: a thing (#5)\n\r\nbody");
});

test("gate payload: carries xenomoon_issue as a number next to tool_input and cwd", () => {
  assert.deepEqual(gatePayload("git commit -m x", "5", "/repo"), {
    tool_input: { command: "git commit -m x" },
    cwd: "/repo",
    xenomoon_issue: 5,
  });
});

test("gate payload: a subject with a quote and a body still reaches the gate as #5", () => {
  const full = withSubjectIssue('fix: say "hi"\n\nbody line', "5");
  assert.equal(full.split("\n")[0], 'fix: say "hi" (#5)');
  const command = `git commit -m ${JSON.stringify(full)}`;
  /** @type {unknown} */
  const raw = JSON.parse(JSON.stringify(gatePayload(command, "5", "/r")));
  assert.equal(/** @type {{ xenomoon_issue?: unknown }} */ (raw).xenomoon_issue, 5);
});

// #5 fix round 1: only the subject counts, and git's cleanup cannot drop it.
test("commit message: a different (#M) in the body is allowed; in the subject it is refused", () => {
  assert.equal(
    commitMessage("fix: change (#42)\n\nrelated (#99)", "42"),
    "fix: change (#42)\n\nrelated (#99)",
  );
  assert.throws(() => commitMessage("fix: change (#99)\n\nbody", "42"), /subject cites \(#99\)/);
});

test("commit message: leading blank lines are removed, so the first text line is the subject", () => {
  assert.equal(commitMessage("\n  \r\n\nfix: a thing\n\nbody", "5"), "fix: a thing (#5)\n\nbody");
  assert.throws(() => commitMessage("\n\nfix: (#9)\n\nbody", "5"), /subject cites \(#9\)/);
});

test("commit message: a subject starting with # is refused and the message says why", () => {
  assert.throws(() => commitMessage("#5 fix a thing\n\nbody", "5"), /starts with "#".*comment/);
  assert.throws(() => commitMessage("\n# fix", "5"), /starts with "#"/);
});

test("commit argv: the commit runs with an explicit --cleanup=whitespace before -m", () => {
  assert.deepEqual(commitArgs("fix: x (#5)"), [
    "commit",
    "--cleanup=whitespace",
    "-m",
    "fix: x (#5)",
  ]);
});

// Same-repo check (#77, #136): the gate and the labels must read one repo. cmdCommit runs the check
// before anything else, so these calls pass a non-numeric issue number: a refusal by the check
// shows its own message; one that passed the check stops at "needs an issue number", with no git
// or gh call made. The folder lookup is injected; the cwd is an empty temp dir so no real
// `.issuekit.json` (and no gh identity switch) is read.
/** @param {() => void} fn */
function inEmptyDir(fn) {
  const before = process.cwd();
  const dir = mkdtempSync(path.join(tmpdir(), "issuekit-commit-"));
  process.chdir(dir);
  try {
    fn();
  } finally {
    process.chdir(before);
    rmSync(dir, { recursive: true, force: true });
  }
}

test("commit repo check: target owner/B from a checkout of owner/A is refused naming both; no lookup past the check", () => {
  inEmptyDir(() => {
    let looked = 0;
    const lookup = () => {
      looked++;
      return { repo: "owner/A", err: "" };
    };
    assert.throws(
      () => {
        cmdCommit("x", { repo: "owner/B", m: "fix" }, { folderRepo: lookup });
      },
      (/** @type {Error} */ e) =>
        /checkout of owner\/A/.test(e.message) &&
        /labels would go to owner\/B/.test(e.message) &&
        /Refusing to commit/.test(e.message) &&
        !/issue number/.test(e.message),
    );
    assert.equal(looked, 1);
    assert.throws(() => {
      assertSameRepo("owner/B", { repo: "owner/A", err: "" });
    }, /owner\/A.*owner\/B/s);
  });
});

test("commit repo check: the same repo in another case is not refused", () => {
  assert.doesNotThrow(() => {
    assertSameRepo("Owner/A", { repo: "owner/a", err: "" });
  });
  inEmptyDir(() => {
    assert.throws(() => {
      cmdCommit("x", { repo: "Owner/A" }, { folderRepo: () => ({ repo: "owner/a", err: "" }) });
    }, /needs an issue number/);
  });
});

test("commit repo check: a folder whose repo is unknown is refused with the reason", () => {
  assert.throws(() => {
    assertSameRepo("owner/B", { repo: "", err: "gh: not a git repository" });
  }, /cannot tell the GitHub repo of this folder \(gh: not a git repository\).*refusing to commit/s);
  inEmptyDir(() => {
    assert.throws(
      () => {
        cmdCommit(
          "x",
          { repo: "owner/B" },
          { folderRepo: () => ({ repo: "", err: "gh: no remote" }) },
        );
      },
      (/** @type {Error} */ e) =>
        /gh: no remote/.test(e.message) && !/issue number/.test(e.message),
    );
  });
});

// #138: one staged change is committed as up to three commits — code, tests, docs/chore — after ONE
// gate call; the labels are stamped once, after the last. Each test builds the smallest temp repo
// that shows the behaviour; the gate and gh are fakes, so nothing leaves the machine.
/** @param {string[]} args @param {string} cwd */
const g = (args, cwd) => run("git", args, { cwd }).out;

/**
 * A temp repo with one base commit of `base` files, then `change(dir)` run and everything staged.
 * @param {Record<string, string>} base @param {(dir: string) => void} change
 */
function tempRepo(base, change) {
  const dir = mkdtempSync(path.join(tmpdir(), "issuekit-split-"));
  g(["init", "-q"], dir);
  for (const [k, v] of [
    ["user.email", "t@example.invalid"],
    ["user.name", "t"],
    ["commit.gpgsign", "false"],
    ["core.hooksPath", ".git/hooks"],
  ])
    g(["config", String(k), String(v)], dir);
  /** @param {Record<string, string>} files */
  const put = (files) => {
    for (const [f, body] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
      writeFileSync(path.join(dir, f), body);
    }
  };
  put({ "base.txt": "base\n", ...base });
  g(["add", "-A"], dir);
  g(["commit", "-qm", "base"], dir);
  change(dir);
  g(["add", "-A"], dir);
  return { dir, put };
}

/**
 * Run cmdCommit for #5 inside `dir` with a counting gate (allow) and a recording gh; `body` is the
 * issue body gh prints (none: empty output; null: the fetch fails).
 * @param {string} dir @param {string} m @param {string | null} [body]
 */
function commitIn(dir, m, body) {
  const before = process.cwd();
  let gateCalls = 0;
  const fake = fakeGh(body);
  /** @type {string[]} */
  const out = [];
  const log = console.log;
  console.log = (/** @type {unknown} */ s) => out.push(String(s));
  process.chdir(dir);
  /** @type {unknown} */
  let error = null;
  try {
    cmdCommit(
      "5",
      { repo: "o/r", m },
      {
        folderRepo: () => ({ repo: "o/r", err: "" }),
        askGate: () => {
          gateCalls++;
          return { decision: "allow", reason: "" };
        },
        gh: fake.gh,
      },
    );
  } catch (e) {
    error = e;
  } finally {
    console.log = log;
    process.chdir(before);
  }
  const labels = fake.calls.filter((c) => c[0] === "issue" && c[1] === "edit").length;
  return { gateCalls, labels, out, error: /** @type {Error | null} */ (error) };
}

/** Subjects and changed files of the last `n` commits, oldest first. @param {string} dir @param {number} n */
const lastCommits = (dir, n) =>
  g(["log", `-${n}`, "--reverse", "--name-status", "--no-renames", "--format=@%s"], dir)
    .split("@")
    .filter(Boolean)
    .map((c) => {
      const [subject = "", ...rest] = c.trim().split("\n");
      return { subject, files: rest.filter(Boolean).map((l) => l.replace(/\t/g, " ")) };
    });

/** @param {string} dir */
const done = (dir) => {
  rmSync(dir, { recursive: true, force: true });
};

test("commit split: code + tests + docs staged → three commits in order, one gate call, labels once", () => {
  const { dir } = tempRepo({}, (d) => {
    writeFileSync(path.join(d, "a.js"), "a\n");
    writeFileSync(path.join(d, "a.test.js"), "t\n");
    writeFileSync(path.join(d, "README.md"), "r\n");
    writeFileSync(path.join(d, "package.json"), "{}\n");
  });
  const r = commitIn(dir, "fix(cli): split the commit (#5)\n\nbody");
  assert.equal(r.error, null);
  assert.deepEqual(lastCommits(dir, 3), [
    { subject: "fix(cli): split the commit (#5)", files: ["A a.js"] },
    { subject: "test: split the commit (#5)", files: ["A a.test.js"] },
    { subject: "docs: split the commit (#5)", files: ["A README.md", "A package.json"] },
  ]);
  assert.equal(g(["log", "-3", "--reverse", "--format=%b"], dir).trim(), "body");
  assert.equal(r.gateCalls, 1);
  assert.equal(r.labels, 1);
  assert.equal(r.out.filter((l) => l.startsWith("committed ")).length, 3);
  done(dir);
});

test("commit rule (#161): a 3-line body is refused before the gate is asked; 2 lines commit with (#5)", () => {
  const { dir } = tempRepo({}, (d) => {
    writeFileSync(path.join(d, "a.js"), "a\n");
  });
  const bad = commitIn(dir, "fix: x\n\none\ntwo\nthree");
  assert.match(String(bad.error?.message), /at most 2/);
  assert.equal(bad.gateCalls, 0);
  assert.equal(g(["rev-list", "--count", "HEAD"], dir), "1");
  const ok = commitIn(dir, "fix: x\n\none\ntwo");
  assert.equal(ok.error, null);
  assert.equal(g(["log", "-1", "--format=%B"], dir).trim(), "fix: x (#5)\n\none\ntwo");
  done(dir);
});

test("commit (#234): a subject citing (#5, slice 1) commits as it is, the test: commit too; no second (#5)", () => {
  const { dir } = tempRepo({}, (d) => {
    writeFileSync(path.join(d, "a.js"), "a\n");
    writeFileSync(path.join(d, "a.test.js"), "t\n");
  });
  const r = commitIn(dir, "fix: x (#5, slice 1)");
  assert.equal(r.error, null);
  assert.deepEqual(lastCommits(dir, 2).map((c) => c.subject), ["fix: x (#5, slice 1)", "test: x (#5, slice 1)"]); // prettier-ignore
  assert.equal(g(["rev-list", "--count", "HEAD"], dir), "3");
  done(dir);
});

test("commit message (#234): (#N, slice K) is kept in both forms; (#147, #76) for 147 is refused naming (#76)", () => {
  assert.equal(withSubjectIssue("fix: x (#5, slice 1)\n\nbody", "5"), "fix: x (#5, slice 1)\n\nbody"); // prettier-ignore
  assert.equal(withSubjectIssue("fix: x (issue 5, slice 1)", "5", "words"), "fix: x (issue 5, slice 1)"); // prettier-ignore
  assert.equal(withSubjectIssue("fix: x (#234)", "23"), "fix: x (#234) (#23)");
  assert.equal(commitMessage("fix: x (#147, slice 2)", "147"), "fix: x (#147, slice 2)");
  assert.throws(() => commitMessage("fix: x (#147, #76)", "147"), /subject cites \(#76\) but you asked to commit #147/); // prettier-ignore
  assert.throws(() => commitMessage("fix: x (issue 147, issue 76)", "147", "words"), /subject cites \(issue 76\)/); // prettier-ignore
});

test("commit split: only code staged → one commit with the subject verbatim", () => {
  const { dir } = tempRepo({}, (d) => {
    writeFileSync(path.join(d, "a.js"), "a\n");
  });
  const r = commitIn(dir, "feat: one thing (#5)");
  assert.equal(r.error, null);
  assert.deepEqual(lastCommits(dir, 1), [{ subject: "feat: one thing (#5)", files: ["A a.js"] }]);
  assert.equal(g(["rev-list", "--count", "HEAD"], dir), "2");
  assert.equal(r.labels, 1);
  done(dir);
});

test("commit split: tests + chore only → two commits, the second chore: when no doc is in it", () => {
  const { dir } = tempRepo({}, (d) => {
    mkdirSync(path.join(d, "tests"));
    writeFileSync(path.join(d, "tests", "x.js"), "t\n");
    writeFileSync(path.join(d, "ci.yml"), "c\n");
  });
  const r = commitIn(dir, "fix: two kinds");
  assert.equal(r.error, null);
  assert.deepEqual(lastCommits(dir, 2), [
    { subject: "test: two kinds (#5)", files: ["A tests/x.js"] },
    { subject: "chore: two kinds (#5)", files: ["A ci.yml"] },
  ]);
  assert.equal(g(["rev-list", "--count", "HEAD"], dir), "3");
  done(dir);
});

test("commit split: a rename across kinds and a deletion land in the right commits; unstaged edits stay unstaged", () => {
  const { dir, put } = tempRepo(
    { "old.test.js": "o\n", "gone.md": "g\n", "keep.js": "k\n" },
    (d) => {
      g(["mv", "old.test.js", "new.js"], d);
      g(["rm", "-q", "gone.md"], d);
    },
  );
  put({ "keep.js": "k\nunstaged\n" });
  const r = commitIn(dir, "fix: move it (#5)");
  assert.equal(r.error, null);
  assert.deepEqual(lastCommits(dir, 3), [
    { subject: "fix: move it (#5)", files: ["A new.js"] },
    { subject: "test: move it (#5)", files: ["D old.test.js"] },
    { subject: "docs: move it (#5)", files: ["D gone.md"] },
  ]);
  assert.equal(g(["status", "--porcelain"], dir), "M keep.js");
  done(dir);
});

test("commit split: a failure on the 2nd commit keeps the 1st, names the kinds left, stages them again, sets no label", () => {
  const { dir } = tempRepo({}, (d) => {
    writeFileSync(path.join(d, "a.js"), "a\n");
    writeFileSync(path.join(d, "a.test.js"), "t\n");
    writeFileSync(path.join(d, "notes.md"), "n\n");
    const hook = path.join(d, ".git", "hooks", "pre-commit");
    writeFileSync(
      hook,
      "#!/bin/sh\ngit diff --cached --name-only | grep -q '\\.test\\.' && exit 1\nexit 0\n",
    );
    chmodSync(hook, 0o755);
  });
  const r = commitIn(dir, "fix: half (#5)");
  assert.ok(r.error);
  assert.match(r.error.message, /git commit failed/);
  assert.match(r.error.message, /committed: code [0-9a-f]+/);
  assert.match(r.error.message, /left: tests, docs/);
  assert.match(r.error.message, /issuekit commit 5 -m "fix: half \(#5\)"/);
  assert.deepEqual(lastCommits(dir, 1), [{ subject: "fix: half (#5)", files: ["A a.js"] }]);
  assert.deepEqual(g(["diff", "--cached", "--name-only"], dir).split("\n"), [
    "a.test.js",
    "notes.md",
  ]);
  assert.equal(r.gateCalls, 1);
  assert.equal(r.labels, 0);
  done(dir);
});

test("commit split: run from a subfolder, the repo-relative paths still split at the top level (#138 item 6)", () => {
  const { dir } = tempRepo({}, (d) => {
    mkdirSync(path.join(d, "app"));
    writeFileSync(path.join(d, "app", "a.js"), "a\n");
    writeFileSync(path.join(d, "app", "README.md"), "r\n");
  });
  const r = commitIn(path.join(dir, "app"), "fix: from a subfolder (#5)");
  assert.equal(r.error, null);
  assert.deepEqual(lastCommits(dir, 2), [
    { subject: "fix: from a subfolder (#5)", files: ["A app/a.js"] },
    { subject: "docs: from a subfolder (#5)", files: ["A app/README.md"] },
  ]);
  done(dir);
});

// #151: "How far: no commit" refuses before the gate is asked; "How far: commit" commits as before.
test("commit how far: no commit refuses before the gate, nothing committed; commit is allowed", () => {
  const { dir } = tempRepo({}, (d) => {
    writeFileSync(path.join(d, "a.js"), "a\n");
  });
  try {
    const head = g(["rev-parse", "HEAD"], dir);
    const no = commitIn(dir, "fix: a", "How far: no commit\n");
    assert.match(no.error?.message ?? "", /How far line refuses this commit/);
    assert.match(no.error?.message ?? "", /Issue #5 has "How far: no commit", so a commit is past/);
    assert.match(no.error?.message ?? "", /stays staged and uncommitted for the owner/);
    assert.equal(no.gateCalls, 0);
    assert.equal(no.labels, 0);
    assert.equal(g(["rev-parse", "HEAD"], dir), head);
    const yes = commitIn(dir, "fix: a", "How far: commit\n");
    assert.equal(yes.error, null);
    assert.equal(yes.gateCalls, 1);
    assert.notEqual(g(["rev-parse", "HEAD"], dir), head);
  } finally {
    done(dir);
  }
});

// #151: a body gh cannot fetch gives no How-far refusal from the command; the gate (hook) decides.
test("commit how far: a failed body fetch is no refusal from the command; the gate is asked", () => {
  const { dir } = tempRepo({}, (d) => {
    writeFileSync(path.join(d, "a.js"), "a\n");
  });
  try {
    const head = g(["rev-parse", "HEAD"], dir);
    const r = commitIn(dir, "fix: a", null);
    assert.equal(r.error, null);
    assert.equal(r.gateCalls, 1);
    assert.notEqual(g(["rev-parse", "HEAD"], dir), head);
  } finally {
    done(dir);
  }
});
