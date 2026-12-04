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
