// publishDesign (#114): both texts from the approved record, the PROJECT's repo, the saved ids
// passed on, failures per kind. No test calls the real gh or the network: upsertComment is a
// fake, and the repo test puts a fake `gh` first on PATH that answers from the dir it runs in.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PUBLISH_TIMEOUT_MS, projectTarget, publishDesign } from "./design-publish.js";
import { realOr, run } from "../../cli/issuekit-lib.js";
import { DESIGN_LINES, kindOf, markOf } from "../../../lib/issue-texts.js";

/** @typedef {import("../../../lib/types.js").FlowState} FlowState */
/** @typedef {import("../../cli/issuekit-record.js").UpsertInput} UpsertInput */
/** @typedef {import("../../cli/issuekit-record.js").UpsertResult} UpsertResult */

/** @type {FlowState} */
const FLOW = {
  issue: "84",
  at: "design",
  triage: 0,
  fix: 0,
  design: {
    lines: {
      ui: "no change",
      api: "no change",
      server: "one function",
      db: "no change",
      external: "no change",
      deploy: "no change",
      test: "unit tests",
      notDelivered: "none",
    },
    slices: [
      { n: 1, title: "First", text: "do one", done: false },
      { n: 2, title: "Second", text: "do two", done: false },
    ],
    approvedAt: "2026-11-28T10:00:00Z",
  },
};

/** A fake upsertComment that records every call and answers from `answer`.
 * @param {(kind: string) => UpsertResult} [answer] */
function fakeUpsert(answer = (kind) => ({ id: kind === "design" ? "11" : "22", created: true })) {
  /** @type {UpsertInput[]} */
  const calls = [];
  /** @param {UpsertInput} input @returns {UpsertResult} */
  const upsertComment = (input) => {
    calls.push(input);
    return answer(input.kind);
  };
  return { calls, upsertComment };
}

const REPO = () => ({ repo: "proj/app" });

void test("both comments: Design first then Plan, each rendered with its mark, the saved ids passed on", () => {
  const f = fakeUpsert();
  const flow = { ...FLOW, published: { design: "5", plan: "6" } };
  const r = publishDesign(
    { issue: "84", flow, projectDir: "/x" },
    { upsertComment: f.upsertComment, target: REPO },
  );
  assert.deepEqual(r, { ids: { design: "11", plan: "22" }, failed: [] });
  assert.deepEqual(
    f.calls.map((c) => [c.repo, c.issue, c.kind, kindOf(c.body), c.id]),
    [
      ["proj/app", "84", "design", "design", "5"],
      ["proj/app", "84", "plan", "plan", "6"],
    ],
  );
  assert.match(f.calls[0]?.body ?? "", /\*\*Server:\*\* one function/);
});

void test("a failed Plan write comes back in failed; the Design id still comes back", () => {
  const f = fakeUpsert((kind) =>
    kind === "plan" ? { error: "gh failed" } : { id: "11", created: false },
  );
  const r = publishDesign(
    { issue: "84", flow: FLOW, projectDir: "/x" },
    { upsertComment: f.upsertComment, target: REPO },
  );
  assert.deepEqual(r, { ids: { design: "11" }, failed: [{ kind: "plan", error: "gh failed" }] });
});

void test("a failed Design write comes back in failed; the Plan id still comes back and is written", () => {
  const f = fakeUpsert((kind) =>
    kind === "design" ? { error: "gh down" } : { id: "22", created: true },
  );
  const r = publishDesign(
    { issue: "84", flow: FLOW, projectDir: "/x" },
    { upsertComment: f.upsertComment, target: REPO },
  );
  assert.deepEqual(r, { ids: { plan: "22" }, failed: [{ kind: "design", error: "gh down" }] });
  assert.deepEqual(
    f.calls.map((c) => c.kind),
    ["design", "plan"],
  );
});

/** @param {FlowState} flow @param {string | number} [issue] */
function sent(flow, issue = "84") {
  const f = fakeUpsert();
  publishDesign(
    { issue: /** @type {string} */ (issue), flow, projectDir: "/x" },
    { upsertComment: f.upsertComment, target: REPO },
  );
  return f.calls;
}

void test("texts: each starts with the mark of its kind; the Design has the eight labels and every slice; the Plan one line per slice", () => {
  const [design, plan] = sent(FLOW);
  assert.ok(design?.body.startsWith(markOf("design")));
  assert.ok(plan?.body.startsWith(markOf("plan")));
  for (const { label } of DESIGN_LINES) assert.ok(design?.body.includes(`**${label}:**`), label);
  for (const s of FLOW.design?.slices ?? []) {
    assert.ok(design?.body.includes(`**${s.title}**: ${s.text}`), s.title);
    assert.ok(plan?.body.split("\n").includes(`${s.n}. ${s.title}`), s.title);
  }
  const planLines = (plan?.body ?? "").split("\n").filter((l) => /^\d+\. /.test(l));
  assert.equal(planLines.length, FLOW.design?.slices.length);
});

void test("texts: no tick, checkbox or done state even when the slices are finished on the record", () => {
  const done = /** @type {FlowState} */ ({
    ...FLOW,
    at: "build",
    design: {
      .../** @type {NonNullable<FlowState["design"]>} */ (FLOW.design),
      slices: (FLOW.design?.slices ?? []).map((s) => ({ ...s, done: true })),
    },
  });
  for (const c of sent(done)) {
    assert.doesNotMatch(c.body, /\[ \]|\[x\]|\[X\]/);
    assert.doesNotMatch(c.body, /done|✅|✔|☑/i);
  }
  assert.deepEqual(
    sent(done).map((c) => c.body),
    sent(FLOW).map((c) => c.body),
  );
});

void test("issue as a digit string and as a number sends the same texts", () => {
  assert.deepEqual(
    sent(FLOW, 84).map((c) => [String(c.issue), c.body]),
    sent(FLOW, "84").map((c) => [String(c.issue), c.body]),
  );
});

void test("projectTarget on a folder that is not a git repo returns an error, never throws (fake gh that fails)", () => {
  const root = mkdtempSync(path.join(tmpdir(), "xeno-notrepo-"));
  const bin = path.join(root, "bin");
  const dir = path.join(root, "plain");
  mkdirSync(bin);
  mkdirSync(dir);
  const fake = path.join(bin, "gh");
  writeFileSync(fake, "#!/bin/sh\nexit 1\n");
  chmodSync(fake, 0o755);
  withPath(bin, () => {
    const r = projectTarget(dir, run);
    assert.ok("error" in r, JSON.stringify(r));
    assert.match(r.error, /not known/);
    assert.ok(r.error.includes(dir));
  });
});

void test("a repo that cannot be resolved writes nothing and fails both kinds with what to do", () => {
  const f = fakeUpsert();
  const r = publishDesign(
    { issue: "84", flow: FLOW, projectDir: "/x" },
    {
      upsertComment: f.upsertComment,
      target: () => ({ error: "no repo: run issuekit init" }),
    },
  );
  assert.equal(f.calls.length, 0);
  assert.deepEqual(r.ids, {});
  const want =
    'no repo: run issuekit init. Then run the design tool ({op:"publish", issue:84}) again; the approval stays saved';
  assert.deepEqual(
    r.failed.map((x) => [x.kind, x.error]),
    [
      ["design", want],
      ["plan", want],
    ],
  );
});

void test("no approved Design writes nothing and fails both kinds", () => {
  const f = fakeUpsert();
  const r = publishDesign(
    { issue: "84", flow: { ...FLOW, design: undefined }, projectDir: "/x" },
    { upsertComment: f.upsertComment, target: REPO },
  );
  assert.equal(f.calls.length, 0);
  assert.equal(r.failed.length, 2);
  assert.match(r.failed[0]?.error ?? "", /approval with the design tool/);
});

/**
 * A temp root with a fake `gh` in root/bin that logs every call to root/gh.log. `auth switch`
 * succeeds only with `switchOk`; `api user` says "human"; `repo view` names owner/<basename of
 * cwd>; a POST answers id 7; anything else an empty list.
 * @param {{ switchOk?: boolean }} [o]
 */
function fakeGhRoot({ switchOk = false } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), "xeno-pubgh-"));
  const bin = path.join(root, "bin");
  mkdirSync(bin);
  const log = path.join(root, "gh.log");
  writeFileSync(log, "");
  const fake = path.join(bin, "gh");
  writeFileSync(
    fake,
    [
      "#!/bin/sh",
      `echo "$*" >> "${log}"`,
      'case "$*" in',
      `  "auth switch"*) ${switchOk ? "exit 0" : 'echo "no such account" >&2; exit 1'};;`,
      '  "api user"*) echo human;;',
      '  "repo view"*) echo "owner/$(basename "$(pwd -P)")";;',
      '  *"-X POST"*) cat >/dev/null; echo \'{"id": 7}\';;',
      "  *) echo '[]';;",
      "esac",
      "",
    ].join("\n"),
  );
  chmodSync(fake, 0o755);
  const calls = () => readFileSync(log, "utf8").trim().split("\n").filter(Boolean);
  return { root, bin, calls };
}

/** The current environment with git cut off from the machine's configuration: no global or
 * system config, and no inherited repository pointers. */
function isolatedGitEnv() {
  /** @type {NodeJS.ProcessEnv} */
  const env = {
    ...process.env,
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_SYSTEM: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
  };
  delete env.GIT_DIR;
  delete env.GIT_WORK_TREE;
  delete env.GIT_INDEX_FILE;
  return env;
}

/** Runs `fn` with process.env isolated for git (real `run` inside the code under test reads it),
 * then restores every variable. @template T @param {() => T} fn */
function withIsolatedGit(fn) {
  const iso = isolatedGitEnv();
  const keys = [
    "GIT_CONFIG_GLOBAL",
    "GIT_CONFIG_SYSTEM",
    "GIT_CONFIG_NOSYSTEM",
    "GIT_DIR",
    "GIT_WORK_TREE",
    "GIT_INDEX_FILE",
  ];
  const saved = keys.map((k) => [k, process.env[k]]);
  for (const k of keys) {
    if (iso[k] === undefined) delete process.env[k];
    else process.env[k] = iso[k];
  }
  try {
    return fn();
  } finally {
    for (const [k, v] of saved) {
      if (v === undefined) delete process.env[/** @type {string} */ (k)];
      else process.env[/** @type {string} */ (k)] = v;
    }
  }
}

/** Runs `fn` with `bin` first on PATH and git isolated from the machine's configuration.
 * @template T @param {string} bin @param {() => T} fn */
function withPath(bin, fn) {
  const savedPath = process.env.PATH;
  process.env.PATH = `${bin}${path.delimiter}${savedPath ?? ""}`;
  try {
    return withIsolatedGit(fn);
  } finally {
    process.env.PATH = savedPath;
  }
}

/** A git repo dir under root, optionally with its own .issuekit.json. @param {string} root
 * @param {string} name @param {object} [cfg] */
function gitProject(root, name, cfg) {
  const dir = path.join(root, name);
  mkdirSync(dir);
  const init = spawnSync("git", ["init", "-q"], {
    cwd: dir,
    encoding: "utf8",
    env: isolatedGitEnv(),
  });
  assert.equal(init.status, 0, `git init failed: ${init.stderr} ${String(init.error)}`);
  if (cfg) writeFileSync(path.join(dir, ".issuekit.json"), JSON.stringify(cfg));
  return dir;
}

void test("a parent folder's .issuekit.json naming another repo (and account) is ignored: the comments go to the project's own repo", () => {
  const g = fakeGhRoot({ switchOk: true });
  writeFileSync(
    path.join(g.root, ".issuekit.json"),
    JSON.stringify({ repo: "parent/other", ghUser: "parent-bot" }),
  );
  const projectDir = gitProject(g.root, "proj-app");
  const f = fakeUpsert();
  withPath(g.bin, () =>
    publishDesign({ issue: "84", flow: FLOW, projectDir }, { upsertComment: f.upsertComment }),
  );
  assert.deepEqual(
    f.calls.map((c) => c.repo),
    ["owner/proj-app", "owner/proj-app"],
  );
  assert.ok(!g.calls().some((c) => c.includes("parent-bot")), g.calls().join(" | "));
});

void test("a pinned account that cannot be activated: nothing is written, both kinds fail with what to do", () => {
  const g = fakeGhRoot();
  const projectDir = gitProject(g.root, "app", { repo: "proj/app", ghUser: "proj-bot" });
  const r = withPath(g.bin, () => publishDesign({ issue: "84", flow: FLOW, projectDir }));
  assert.deepEqual(r.ids, {});
  assert.deepEqual(
    r.failed.map((x) => x.kind),
    ["design", "plan"],
  );
  for (const x of r.failed) {
    assert.match(
      x.error,
      /^nothing was written: pinned gh identity "proj-bot" could not be activated/,
    );
    assert.match(x.error, /gh auth login --user proj-bot/);
  }
  assert.ok(!g.calls().some((c) => c.includes("-X")), g.calls().join(" | "));
});

void test("a pinned account that is activated: the switch comes before the first write", () => {
  const g = fakeGhRoot({ switchOk: true });
  const projectDir = gitProject(g.root, "app", { repo: "proj/app", ghUser: "proj-bot" });
  const r = withPath(g.bin, () => publishDesign({ issue: "84", flow: FLOW, projectDir }));
  assert.deepEqual(r, { ids: { design: "7", plan: "7" }, failed: [] });
  const calls = g.calls();
  const sw = calls.indexOf("auth switch --user proj-bot");
  const write = calls.findIndex((c) => c.includes("-X"));
  assert.ok(sw >= 0 && sw < write, calls.join(" | "));
});

void test("one id saved for both kinds is passed to neither: each kind finds its own comment", () => {
  const f = fakeUpsert();
  publishDesign(
    { issue: "84", flow: { ...FLOW, published: { design: "5", plan: "5" } }, projectDir: "/x" },
    { upsertComment: f.upsertComment, target: REPO },
  );
  assert.deepEqual(
    f.calls.map((c) => c.id),
    [undefined, undefined],
  );
});

void test("a gh call that timed out fails the kind with the call to run again; no write happened", () => {
  /** @type {string[][]} */
  const calls = [];
  /** @param {string[]} args */
  const gh = (args) => {
    calls.push(args);
    return { status: 1, out: "", err: "gh timed out after 20000 ms and was stopped" };
  };
  const r = publishDesign(
    { issue: "84", flow: { ...FLOW, published: { design: "5" } }, projectDir: "/x" },
    { gh, target: REPO },
  );
  assert.deepEqual(r.ids, {});
  assert.equal(r.failed.length, 2);
  for (const x of r.failed) {
    assert.match(x.error, /gh timed out after 20000 ms/);
    assert.match(
      x.error,
      /run the design tool \(\{op:"publish", issue:84\}\) again; the approval stays saved/,
    );
  }
  assert.ok(!calls.some((a) => a.includes("-X")));
  assert.equal(PUBLISH_TIMEOUT_MS, 20_000);
});

void test("the comment goes to the PROJECT's repo, not the framework's, when gh resolves the repo", () => {
  const root = mkdtempSync(path.join(tmpdir(), "xeno-publish-"));
  const bin = path.join(root, "bin");
  const projectDir = path.join(root, "proj-app");
  mkdirSync(bin);
  mkdirSync(projectDir);
  // The fake gh names the repo after the dir it runs in: owner/<basename of cwd>.
  const fake = path.join(bin, "gh");
  writeFileSync(fake, '#!/bin/sh\necho "owner/$(basename "$(pwd -P)")"\n');
  chmodSync(fake, 0o755);
  withPath(bin, () => {
    const f = fakeUpsert();
    publishDesign({ issue: "84", flow: FLOW, projectDir }, { upsertComment: f.upsertComment });
    const frameworkRepo = `owner/${path.basename(process.cwd())}`;
    assert.notEqual(frameworkRepo, "owner/proj-app");
    assert.deepEqual(
      f.calls.map((c) => c.repo),
      ["owner/proj-app", "owner/proj-app"],
    );
  });
});

void test("G1 a project bound through a symlink uses the config at the physical repo root: its repo and its account", () => {
  const g = fakeGhRoot({ switchOk: true });
  const repoDir = gitProject(g.root, "repo-app", { repo: "proj/app", ghUser: "proj-bot" });
  mkdirSync(path.join(repoDir, "src"));
  mkdirSync(path.join(g.root, "links"));
  const projectDir = path.join(g.root, "links", "app");
  symlinkSync(path.join(repoDir, "src"), projectDir);
  const f = fakeUpsert();
  const r = withPath(g.bin, () =>
    publishDesign({ issue: "84", flow: FLOW, projectDir }, { upsertComment: f.upsertComment }),
  );
  assert.deepEqual(r.failed, []);
  assert.deepEqual(
    f.calls.map((c) => c.repo),
    ["proj/app", "proj/app"],
  );
  assert.ok(g.calls().includes("auth switch --user proj-bot"), g.calls().join(" | "));
});

/** A project dir whose own config pins `proj-bot`, and a fake `git` in `bin` that answers
 * every call with `script`. @param {string} script */
function brokenGit(script) {
  const g = fakeGhRoot({ switchOk: true });
  const projectDir = gitProject(g.root, "app", { ghUser: "proj-bot" });
  const fake = path.join(g.bin, "git");
  writeFileSync(fake, `#!/bin/sh\n${script}\n`);
  chmodSync(fake, 0o755);
  return { g, projectDir };
}

void test("G2 a git boundary lookup that fails with another error: refused, both kinds say to run publish again, no gh call at all", () => {
  const { g, projectDir } = brokenGit('echo "fatal: detected dubious ownership" >&2; exit 128');
  const r = withPath(g.bin, () => publishDesign({ issue: "84", flow: FLOW, projectDir }));
  assert.deepEqual(r.ids, {});
  assert.deepEqual(
    r.failed.map((x) => x.kind),
    ["design", "plan"],
  );
  for (const x of r.failed) {
    assert.match(x.error, /^nothing was written: the git repo of .* could not be read/);
    assert.match(x.error, /dubious ownership/);
    assert.match(x.error, /run the design tool \(\{op:"publish", issue:84\}\) again/);
  }
  assert.deepEqual(g.calls(), []);
});

void test("G2 a git boundary lookup that timed out: refused, both kinds say to run publish again, no write call", () => {
  const { g, projectDir } = brokenGit("exit 0");
  /** @type {string[][]} */
  const calls = [];
  /** @type {import("./design-publish.js").RunFn} */
  const stub = (cmd, args) => {
    calls.push([cmd, ...args]);
    return cmd === "git"
      ? { status: 1, out: "", err: "git timed out after 20000 ms and was stopped" }
      : { status: 0, out: "[]", err: "" };
  };
  const r = publishDesign({ issue: "84", flow: FLOW, projectDir }, { run: stub });
  assert.deepEqual(r.ids, {});
  assert.equal(r.failed.length, 2);
  for (const x of r.failed) {
    assert.match(x.error, /git timed out after 20000 ms and was stopped/);
    assert.match(x.error, /run the design tool \(\{op:"publish", issue:84\}\) again/);
  }
  assert.deepEqual(calls, [["git", "rev-parse", "--show-toplevel"]]);
  assert.deepEqual(g.calls(), []);
});

void test("G2 a folder git says is not in a git repository: its own config counts and the repo comes from the gh fallback", () => {
  const g = fakeGhRoot({ switchOk: true });
  const projectDir = path.join(g.root, "plain");
  mkdirSync(projectDir);
  writeFileSync(path.join(projectDir, ".issuekit.json"), '{"ghUser":"plain-bot"}');
  const f = fakeUpsert();
  const r = withPath(g.bin, () =>
    publishDesign({ issue: "84", flow: FLOW, projectDir }, { upsertComment: f.upsertComment }),
  );
  assert.deepEqual(r.failed, []);
  assert.deepEqual(
    f.calls.map((c) => c.repo),
    ["owner/plain", "owner/plain"],
  );
  assert.ok(g.calls().includes("auth switch --user plain-bot"), g.calls().join(" | "));
});

/** A `run` stub for the default wrapper: records [cmd, args, opts] and answers like git and gh.
 * @param {string} dir @param {{ switchOk: boolean }} o */
function recordingRun(dir, { switchOk }) {
  /** @type {{ line: string, timeout: unknown }[]} */
  const calls = [];
  const comment = JSON.stringify({
    issue_url: "https://api.github.com/repos/owner/app/issues/84",
    body: `${markOf("design")}\nold`,
  });
  /** @type {import("./design-publish.js").RunFn} */
  const stub = (cmd, args, opts) => {
    const line = [cmd, ...args].join(" ");
    calls.push({ line, timeout: opts?.timeout });
    /** @param {string} out */
    const ok = (out) => ({ status: 0, out, err: "" });
    if (cmd === "git") return ok(dir);
    if (line.includes("repo view")) return ok("owner/app");
    if (line.includes("auth switch"))
      return switchOk ? ok("") : { status: 1, out: "", err: "no such account" };
    if (line.includes("api user")) return ok("human");
    if (line.includes("-X POST")) return ok('{"id": 7}');
    if (line.includes("-X PATCH")) return ok("");
    if (line.endsWith("comments/5")) return ok(comment);
    return ok("[]");
  };
  return { calls, stub };
}

void test("G4 the default wrapper puts the publication timeout on EVERY git and gh call", () => {
  const root = mkdtempSync(path.join(tmpdir(), "xeno-timeout-"));
  // Every git and gh call goes through the injected stub: no real repository is needed.
  const projectDir = path.join(root, "app");
  mkdirSync(projectDir);
  writeFileSync(path.join(projectDir, ".issuekit.json"), JSON.stringify({ ghUser: "proj-bot" }));
  const dir = realOr(projectDir);
  const a = recordingRun(dir, { switchOk: true });
  const flow = { ...FLOW, published: { design: "5" } };
  const r = publishDesign({ issue: "84", flow, projectDir }, { run: a.stub });
  assert.deepEqual(r, { ids: { design: "5", plan: "7" }, failed: [] });
  const b = recordingRun(dir, { switchOk: false });
  publishDesign({ issue: "84", flow, projectDir }, { run: b.stub });
  const all = [...a.calls, ...b.calls];
  const want = [
    "git rev-parse --show-toplevel",
    "gh repo view",
    "gh auth switch --user proj-bot",
    "gh api user",
    "gh api repos/owner/app/issues/comments/5",
    "gh api -X PATCH repos/owner/app/issues/comments/5",
    "gh api repos/owner/app/issues/84/comments --paginate",
    "gh api -X POST repos/owner/app/issues/84/comments",
  ];
  for (const w of want)
    assert.ok(
      all.some((c) => c.line.startsWith(w)),
      `${w} not seen: ${all.map((c) => c.line).join(" | ")}`,
    );
  for (const c of all) assert.equal(c.timeout, PUBLISH_TIMEOUT_MS, c.line);
  assert.equal(a.calls.filter((c) => c.line.startsWith("git ")).length, 1, "one boundary lookup");
});
