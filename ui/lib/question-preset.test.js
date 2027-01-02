// question-preset.js (#124 row 10): the one option clamp, the preset fields, the answer lookup.
import { test } from "node:test";
import assert from "node:assert/strict";
import { answeredPreset, clampOptions, presetFields } from "./question-preset.js";

/** @typedef {import("./types.js").Task} Task */

test("clampOptions: strings stay strings, objects keep label and meaning, empty labels drop", () => {
  assert.equal(clampOptions(undefined), undefined);
  assert.equal(clampOptions([]), undefined);
  assert.deepEqual(
    clampOptions(["a", 3, { label: "b" }, { label: "c", meaning: "d" }, { label: "" }]),
    ["a", "3", { label: "b" }, { label: "c", meaning: "d" }],
  );
  assert.equal(clampOptions(Array.from({ length: 9 }, (_, i) => `${i}`))?.length, 8);
});

test("presetFields: only a known preset, an owner/name repo and a positive integer issue", () => {
  assert.deepEqual(presetFields({ preset: "way", repo: "acme/app", issue: "12" }), {
    preset: "way",
    repo: "acme/app",
    issue: 12,
  });
  assert.deepEqual(presetFields({ preset: "deploy", repo: "acme", issue: 0 }), {});
  assert.deepEqual(presetFields(undefined), {});
});

/** @param {Partial<Task>} t @returns {Task} */
const q = (t) => ({
  id: "t",
  title: "How far?",
  owner: "user",
  status: "done",
  kind: "question",
  preset: "how-far",
  repo: "acme/app",
  issue: 7,
  created: "2026-12-01T00:00:00.000Z",
  ...t,
});
const WANT = { preset: /** @type {const} */ ("how-far"), repo: "acme/app", issue: 7 };

test("answeredPreset: the newest answered match; repo case-insensitive; a tie takes the later", () => {
  const tasks = [
    q({ answer: "merged", created: "2026-12-02T00:00:00.000Z" }),
    q({ answer: "go live", created: "2026-12-03T00:00:00.000Z" }),
    q({ answer: "pull request opened", created: "2026-12-01T00:00:00.000Z" }),
    q({ status: "pending", created: "2026-12-09T00:00:00.000Z" }),
  ];
  assert.equal(answeredPreset(tasks, WANT), "go live");
  assert.equal(answeredPreset(tasks, { ...WANT, repo: "ACME/App" }), "go live");
  const tie = [q({ answer: "merged" }), q({ answer: "go live" })];
  assert.equal(answeredPreset(tie, WANT), "go live");
});

test("answeredPreset: another repo, issue or preset, a free question, or a bad want is null", () => {
  const tasks = [
    q({ answer: "a", repo: "other/app" }),
    q({ answer: "b", issue: 8 }),
    q({ answer: "c", preset: "way" }),
    q({ answer: "d", preset: undefined, repo: undefined, issue: undefined }),
    q({ answer: "e", kind: "objective" }),
  ];
  assert.equal(answeredPreset(tasks, WANT), null);
  assert.equal(answeredPreset([q({ answer: "x", issue: undefined })], { ...WANT, issue: 0 }), null);
});

test("presetFields (#151): every kind keeps its preset, the old three and the four setup kinds", () => {
  for (const preset of [
    "how-far",
    "way",
    "go-live",
    "develop",
    "branches",
    "worktree",
    "default-stop",
  ])
    assert.deepEqual(presetFields({ preset, repo: "acme/app", issue: 3 }), {
      preset,
      repo: "acme/app",
      issue: 3,
    });
});

test("presetFields (#151): an unknown kind is still stripped, also a near miss of a new one", () => {
  for (const preset of ["deploy", "Develop", "worktrees", "default_stop", "branch", ""])
    assert.deepEqual(presetFields({ preset, repo: "acme/app", issue: 3 }), {
      repo: "acme/app",
      issue: 3,
    });
});

test("answeredPreset (#151): a new kind is found, and never answers for another kind", () => {
  const tasks = [
    q({ answer: "main plus develop", preset: "develop" }),
    q({ answer: "merged", preset: "default-stop", created: "2026-12-02T00:00:00.000Z" }),
  ];
  assert.equal(answeredPreset(tasks, { ...WANT, preset: "develop" }), "main plus develop");
  assert.equal(answeredPreset(tasks, { ...WANT, preset: "default-stop" }), "merged");
  assert.equal(answeredPreset(tasks, { ...WANT, preset: "worktree" }), null);
  assert.equal(answeredPreset(tasks, WANT), null);
});

test("clampOptions: an upside and a downside are kept, trimmed and never cut; an empty one is left out (#350)", () => {
  const long = "x".repeat(200);
  assert.deepEqual(
    clampOptions([
      { label: "a", meaning: "m", upside: " more ", downside: long },
      { label: "b", upside: "  ", downside: 3 },
    ]),
    [{ label: "a", meaning: "m", upside: "more", downside: long }, { label: "b" }],
  );
});
