// yamlProblems (#224): a frontmatter real YAML refuses, one it reads differently from the library
// reader, and a clean one. Fake values only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { yamlProblems } from "./frontmatter-yaml.js";

const doc = (/** @type {string} */ fm) => `---\n${fm}\n---\n\nbody\n`;

test("a frontmatter real YAML refuses is named", () => {
  const problems = yamlProblems(doc("type: decisions\ndescription: `code` first: then more"));
  assert.equal(problems.length, 1);
  assert.match(problems[0] ?? "", /^real YAML refuses the frontmatter: /);
});

test("a value real YAML reads differently is named with both reads", () => {
  assert.deepEqual(yamlProblems(doc("description: Keep text # including this\ntags: [a, b]")), [
    'real YAML reads `description` as "Keep text", the library reader as "Keep text # including this"',
  ]);
  assert.equal(yamlProblems(doc("status: true")).length, 1);
  assert.equal(yamlProblems(doc("tags: [a, 42]")).length, 1);
});

test("a clean frontmatter, and a text without one, have no problem", () => {
  const clean = "type: decisions\ntags: [a, 'b, c']\ngenerated: { by: human:x, at: 2026-01-01T00:00:00Z }"; // prettier-ignore
  assert.deepEqual(yamlProblems(doc(clean)), []);
  assert.deepEqual(yamlProblems("no frontmatter here\n"), []);
});
