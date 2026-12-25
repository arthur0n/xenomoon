// The /skill-doctor table parser of the weekly Mac check (#260), on answers of the real shape.
import { test } from "node:test";
import assert from "node:assert/strict";
import { skillDoctorPoints } from "./mac-check.js";
import { SKILL_CLEAN, SKILL_UNUSED } from "./mac-check-test-support.js";

test("skillDoctorPoints: rows with context ~N and 0× uses, up to the table's end; no header row is unreadable", () => {
  assert.deepEqual(skillDoctorPoints(SKILL_CLEAN), []);
  assert.deepEqual(skillDoctorPoints(SKILL_UNUSED), [
    "skill:beta-skill",
    "skill:alpha-pack:gamma-skill",
  ]);
  assert.equal(skillDoctorPoints("Skills loaded this session\n\n"), null, "title only");
  assert.equal(skillDoctorPoints("  beta-skill  userSettings  ~80  -  0×  never\n"), null);
  assert.equal(
    skillDoctorPoints("  skill  source  uses\n  beta-skill  user  0×\n"),
    null,
    "no context",
  );
});
