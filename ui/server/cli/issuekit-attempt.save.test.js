// `issuekit attempt` with two saved files (#114): when the SECOND evidence write fails after the
// first save succeeded, the run writes nothing on the issue and rolls back every file and folder
// it made. A fake gh answers every call; no test reaches gh or the network. Temp folders only.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { cmdAttempt } from "./issuekit-attempt.js";

/** @typedef {import("./issuekit-lib.js").RunResult} RunResult */

const tmp = (/** @type {string} */ p) => mkdtempSync(path.join(tmpdir(), p));
/** A source file outside the project. @param {string} text */
const source = (text) => {
  const p = path.join(tmp("attempt-save-src-"), "out.txt");
  writeFileSync(p, text);
  return p;
};

/** A fake gh that reads an empty thread; every call is kept; `throwOnPost`: the comment POST
 * throws instead of answering. @param {boolean} [throwOnPost] */
function fakeGh(throwOnPost = false) {
  /** @type {string[][]} */
  const calls = [];
  /** @param {string[]} args @returns {RunResult} */
  const gh = (args) => {
    calls.push(args);
    if (args[0] === "issue" && args[1] === "view")
      return { status: 0, out: JSON.stringify({ comments: [] }), err: "" };
    if (throwOnPost && args.includes("POST")) throw new Error("gh crashed");
    return { status: 0, out: JSON.stringify({ id: 1 }), err: "" };
  };
  return { gh, calls };
}

/** The evidence writer: the first write goes through, the second creates a partial file and
 * then fails (disk full). @returns {import("./issuekit-evidence.js").WriteFileFn} */
function secondFails() {
  let n = 0;
  return (file, bytes, opts) => {
    writeFileSync(file, n++ === 0 ? bytes : bytes.subarray(0, 1), opts);
    if (n > 1)
      throw Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" });
  };
}

/** Runs `attempt 7` with both file flags in `cwd`; by default the second evidence write fails.
 * @param {string} cwd @param {{ writer?: import("./issuekit-evidence.js").WriteFileFn,
 *   throwOnPost?: boolean }} [o] */
function runTwoFiles(cwd, { writer = secondFails(), throwOnPost = false } = {}) {
  const fake = fakeGh(throwOnPost);
  let error = "";
  try {
    cmdAttempt(
      ["7"],
      {
        repo: "octo/app",
        result: "failed",
        hypothesis: "h",
        approach: "a",
        conclusion: "c",
        "commands-file": source("CMD"),
        "evidence-file": source("EVIDENCE"),
      },
      {
        gh: fake.gh,
        cwd,
        now: new Date("2026-11-29T15:00:00Z"),
        log: () => {},
        writeEvidence: writer,
      },
    );
  } catch (e) {
    error = /** @type {Error} */ (e).message;
  }
  const writes = fake.calls.filter(
    (a) => a.includes("-X") || ["edit", "close"].includes(a[1] ?? ""),
  );
  return { error, writes };
}

test("attempt: the second evidence write fails after the first save — no gh write, no file, no .xenomoon folder in a fresh project", () => {
  const dir = tmp("attempt-save-p-");
  const r = runTwoFiles(dir);
  assert.match(r.error, /ENOSPC/);
  assert.match(r.error, /Nothing was written/);
  assert.deepEqual(r.writes, [], "no gh write call");
  assert.equal(existsSync(path.join(dir, ".xenomoon")), false, "no evidence file, no folder");
});

test("attempt: the second evidence write fails — another issue's evidence folder and file stay", () => {
  const dir = tmp("attempt-save-p-");
  const other = path.join(dir, ".xenomoon", "evidence", "octo__app", "6");
  mkdirSync(other, { recursive: true });
  writeFileSync(path.join(other, "kept.txt"), "kept");
  const r = runTwoFiles(dir);
  assert.match(r.error, /Nothing was written/);
  assert.deepEqual(r.writes, []);
  assert.equal(readFileSync(path.join(other, "kept.txt"), "utf8"), "kept");
  assert.deepEqual(readdirSync(path.join(dir, ".xenomoon", "evidence", "octo__app")), ["6"]);
});

test("attempt: both files saved, then the comment write THROWS — the saved files and new folders are rolled back", () => {
  const dir = tmp("attempt-save-p-");
  const r = runTwoFiles(dir, { writer: writeFileSync, throwOnPost: true });
  assert.match(r.error, /gh crashed/);
  assert.match(r.error, /Nothing was written/);
  assert.equal(existsSync(path.join(dir, ".xenomoon")), false, "no evidence file, no folder");
});

// Regression guard (#103): from a git worktree outside the project, the evidence goes into the
// main checkout's project `.xenomoon/evidence`, never into the worktree.
test("attempt: from a worktree outside the project, the evidence lands in the project's .xenomoon, not the worktree's (#103)", () => {
  const main = tmp("attempt-save-main-");
  mkdirSync(path.join(main, ".xenomoon"));
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")),
  );
  /** @param {string[]} args */
  const git = (args) => {
    const id = ["-c", "user.name=t", "-c", "user.email=t@t"];
    const r = spawnSync("git", [...id, ...args], { cwd: main, env, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
  };
  git(["init", "-q"]);
  git(["commit", "-q", "--allow-empty", "-m", "init"]);
  const wt = path.join(tmp("attempt-save-wt-"), "wt");
  git(["worktree", "add", "-q", "--detach", wt]);
  const r = runTwoFiles(wt, { writer: writeFileSync });
  assert.equal(r.error, "");
  const evidence = path.join(realpathSync(main), ".xenomoon", "evidence", "octo__app", "7");
  assert.equal(readdirSync(evidence).length, 2, "both files in the project's evidence folder");
  assert.equal(existsSync(path.join(wt, ".xenomoon")), false, "nothing in the worktree");
});
