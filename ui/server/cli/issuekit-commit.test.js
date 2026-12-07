// issuekit commit --force --reason (#114 delivery c): the reason of an override is one line of
// at most 300 characters. A fake gh records every call; nothing reaches gh or the network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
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

/** @typedef {import("./issuekit-lib.js").RunResult} RunResult */

function fakeGh() {
  /** @type {string[][]} */
  const calls = [];
  /** @param {string[]} args @returns {RunResult} */
  const gh = (args) => {
    calls.push(args);
    return { status: 0, out: "", err: "" };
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
