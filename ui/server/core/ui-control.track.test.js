// #197: the server gate refuses a hand-typed branch that would track a base, naming
// `issuekit worktree`, for the main agent and a sub-agent; a branch with --no-track is not refused.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

// config.js resolves PROJECT_DIR at import: point it at a throwaway project first.
const wsRoot = mkdtempSync(path.join(tmpdir(), "xm-uicontrol-track-"));
const project = path.join(wsRoot, "app");
mkdirSync(project);
process.env.GAME_DIR = project;
after(() => {
  rmSync(wsRoot, { recursive: true, force: true });
});

const { classifyConsequential } = await import("./ui-control.js");
const { getActionPolicy } = await import("./config.js");
const { TRACK_BASE_DENY } = await import("../../lib/consequential.track.js");

test("a branch that would track a base is denied for every agent, naming issuekit worktree", () => {
  for (const agent of ["main", "developer"]) {
    const r = classifyConsequential("git checkout -B x origin/main", getActionPolicy(), agent);
    assert.ok(r.denials.includes(TRACK_BASE_DENY), agent);
    assert.ok(r.denials.join("\n").includes("issuekit worktree <N>"), agent);
  }
});

test("a branch made with --no-track is not denied", () => {
  const r = classifyConsequential("git branch --no-track x origin/develop", getActionPolicy(), "main"); // prettier-ignore
  assert.ok(!r.denials.includes(TRACK_BASE_DENY));
});
