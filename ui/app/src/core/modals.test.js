import { test } from "node:test";
import assert from "node:assert/strict";
import { makeModals } from "./modals.js";

void test("open, close and isOpen follow one window", () => {
  const m = makeModals();
  assert.equal(m.isOpen("settings"), false);
  m.open("settings");
  assert.equal(m.isOpen("settings"), true);
  assert.equal(m.isOpen("skills"), false);
  m.close("settings");
  assert.equal(m.isOpen("settings"), false);
});

void test("two windows open at once; closing one keeps the other", () => {
  const m = makeModals();
  m.open("skills");
  m.open("skill-setup");
  assert.equal(m.isOpen("skills"), true);
  assert.equal(m.isOpen("skill-setup"), true);
  m.close("skill-setup");
  assert.equal(m.isOpen("skills"), true);
  assert.equal(m.isOpen("skill-setup"), false);
});

void test("top is the open window opened last; closing it gives the one below", () => {
  const m = makeModals();
  assert.equal(m.top(), null);
  m.open("skills");
  m.open("skill-setup");
  m.open("skills"); // already open: stays below
  assert.equal(m.top(), "skill-setup");
  m.close("skill-setup");
  assert.equal(m.top(), "skills");
  m.close("skills");
  assert.equal(m.top(), null);
});

void test("opening an open window or closing a closed one notifies no one", () => {
  const m = makeModals();
  m.open("autonomous");
  const before = m.api.getState();
  let calls = 0;
  m.api.subscribe(() => calls++);
  m.open("autonomous");
  m.close("transcript");
  assert.equal(calls, 0);
  assert.equal(m.api.getState(), before);
});

void test("an unknown name is ignored", () => {
  const m = makeModals();
  const before = m.api.getState();
  let calls = 0;
  m.api.subscribe(() => calls++);
  m.open(/** @type {any} */ ("nope"));
  m.close(/** @type {any} */ ("nope"));
  assert.equal(calls, 0);
  assert.equal(m.api.getState(), before);
  assert.equal(m.isOpen(/** @type {any} */ ("nope")), false);
  assert.equal(Object.hasOwn(m.api.getState(), "nope"), false);
});
