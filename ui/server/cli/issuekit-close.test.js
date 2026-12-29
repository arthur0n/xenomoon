// A close before the Proof is refused by the tool (#202): `close` and `resolve --close` read the
// issue's open flow on the board; nothing is written on GitHub. An issue with no flow closes.
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "../../lib/test-temp-dir.js";
import { cmdClose } from "./issuekit-issue.js";
import { cmdResolve } from "./issuekit-attempt.js";
import { setIssueHome } from "./issuekit-lib.js";
import { enterVerbIssue } from "./issuekit-issue-ref.js";

// The install registry these tests read is a file of their own, absent until a test writes it.
const registry = path.join(testTempDir("issuekit-close-reg-"), "installs.json");
process.env.XENOMOON_REGISTRY = registry;
/** Registers one install that serves `dirs`. @param {string[]} dirs */
function register(dirs) {
  const install = testTempDir("issuekit-close-install-");
  const projects = Object.fromEntries(dirs.map((dir, i) => [`project-${i}`, { dir }]));
  writeFileSync(path.join(install, ".xenomoon.json"), JSON.stringify({ projects }));
  writeFileSync(registry, JSON.stringify({ installs: { [install]: null } }));
}
afterEach(() => {
  rmSync(registry, { force: true });
});

/** @typedef {import("./issuekit-lib.js").Flags} Flags */

/** A project whose issues are octo/app, its board file holding `board` (none: no board).
 * @param {string} [board] */
function project(board) {
  const dir = testTempDir("issuekit-close-");
  writeFileSync(path.join(dir, ".issuekit.json"), JSON.stringify({ repo: "octo/app" }));
  mkdirSync(path.join(dir, ".xenomoon"));
  if (board !== undefined) writeFileSync(path.join(dir, ".xenomoon", "tasks.json"), board);
  return dir;
}
/** Issue 84's flow task. @param {object} flow @param {string} [status] */
const flow = (flow, status = "in_progress") =>
  JSON.stringify([{ id: "t1", title: "#84", owner: "agent", status, kind: "flow", created: "", flow: { issue: "84", triage: 0, fix: 0, ...flow } }]); // prettier-ignore

/** Runs `verb` on issue 84 in `cwd` with a fake gh. @param {"close" | "resolve"} verb
 * @param {string} cwd @param {Flags} [flags] @param {string} [num] */
function run(verb, cwd, flags = {}, num = "84") {
  /** @type {string[][]} */ const calls = [];
  const gh = (/** @type {string[]} */ args) => {
    calls.push(args);
    return { status: 0, out: args.includes("POST") ? '{"id":1}' : "[]", err: "" };
  };
  const deps = { gh, cwd, log: () => {} };
  let error = "";
  try {
    if (verb === "close") cmdClose(num, flags, deps);
    else cmdResolve([num], { cause: "c", fix: "f", close: true, ...flags }, deps);
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }
  return { error, calls, closed: calls.some((a) => a[0] === "issue" && a[1] === "close") };
}

for (const verb of /** @type {const} */ (["close", "resolve"])) {
  test(`${verb}: refused at every step before Proof, naming the step and the command; gh is never called`, () => {
    for (const [state, name] of /** @type {[object, string][]} */ ([
      [{ at: "triage" }, "Triage"],
      [{ at: "build" }, "Build"],
      [{ at: "publish" }, "Publish"],
      [{ at: "waiting-proof" }, "Waiting for the proof"],
      [{ at: "proof-failed" }, "Proof failed"],
      [{ at: "waiting-owner", from: "fix" }, "Waiting for the owner (from Fix)"],
    ])) {
      const r = run(verb, project(flow(state)));
      assert.ok(r.error.includes(`#84 is at ${name}, and Proof closes it`), r.error);
      assert.match(r.error, /At Proof, after its proof record: `issuekit close 84`\. Nothing was written\./); // prettier-ignore
      assert.deepEqual(r.calls, []);
    }
  });

  test(`${verb}: closes at Proof, on the owner's wait there, after Done, with no flow and with no board`, () => {
    for (const board of [
      flow({ at: "proof" }),
      flow({ at: "waiting-owner", from: "proof" }),
      flow({ at: "done" }, "done"),
      flow({ issue: "85", at: "build" }),
      "[]",
      undefined,
    ]) {
      const r = run(verb, project(board));
      assert.equal(r.error, "", board);
      assert.ok(r.closed, board);
    }
  });

  test(`${verb}: a board that cannot be read closes nothing`, () => {
    const r = run(verb, project("{broken"));
    assert.match(r.error, /the task board cannot be read.*Nothing was written/);
    assert.deepEqual(r.calls, []);
  });

  test(`${verb}: --repo of another repository is not this board's issue: it closes`, () => {
    assert.ok(run(verb, project(flow({ at: "build" })), { repo: "octo/other" }).closed);
    assert.equal(run(verb, project(flow({ at: "build" })), { repo: "octo/app" }).closed, false);
  });
}

test("the flow's own early closes stay open: a plain close before Contract, not planned at any step", () => {
  for (const state of [
    { at: "screening" },
    { at: "direction" },
    { at: "waiting-owner", from: "screening" },
  ])
    // prettier-ignore
    assert.ok(run("close", project(flow(state))).closed, JSON.stringify(state));
  assert.ok(run("close", project(flow({ at: "build" })), { reason: "not planned" }).closed);
  assert.equal(run("close", project(flow({ at: "build" })), { reason: "completed" }).closed, false);
  assert.equal(run("resolve", project(flow({ at: "screening" }))).closed, false);
});

test("resolve without --close logs the cause at any step", () => {
  const r = run("resolve", project(flow({ at: "build" })), { close: false });
  assert.equal(r.error, "");
  assert.ok(r.calls.some((a) => a.includes("POST")) && !r.closed);
});

test("close by the issue's address goes through the gate, in any form of it", () => {
  const url = "https://github.com/octo/app/issues/84";
  for (const num of [
    url,
    `${url}/`,
    `${url}#issuecomment-1`,
    "https://github.com/Octo/App/issues/84",
  ]) {
    const r = run("close", project(flow({ at: "build" })), {}, num);
    assert.match(r.error, /#84 is at Build, and Proof closes it/);
    assert.deepEqual(r.calls, []);
  }
  const done = run("close", project(flow({ at: "proof" })), {}, url);
  assert.deepEqual(done.calls, [["issue", "close", "84", "-R", "octo/app"]]);
});

test("an argument that names no issue closes nothing", () => {
  for (const num of [
    "https://github.com/octo/app/pull/84",
    "https://example.invalid/octo/app/issues/84",
    "84 85",
    "x#84",
    "abc",
  ]) {
    const r = run("close", project("[]"), {}, num);
    assert.match(r.error, /is not an issue number or an issue address.*Nothing was closed/);
    assert.deepEqual(r.calls, []);
  }
  const two = run("close", project("[]"), { repo: "octo/other" }, "https://github.com/octo/app/issues/84"); // prettier-ignore
  assert.match(two.error, /names another repo/);
  assert.deepEqual(two.calls, []);
});

for (const verb of /** @type {const} */ (["close", "resolve"])) {
  test(`${verb}: from another folder the gate reads the board of the project that owns the issue's repo`, () => {
    const build = project(flow({ at: "build" }));
    register([path.join(build, "gone"), project("[]"), build]);
    const other = project(undefined);
    writeFileSync(path.join(other, ".issuekit.json"), JSON.stringify({ repo: "octo/other" }));
    const bare = testTempDir("issuekit-close-bare-");
    for (const cwd of [other, bare])
      for (const repo of [
        "octo/app",
        "Octo/App",
        ...(verb === "close" ? ["https://github.com/octo/app", "github.com/octo/app"] : []),
      ]) {
        const r = run(verb, cwd, { repo });
        assert.match(r.error, /#84 is at Build, and Proof closes it/, `${cwd} ${repo}`);
        assert.deepEqual(r.calls, []);
      }
    assert.match(
      run("close", bare, {}, "https://github.com/octo/app/issues/84").error,
      /is at Build/,
    );
    assert.ok(run(verb, other, { repo: "octo/unmanaged" }).closed);
    register([project(flow({ at: "proof" }))]);
    assert.ok(run(verb, other, { repo: "octo/app" }).closed);
  });
}

test("a registry that cannot be read closes no issue of another repo, and still closes this project's", () => {
  writeFileSync(registry, "{broken");
  const r = run("close", project("[]"), { repo: "octo/other" });
  assert.match(r.error, /install registry cannot be read.*Nothing was written/);
  assert.deepEqual(r.calls, []);
  assert.ok(run("close", project("[]")).closed);
});

test("not planned: an unreadable board closes nothing, here and from another folder", () => {
  const broken = project("{broken");
  const flags = { reason: "not planned" };
  register([broken]);
  for (const [cwd, more] of /** @type {[string, Flags][]} */ ([
    [broken, {}],
    [testTempDir("issuekit-close-bare-"), { repo: "octo/app" }],
  ])) {
    const r = run("close", cwd, { ...flags, ...more });
    assert.match(r.error, /the task board cannot be read.*Nothing was written/);
    assert.deepEqual(r.calls, []);
  }
});

/** A workspace of the repos x and y (octo/x, octo/y), each with its own list, whose board has x#84
 * at `at`. @param {string} at */
function workspace(at) {
  const ws = project(flow({ issue: "x#84", at }));
  rmSync(path.join(ws, ".issuekit.json"));
  for (const name of ["x", "y"]) mkdirSync(path.join(ws, name));
  const repos = ["x", "y"].map((name) => ({
    name,
    path: name,
    remote: `https://github.com/octo/${name}.git`,
  }));
  writeFileSync(
    path.join(ws, ".xenomoon", "workspace.json"),
    JSON.stringify({ version: 1, repos }),
  );
  return ws;
}

for (const verb of /** @type {const} */ (["close", "resolve"]))
  test(`${verb}: inside a child repo every accepted form names the same board key`, () => {
    /** As the CLI runs it: the issue step, then the verb. @param {string} cwd @param {string} num @param {Flags} flags */
    const cli = (cwd, num, flags) => {
      const pos = [num];
      try {
        enterVerbIssue(verb, pos, flags, { cwd });
        return run(verb, cwd, flags, pos[0]);
      } finally {
        setIssueHome(null);
      }
    };
    const url = "https://github.com/octo/x/issues/84";
    /** @type {[string, Flags][]} */
    const forms = [["84", {}], ["x#84", {}], ["84", { repo: "octo/x" }], ...(verb === "close" ? [/** @type {[string, Flags]} */ ([url, {}]), /** @type {[string, Flags]} */ ([url, { repo: "octo/x" }])] : [])]; // prettier-ignore
    for (const known of [false, true])
      for (const [num, flags] of forms) {
        const ws = workspace("build");
        if (known) register([ws]);
        const r = cli(path.join(ws, "x"), num, flags);
        assert.match(
          r.error,
          /x#84 is at Build, and Proof closes it/,
          `${num} ${JSON.stringify(flags)}`,
        );
        assert.deepEqual(r.calls, []);
        const done = workspace("proof");
        if (known) register([done]);
        assert.ok(cli(path.join(done, "x"), num, flags).closed, num);
      }
  });

test("a repo named with .git is the same repo", () => {
  for (const [verb, num, flags] of /** @type {["close" | "resolve", string, Flags][]} */ ([
    ["close", "84", { repo: "octo/app.git" }],
    ["resolve", "84", { repo: "octo/app.git" }],
    ["close", "https://github.com/octo/app.git/issues/84", {}],
  ])) {
    const build = project(flow({ at: "build" }));
    register([build]);
    for (const cwd of [build, testTempDir("issuekit-close-bare-")]) {
      const r = run(verb, cwd, flags, num);
      assert.match(r.error, /#84 is at Build, and Proof closes it/, `${verb} ${num}`);
      assert.deepEqual(r.calls, []);
    }
  }
});

test("a workspace whose repos keep their own lists: the gate finds the repo's key", () => {
  const ws = workspace("build");
  register([ws]);
  const bare = testTempDir("issuekit-close-bare-");
  assert.match(run("close", bare, { repo: "octo/x" }).error, /x#84 is at Build/);
  assert.match(
    run("close", ws, {}, "https://github.com/octo/x/issues/84").error,
    /x#84 is at Build/,
  );
  assert.ok(run("close", bare, { repo: "octo/y" }).closed);
});

test("resolve --close where a plain close is allowed names that close, not Proof", () => {
  for (const at of ["screening", "direction"]) {
    const r = run("resolve", project(flow({ at })));
    assert.match(
      r.error,
      /before Contract.*`issuekit close 84` closes it here.*Nothing was written/,
    );
    assert.doesNotMatch(r.error, /Proof closes it/);
    assert.deepEqual(r.calls, []);
  }
});
