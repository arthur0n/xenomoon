// #194: `git branch` is read the way git reads it — a listing creates nothing, a name or a copy does.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readCommand } from "./consequential.read.js";

test("a git branch listing is not branch creation, also in the contract chain", () => {
  for (const cmd of [
    "rtk git diff ui/lib/x.js | head -30; rtk git branch -vv | head -3",
    "git branch -v",
    "git branch -l",
    "git branch --merged",
    "git branch --contains HEAD",
    "git branch --sort=x",
    "git branch -u origin/main",
    "git branch --sort refname", // the value is not a name
    "git branch -tdirect", // the group stops at t: the `c` of "direct" is no copy
  ])
    assert.equal(readCommand(cmd).branchCreate, false, cmd);
});

test("a git branch that creates or copies still counts, a --no- form cancels its flag", () => {
  for (const cmd of [
    "git branch new",
    "git branch -v foo",
    "git branch -f foo",
    "git branch -c a b",
    "git branch -a -c a b",
    "git branch -r -C a b",
    "git branch -l --no-list foo",
    "git branch -d --no-delete foo",
    "git branch -tinherit foo main",
    "git branch -tdirect foo main",
  ])
    assert.equal(readCommand(cmd).branchCreate, true, cmd);
});
