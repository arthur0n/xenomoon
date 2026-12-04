// Persona briefs: the researcher asks for a facts-only answer in three fixed parts (#119);
// the critic keeps its verdict.
import { test } from "node:test";
import assert from "node:assert/strict";
import { researcher } from "./persona.js";
import { critic } from "../critic/persona.js";

test("researcher asks for exactly the three headings Answer, Sources, Unstated", () => {
  assert.match(researcher.brief, /exactly three parts/);
  for (const heading of ["Answer", "Sources", "Unstated"]) {
    assert.ok(researcher.brief.includes(`'${heading}'`), `missing heading ${heading}`);
  }
});

test("researcher asks for no recommendation", () => {
  assert.doesNotMatch(researcher.brief, /end with a short recommendation/i);
  assert.match(researcher.brief, /no recommendation/);
});

test("critic still asks for its verdict", () => {
  assert.match(critic.brief, /verdict \(holds \/ weak \/ refuted\)/);
});
