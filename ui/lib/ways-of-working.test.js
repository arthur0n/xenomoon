// ways-of-working.js (#124): closed set, one reader, one writer, the mapping.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { parseJSON } from "./json.js";
import { projectSettingsFile } from "./project-paths.js";
import { STOP_IDS, STOP_LABELS } from "./stop-points.js";
import {
  SETUP_QUESTIONS,
  WAYS,
  builtInWorktrees,
  developDefault,
  howFarOptions,
  installMain,
  landsOnMain,
  parseWaysOfWorking,
  proposeWays,
  readWaysOfWorking,
  sessionText,
  waysUseBranches,
  writeWaysOfWorking,
} from "./ways-of-working.js";

/** @param {(dir: string) => void} fn */
function withTmp(fn) {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "xm-ways-")));
  try {
    fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** @param {string} dir @param {unknown} obj */
function writeSettings(dir, obj) {
  mkdirSync(path.join(dir, ".xenomoon"), { recursive: true });
  writeFileSync(projectSettingsFile(dir), JSON.stringify(obj));
}

/** The settings file parsed. @param {string} dir @returns {Record<string, unknown>} */
const readFile = (dir) =>
  /** @type {Record<string, unknown>} */ (
    parseJSON(readFileSync(projectSettingsFile(dir), "utf8"))
  );

const PTM = /** @type {const} */ ({ way: "push-to-main", main: "main", goLive: "ci" });
const PIM = /** @type {const} */ ({ way: "pr-into-main", main: "main", goLive: "none" });
const PID = /** @type {const} */ ({
  way: "pr-into-develop",
  main: "main",
  develop: "develop",
  goLive: "ci",
});

test("parse: the three ways with valid branches pass; develop dropped outside pr-into-develop", () => {
  assert.deepEqual(parseWaysOfWorking(PTM), PTM);
  assert.deepEqual(parseWaysOfWorking(PIM), PIM);
  assert.deepEqual(parseWaysOfWorking(PID), PID);
  assert.deepEqual(parseWaysOfWorking({ ...PIM, develop: "dev", extra: 1 }), PIM);
});

test("parse: unknown way or goLive, or a non-object, is null", () => {
  assert.equal(parseWaysOfWorking({ ...PTM, way: "trunk" }), null);
  assert.equal(parseWaysOfWorking({ ...PTM, goLive: "deployed" }), null);
  assert.equal(parseWaysOfWorking({ ...PTM, goLive: undefined }), null);
  assert.equal(parseWaysOfWorking(null), null);
  assert.equal(parseWaysOfWorking([PTM]), null);
  assert.equal(parseWaysOfWorking("push-to-main"), null);
});

test("parse: pr-into-develop needs a develop that differs from main", () => {
  assert.equal(parseWaysOfWorking({ ...PID, develop: undefined }), null);
  assert.equal(parseWaysOfWorking({ ...PID, develop: "" }), null);
  assert.equal(parseWaysOfWorking({ ...PID, develop: "main" }), null);
});

test("parse: unsafe branch names are null (empty, leading -, .., shell chars, non-string)", () => {
  for (const bad of ["", "-main", "a..b", "ma in", "main;rm", "$(x)", 5]) {
    assert.equal(parseWaysOfWorking({ ...PTM, main: bad }), null, `main=${String(bad)}`);
    assert.equal(parseWaysOfWorking({ ...PID, develop: bad }), null, `develop=${String(bad)}`);
  }
  assert.deepEqual(parseWaysOfWorking({ ...PTM, main: "release/v1.2_x-y" }), {
    ...PTM,
    main: "release/v1.2_x-y",
  });
});

test("read: the recorded block; missing key, missing file or bad block is null", () => {
  withTmp((dir) => {
    assert.equal(readWaysOfWorking(dir), null);
    assert.equal(readWaysOfWorking(""), null);
    writeSettings(dir, { onboarded: true });
    assert.equal(readWaysOfWorking(dir), null);
    writeSettings(dir, { waysOfWorking: { ...PID, develop: "main" } });
    assert.equal(readWaysOfWorking(dir), null);
    writeSettings(dir, { waysOfWorking: PID });
    assert.deepEqual(readWaysOfWorking(dir), PID);
  });
});

test("read: a symlinked settings file is not followed (null, not the target's block)", () => {
  withTmp((dir) => {
    const other = path.join(dir, "other.json");
    writeFileSync(other, JSON.stringify({ waysOfWorking: PTM }));
    const proj = path.join(dir, "proj");
    mkdirSync(path.join(proj, ".xenomoon"), { recursive: true });
    symlinkSync(other, projectSettingsFile(proj));
    assert.equal(readWaysOfWorking(proj), null);
    // Shape pin: the same block in a real file reads back.
    writeSettings(dir, { waysOfWorking: PTM });
    assert.deepEqual(readWaysOfWorking(dir), PTM);
  });
});

test("write: a valid block is written whole, other keys kept, and reads back", () => {
  withTmp((dir) => {
    writeSettings(dir, { onboarded: true, waysOfWorking: PID });
    assert.equal(writeWaysOfWorking(dir, PIM), true);
    const raw = readFile(dir);
    assert.deepEqual(raw, { onboarded: true, waysOfWorking: PIM });
    assert.deepEqual(readWaysOfWorking(dir), PIM);
  });
});

test("write: an invalid value returns false and writes nothing", () => {
  withTmp((dir) => {
    writeSettings(dir, { waysOfWorking: PTM });
    const before = readFileSync(projectSettingsFile(dir), "utf8");
    assert.equal(writeWaysOfWorking(dir, { ...PTM, main: "-x" }), false);
    assert.equal(writeWaysOfWorking(dir, { ...PID, develop: undefined }), false);
    assert.equal(writeWaysOfWorking(dir, null), false);
    assert.equal(readFileSync(projectSettingsFile(dir), "utf8"), before);
  });
});

test("write: extra keys in the input never reach the file", () => {
  withTmp((dir) => {
    assert.equal(writeWaysOfWorking(dir, { ...PIM, develop: "dev", note: "x" }), true);
    const raw = readFile(dir);
    assert.deepEqual(raw.waysOfWorking, PIM);
  });
});

test("landsOnMain: main true, other branch false, null without ways or target", () => {
  assert.equal(landsOnMain("main", PID), true);
  assert.equal(landsOnMain("develop", PID), false);
  assert.equal(landsOnMain("feat/x", PTM), false);
  assert.equal(landsOnMain("main", null), null);
  assert.equal(landsOnMain("", PTM), null);
  assert.equal(landsOnMain(null, PTM), null);
});

// #151: howFarOptions now returns the route's stop points (stop-points.js), not the three old options.
test("howFarOptions (#151, #201): the route's stop ids and STOP_LABELS per way, all seven without a way, go live only on goLive ci", () => {
  const ids = (/** @type {import("./ways-of-working.js").WaysOfWorking | null} */ w) =>
    howFarOptions(w).map((o) => o.id);
  assert.deepEqual(ids({ ...PTM, goLive: "none" }), ["no-commit", "commit", "push"]);
  assert.deepEqual(ids(PTM), ["no-commit", "commit", "push", "live"]);
  assert.deepEqual(ids(PIM), ["no-commit", "commit", "push", "pr", "merged"]);
  assert.deepEqual(ids(PID), [...STOP_IDS, "live"]);
  assert.deepEqual(ids({ ...PID, goLive: "none" }), [...STOP_IDS]);
  assert.deepEqual(ids(null), [...STOP_IDS]);
  for (const w of [PTM, PIM, PID, null]) {
    for (const o of howFarOptions(w)) {
      assert.equal(o.label, STOP_LABELS[o.id]);
      assert.equal(o.label === "go live", w?.goLive === "ci" && o.id === "live");
    }
  }
});

test("howFarOptions (#151): meanings name the project's branches; no way gives the not-recorded meaning", () => {
  const w = { ...PID, main: "prod", develop: "dev" };
  const m = Object.fromEntries(howFarOptions(w).map((o) => [o.id, o.meaning]));
  assert.equal(m.merged, "Merged into `dev`; nothing reaches `prod`.");
  assert.equal(
    m["merged-main"],
    "`dev` merged into `prod`. It goes out with the next scheduled deploy.",
  );
  assert.equal(howFarOptions({ ...PTM, goLive: "none" })[2]?.meaning, "Pushed to `main`.");
  const msg = "This project has not recorded its way of working yet.";
  assert.deepEqual(
    howFarOptions(null).map((o) => o.meaning),
    STOP_IDS.map(() => msg),
  );
});

test("howFarOptions (#151): the project's defaultStop comes first, marked as the default; others keep route order", () => {
  const plain = howFarOptions(PIM);
  const got = howFarOptions({ ...PIM, defaultStop: "pr" });
  assert.deepEqual(
    got.map((o) => o.id),
    ["pr", "no-commit", "commit", "push", "merged"],
  );
  assert.equal(
    got[0]?.meaning,
    "Pull request into `main` opened, not merged. This is the project's default stop.",
  );
  assert.deepEqual(
    got.slice(1),
    plain.filter((o) => o.id !== "pr"),
  );
  assert.equal(got.filter((o) => /default stop/.test(o.meaning)).length, 1);
  assert.deepEqual(
    plain.map((o) => o.id),
    ["no-commit", "commit", "push", "pr", "merged"],
  );
});

test("sessionText: names the branches and the deploy, in Git terms only", () => {
  const ptm = sessionText(PTM);
  const pim = sessionText(PIM);
  const pid = sessionText({ ...PID, main: "prod", develop: "dev" });
  assert.match(ptm, /pushed directly to `main`/);
  assert.match(ptm, /CI workflow deploys/);
  assert.match(pim, /pull request into `main`/);
  assert.match(pim, /Nothing deploys after `main`/);
  assert.match(pid, /pull request into `dev`/);
  assert.match(pid, /`dev` is merged into `prod`/);
  for (const t of [ptm, pim, pid]) assert.doesNotMatch(t, /trunk|pr-main|staged|promotion/i);
});

test("sessionText: the pull-request ways delete the work branch at merge; push-to-main does not", () => {
  const rule = /work branch is deleted at merge, in the same task/;
  assert.match(sessionText(PIM), rule);
  assert.match(sessionText(PID), rule);
  assert.doesNotMatch(sessionText(PTM), rule);
});

test("setup questions: the closed set, in order, each option a label and a meaning", () => {
  assert.deepEqual(
    SETUP_QUESTIONS.way.options.map((o) => [o.id, o.label]),
    [
      ["push-to-main", "Push directly to main (POC, MVP, experiments)"],
      ["pr-into-main", "Branch, then pull request into main"],
      ["pr-into-develop", "Branch, then pull request into develop, then main"],
    ],
  );
  assert.deepEqual(
    SETUP_QUESTIONS["go-live"].options.map((o) => [o.id, o.label]),
    [
      ["ci", "A CI workflow deploys what lands on main"],
      ["none", "Nothing deploys after main"],
    ],
  );
  const all = [...SETUP_QUESTIONS.way.options, ...SETUP_QUESTIONS["go-live"].options];
  for (const o of all) assert.ok(o.meaning.length > 0 && !o.meaning.includes("\n"), o.id);
  for (const o of all)
    assert.doesNotMatch(`${o.label} ${o.meaning}`, /\b(trunk|pr-main|staged)\b/i);
  // Every option id is a value the block accepts.
  for (const o of SETUP_QUESTIONS.way.options)
    assert.ok(parseWaysOfWorking({ way: o.id, main: "main", develop: "develop", goLive: "ci" }));
  for (const o of SETUP_QUESTIONS["go-live"].options)
    assert.ok(parseWaysOfWorking({ way: "push-to-main", main: "main", goLive: o.id }));
});

// #151: the setup questions are now asked one at a time, by ask kind.
test("sessionText: no recorded way asks the setup questions one at a time before any push or merge", () => {
  const t = sessionText(null);
  assert.match(t, /one at a time/);
  assert.match(t, /kind develop, then branches, then worktree, then default-stop, then go-live/);
  assert.match(t, /before any push or merge/);
});

test("read and write: a whitespace, @{ or non-string branch is refused, nothing written", () => {
  withTmp((dir) => {
    for (const bad of ["ma in", "main\n", "@{u}", "a@{b}", 5, null, ["main"]]) {
      writeSettings(dir, { waysOfWorking: { ...PTM, main: bad } });
      assert.equal(readWaysOfWorking(dir), null, `read main=${JSON.stringify(bad)}`);
    }
    writeSettings(dir, { onboarded: true });
    const before = readFileSync(projectSettingsFile(dir), "utf8");
    for (const bad of ["ma in", "@{u}", 5]) {
      assert.equal(writeWaysOfWorking(dir, { ...PID, develop: bad }), false);
    }
    assert.equal(readFileSync(projectSettingsFile(dir), "utf8"), before);
  });
});

// Each case probed with `git check-ref-format --branch <name>` (git 2.51): bad exit 128, good exit 0.
test("parse: a name git check-ref-format --branch refuses is refused; valid names pass", () => {
  const bad = ["/main", "main/", "a//b", ".x", "x/.y", "main.lock", "feat/x.lock", "main.", "HEAD"];
  for (const name of bad) {
    assert.equal(parseWaysOfWorking({ ...PTM, main: name }), null, `main=${name}`);
  }
  for (const name of ["main", "develop", "release/2026.12", "feat/x-y_z"]) {
    assert.deepEqual(parseWaysOfWorking({ ...PTM, main: name }), { ...PTM, main: name });
  }
});

test("howFarOptions and sessionText never use the retired words, for every way x goLive", () => {
  const retired = /\b(trunk|pr-main|staged|deployed)\b/i;
  const all = [];
  for (const goLive of /** @type {const} */ (["ci", "none"])) {
    for (const w of [
      { ...PTM, goLive },
      { ...PIM, goLive },
      { ...PID, goLive },
    ]) {
      all.push(sessionText(w), ...howFarOptions(w).flatMap((o) => [o.label, o.meaning]));
    }
  }
  all.push(sessionText(null), ...howFarOptions(null).map((o) => o.meaning));
  // #151: the route's stop points (3 + 5 + 7 per goLive, + 3 live points under ci, #201), label
  // and meaning each, + 6 texts; null: 1 + 7.
  assert.equal(all.length, 2 * 15 * 2 + 3 * 2 + 6 + 8);
  for (const t of all) assert.doesNotMatch(t, retired);
});

test("proposeWays: detected branch is main; deploy scan proposes ci, none without it", () => {
  assert.deepEqual(
    proposeWays({ way: "pr-into-main", branch: "master", deployWorkflows: ["d.yml"] }),
    {
      way: "pr-into-main",
      main: "master",
      goLive: "ci",
    },
  );
  assert.deepEqual(proposeWays({ way: "push-to-main", branch: "main", deployWorkflows: [] }), {
    way: "push-to-main",
    main: "main",
    goLive: "none",
  });
  assert.equal(proposeWays({ way: "pr-main", branch: "main", deployWorkflows: [] }), null);
  assert.equal(proposeWays({ way: "push-to-main", branch: "-x", deployWorkflows: [] }), null);
});

test("develop: an existing develop or development branch, else develop, never main", () => {
  assert.equal(developDefault([], "main"), "develop");
  assert.equal(developDefault(["main", "development"], "main"), "development");
  assert.equal(developDefault(["development", "develop"], "main"), "develop");
  assert.equal(developDefault(["develop", "development"], "develop"), "development");
  assert.equal(developDefault([], "develop"), null);
  const p = proposeWays({
    way: "pr-into-develop",
    branch: "main",
    deployWorkflows: [],
    branches: ["development"],
  });
  assert.equal(p?.develop, "development");
});

test("proposeWays: the answered go live and develop win over the scan and the default", () => {
  const facts = { branch: "main", deployWorkflows: ["d.yml"], branches: ["development"] };
  assert.equal(proposeWays({ ...facts, way: "pr-into-main", goLive: "none" })?.goLive, "none");
  assert.equal(proposeWays({ ...facts, way: "pr-into-main" })?.goLive, "ci");
  const dev = proposeWays({ ...facts, way: "pr-into-develop", develop: "staging" });
  assert.equal(dev?.develop, "staging");
  assert.equal(proposeWays({ ...facts, way: "pr-into-develop", develop: "main" }), null);
  assert.equal(proposeWays({ ...facts, way: "pr-into-main", goLive: "deploy" }), null);
});

test("installMain: a verified default is kept, no question needed", () => {
  assert.equal(installMain({ verified: "trunk", branches: [] }), "trunk");
  assert.equal(installMain({ verified: "-x", branches: ["-x"] }), null);
});

test("installMain: an unverified main is never a guess — only an answer naming a branch", () => {
  const branches = ["trunk", "feature/a", "-x"];
  assert.equal(installMain({ verified: null, branches }), null);
  assert.equal(installMain({ verified: null, answer: "", branches }), null);
  assert.equal(installMain({ verified: null, answer: "main", branches }), null);
  assert.equal(installMain({ verified: null, answer: "-x", branches }), null);
  assert.equal(installMain({ verified: null, answer: " trunk ", branches }), "trunk");
});

test("proposeWays: an unknown main (null) records nothing, never a guessed main", () => {
  assert.equal(proposeWays({ way: "push-to-main", branch: null, deployWorkflows: [] }), null);
});

test("ways: every entry carries branches, WAYS and the setup options follow the entries in order", () => {
  const options = SETUP_QUESTIONS.way.options;
  assert.deepEqual(
    options.map((o) => [o.id, o.branches]),
    [
      ["push-to-main", false],
      ["pr-into-main", true],
      ["pr-into-develop", true],
    ],
  );
  assert.deepEqual([...WAYS], ["push-to-main", "pr-into-main", "pr-into-develop"]);
  assert.deepEqual(
    options.map((o) => o.id),
    [...WAYS],
  );
});

test("parse: worktree false is kept; true, the string false or null is refused as null; absent stays absent", () => {
  assert.deepEqual(parseWaysOfWorking({ ...PIM, worktree: false }), { ...PIM, worktree: false });
  assert.deepEqual(parseWaysOfWorking({ ...PID, worktree: false }), { ...PID, worktree: false });
  for (const bad of [true, "false", null]) {
    assert.equal(parseWaysOfWorking({ ...PIM, worktree: bad }), null);
    assert.equal(parseWaysOfWorking({ ...PTM, worktree: bad }), null);
  }
  assert.equal("worktree" in (parseWaysOfWorking(PIM) ?? {}), false);
});

test("waysUseBranches and builtInWorktrees: per way, worktree false only turns worktrees off, null is false", () => {
  assert.equal(waysUseBranches(PTM), false);
  assert.equal(waysUseBranches(PIM), true);
  assert.equal(waysUseBranches(PID), true);
  assert.equal(waysUseBranches(null), false);
  assert.equal(builtInWorktrees(PTM), false);
  assert.equal(builtInWorktrees({ ...PTM, worktree: false }), false);
  assert.equal(builtInWorktrees(PIM), true);
  assert.equal(builtInWorktrees(PID), true);
  assert.equal(builtInWorktrees({ ...PIM, worktree: false }), false);
  assert.equal(builtInWorktrees({ ...PID, worktree: false }), false);
  assert.equal(builtInWorktrees(null), false);
});
