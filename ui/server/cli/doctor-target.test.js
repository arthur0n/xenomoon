import { test } from "node:test";
import assert from "node:assert/strict";
import { doctorTarget } from "./doctor-target.js";

/** @param {string} name @param {string} dir @returns {import("./profiles.js").ProjectEntry} */
const entry = (name, dir) => ({ install: "/inst", name, dir, port: null });
const projects = [entry("alpha", "/w/alpha"), entry("beta", "/w/beta")];
const base = { cwd: "/here", projects };

test("--project=<name> beats a folder argument and GAME_DIR", () => {
  const t = doctorTarget({
    ...base,
    argv: ["/w/other", "--project=beta"],
    env: { GAME_DIR: "/g" },
  });
  assert.deepEqual(t, { dir: "/w/beta", how: "--project=beta" });
});

test("a folder argument beats GAME_DIR and resolves against cwd", () => {
  const t = doctorTarget({ ...base, argv: ["--x", "sub/app"], env: { GAME_DIR: "/g" } });
  assert.deepEqual(t, { dir: "/here/sub/app", how: "folder argument" });
});

test("GAME_DIR alone is the project", () => {
  assert.deepEqual(doctorTarget({ ...base, argv: [], env: { GAME_DIR: "/g" } }), {
    dir: "/g",
    how: "GAME_DIR",
  });
});

test("no project named: a refusal with the names and how to pick, never a default", () => {
  const t = doctorTarget({ ...base, argv: [], env: { GAME_DIR: "" } });
  assert.deepEqual(t, {
    refuse: [
      "doctor: no project named — nothing was checked.",
      "  projects: alpha, beta",
      "  Choose one: npm run doctor -- --project=<name>, or npm run doctor -- <project folder>.",
    ],
  });
});

test("an unknown --project name is a refusal that lists the names, even with a folder", () => {
  const t = doctorTarget({ ...base, argv: ["--project=gamma", "/w/x"], env: { GAME_DIR: "/g" } });
  assert.ok("refuse" in t);
  assert.equal(
    t.refuse[0],
    'doctor: no project named "gamma" in this install — nothing was checked.',
  );
  assert.equal(t.refuse[1], "  projects: alpha, beta");
});

test("an install without projects says (none)", () => {
  const t = doctorTarget({ cwd: "/", projects: [], argv: [], env: {} });
  assert.ok("refuse" in t);
  assert.equal(t.refuse[1], "  projects: (none)");
});
