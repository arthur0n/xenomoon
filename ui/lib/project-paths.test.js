// projectLogDir (#62): the project-side log dir path.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import {
  projectLogDir,
  protectedStateDeny,
  protectedStateFile,
  realAsFarAsExists,
  realPathOr,
  STATE_NAMES,
} from "./project-paths.js";

test("projectLogDir puts logs under <project>/.xenomoon/logs", () => {
  assert.equal(projectLogDir("/a/b"), "/a/b/.xenomoon/logs");
});

test("projectLogDir joins a relative input without resolving it", () => {
  assert.equal(projectLogDir("a/b"), "a/b/.xenomoon/logs");
});

// protectedStateFile (#124): tasks.json / settings.json of the project's .xenomoon, however named.
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const root = mkdtempSync(path.join(tmpdir(), "xm-state-"));
const proj = path.join(root, "proj");
mkdirSync(path.join(proj, ".xenomoon"), { recursive: true });
writeFileSync(path.join(proj, ".xenomoon", "tasks.json"), "{}");
symlinkSync(proj, path.join(root, "link"));
after(() => {
  rmSync(root, { recursive: true, force: true });
});

test("protectedStateFile names tasks.json and settings.json by absolute, relative and .. paths", () => {
  assert.equal(protectedStateFile(path.join(proj, ".xenomoon/tasks.json"), proj), "tasks.json");
  assert.equal(protectedStateFile(".xenomoon/settings.json", proj), "settings.json");
  assert.equal(protectedStateFile("src/../.xenomoon/tasks.json", proj), "tasks.json");
  assert.equal(
    protectedStateFile("../.xenomoon/tasks.json", proj, path.join(proj, "src")),
    "tasks.json",
  );
});

test("protectedStateFile sees through a symlinked project dir, existing file or not", () => {
  const link = path.join(root, "link");
  assert.equal(protectedStateFile(path.join(link, ".xenomoon/tasks.json"), proj), "tasks.json");
  assert.equal(
    protectedStateFile(path.join(link, ".xenomoon/settings.json"), proj),
    "settings.json",
  );
});

test("realPathOr resolves an existing symlink and hands a missing path to the caller's fallback", () => {
  assert.equal(
    realPathOr(path.join(root, "link"), () => "unused"),
    realPathOr(proj, () => ""),
  );
  const missing = path.join(root, "link", "no", "..", "gone");
  assert.equal(
    realPathOr(missing, (x) => x),
    missing,
  );
  assert.equal(realPathOr(missing, path.normalize), path.join(root, "link", "gone"));
  assert.equal(
    realPathOr("no-such-rel", (x) => path.resolve(x)),
    path.resolve("no-such-rel"),
  );
});

test("protectedStateFile leaves other .xenomoon files and other projects alone", () => {
  assert.equal(protectedStateFile(".xenomoon/debrief-queue.md", proj), null);
  assert.equal(protectedStateFile(".xenomoon/handoffs/tasks.json", proj), null);
  assert.equal(protectedStateFile(path.join(root, "other/.xenomoon/tasks.json"), proj), null);
  assert.equal(protectedStateFile(undefined, proj), null);
});

test("protectedStateFile refuses a descendant's .xenomoon/tasks.json and settings.json, created or not", () => {
  assert.equal(protectedStateFile(path.join(proj, "app/.xenomoon/tasks.json"), proj), "tasks.json");
  assert.equal(protectedStateFile("app/.xenomoon/settings.json", proj), "settings.json");
  assert.equal(
    protectedStateFile(path.join(root, "link/app/x/.xenomoon/tasks.json"), proj),
    "tasks.json",
  );
  assert.equal(protectedStateFile("app/.xenomoon/debrief-queue.md", proj), null);
});

test("protectedStateFile matches .xenomoon, tasks.json and settings.json in any case", () => {
  assert.equal(protectedStateFile(path.join(proj, ".XENOMOON/Tasks.json"), proj), "tasks.json");
  assert.equal(protectedStateFile(".XENOMOON/Tasks.json", proj), "tasks.json");
  assert.equal(protectedStateFile(".xenomoon/SETTINGS.JSON", proj), "settings.json");
  assert.equal(protectedStateFile("app/.Xenomoon/Settings.json", proj), "settings.json");
  assert.equal(protectedStateFile(".XENOMOON/debrief-queue.md", proj), null);
  assert.equal(protectedStateFile("Tasks.json", proj), null);
  assert.equal(protectedStateFile("src/TASKS.JSON", proj), null);
});

test("protectedStateFile keeps the project root when the typed path differs only in case", () => {
  const upper = path.join(root, "PROJ");
  let caseInsensitive = true;
  try {
    realPathOr(upper, () => {
      throw new Error("missing");
    });
  } catch {
    caseInsensitive = false;
  }
  if (!caseInsensitive) return; // a case-sensitive disk: PROJ is another folder, nothing to prove
  assert.equal(protectedStateFile(path.join(upper, ".xenomoon/tasks.json"), proj), "tasks.json");
  assert.equal(
    protectedStateFile(path.join(upper, ".XENOMOON/SETTINGS.JSON"), proj),
    "settings.json",
  );
});

test("protectedStateDeny names what to use instead", () => {
  assert.match(protectedStateDeny("tasks.json"), /mcp__ui__tasks/);
  assert.match(protectedStateDeny("settings.json"), /setup\s+questions/);
});

test("protectedStateFile protects the owner board's tree: a child-bound session's workspace-root tasks.json", () => {
  const ws = path.join(root, "ws");
  const child = path.join(ws, "app");
  mkdirSync(child, { recursive: true });
  const rootBoard = path.join(ws, ".xenomoon", "tasks.json");
  assert.equal(protectedStateFile(rootBoard, child), null, "shape: above PROJECT_DIR, no boardDir");
  assert.equal(protectedStateFile(rootBoard, child, child, ws), "tasks.json");
  assert.equal(protectedStateFile("../.xenomoon/settings.json", child, child, ws), "settings.json");
  assert.equal(protectedStateFile(path.join(ws, "README.md"), child, child, ws), null);
});

test("protectedStateFile refuses the target of a symlinked state file", () => {
  const p = path.join(root, "linked");
  mkdirSync(path.join(p, ".xenomoon"), { recursive: true });
  writeFileSync(path.join(p, "board-data.json"), "[]");
  symlinkSync("../board-data.json", path.join(p, ".xenomoon", "tasks.json"));
  assert.equal(protectedStateFile(path.join(p, "board-data.json"), p), "tasks.json");
  assert.equal(protectedStateFile("board-data.json", p), "tasks.json");
  assert.equal(protectedStateFile(".xenomoon/tasks.json", p), "tasks.json", "the link itself");
  writeFileSync(path.join(p, "other.json"), "[]");
  assert.equal(protectedStateFile("other.json", p), null);
});

// #159: the owner's pause file is state too — only the tasks tool's ops "pause" / "continue" write it.
test("protectedStateFile names pause.json of any project .xenomoon, in any case", () => {
  assert.equal(protectedStateFile(path.join(proj, ".xenomoon/pause.json"), proj), "pause.json");
  assert.equal(protectedStateFile(".XENOMOON/Pause.JSON", proj), "pause.json");
  assert.equal(protectedStateFile("app/.xenomoon/pause.json", proj), "pause.json");
  assert.equal(protectedStateFile("pause.json", proj), null);
});

test("protectedStateDeny for pause.json names the ops that set and end the pause", () => {
  const msg = protectedStateDeny("pause.json");
  assert.match(msg, /Direct edits of \.xenomoon\/pause\.json are refused/);
  assert.match(msg, /ops "pause" and "continue"/);
});

// #214: the spawn marks are state too — only the stream tracker writes them.
test("STATE_NAMES lists the four state files", () => {
  assert.deepEqual(
    [...STATE_NAMES],
    ["tasks.json", "settings.json", "pause.json", "spawn-marks.json"],
  );
});

test("protectedStateFile names spawn-marks.json; its refusal says the server writes it", () => {
  assert.equal(
    protectedStateFile(path.join(proj, ".xenomoon/spawn-marks.json"), proj),
    "spawn-marks.json",
  );
  assert.equal(protectedStateFile(".XENOMOON/Spawn-Marks.JSON", proj), "spawn-marks.json");
  assert.equal(protectedStateFile("spawn-marks.json", proj), null);
  const msg = protectedStateDeny("spawn-marks.json");
  assert.match(msg, /Direct edits of \.xenomoon\/spawn-marks\.json are refused/);
  assert.match(msg, /server records each agent spawn/);
});

// #170: an injected realpath resolves the nearest existing ancestor and keeps the missing tail.
test("realAsFarAsExists with an injected realpath: nearest existing parent's real path plus the gone part", () => {
  // /virt exists only in the fake: the disk's realpath would leave these paths as they are.
  const realpath = (/** @type {string} */ p) => {
    if (p.startsWith("/virt/wt")) throw Object.assign(new Error("gone"), { code: "ENOENT" });
    return p.replace(/^\/virt/, "/real/virt");
  };
  assert.equal(realAsFarAsExists("/virt/wt/sub", realpath), "/real/virt/wt/sub");
  assert.equal(realAsFarAsExists("/virt/x", realpath), "/real/virt/x");
});
