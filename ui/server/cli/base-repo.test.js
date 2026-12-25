// base-repo.js (#236 slice 1): which addresses are a base repo (https or ssh, no password or
// token), the one writer and reader of `baseRepo`, and that no agent's edit tool may write the
// settings file that holds it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, realpathSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { baseRepoProblem, readBaseRepo, writeBaseRepo } from "./base-repo.js";
import { protectedStateFile } from "../../lib/project-paths.js";

void test("https and ssh addresses pass", () => {
  for (const a of [
    "https://github.com/acme-tmpl/alpha-app.git",
    "git@github.com:acme-tmpl/alpha-app.git",
    "ssh://git@github.com/acme-tmpl/alpha-app.git",
  ])
    assert.equal(baseRepoProblem(a), "", a);
});

void test("a password, a token, another scheme or a too-long address is refused", () => {
  for (const a of [
    "https://bot:secret@github.com/acme-tmpl/alpha-app.git",
    "https://ghp_token@github.com/acme-tmpl/alpha-app.git",
    "ssh://git:secret@github.com/acme-tmpl/alpha-app.git",
    "http://github.com/acme-tmpl/alpha-app.git",
    "git://github.com/acme-tmpl/alpha-app.git",
    "file:///srv/alpha-app.git",
    "/srv/alpha-app.git",
    "https://github.com/acme-tmpl/alpha app.git",
    `https://github.com/acme-tmpl/${"a".repeat(120)}.git`,
  ])
    assert.notEqual(baseRepoProblem(a), "", a);
});

void test("a query string or a fragment is refused (it may carry a token)", () => {
  for (const a of [
    "https://github.com/acme-tmpl/alpha-app.git?access_token=abc",
    "https://github.com/acme-tmpl/alpha-app.git#abc",
    "ssh://git@github.com/acme-tmpl/alpha-app.git?x=1",
    "git@github.com:acme-tmpl/alpha-app.git#abc",
  ])
    assert.equal(baseRepoProblem(a), "it carries a query string or a fragment", a);
});

void test("one writer: per code repo, other keys kept, a refused address writes nothing; the reader says unasked, set or none", () => {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "xeno-base-repo-cli-")));
  mkdirSync(path.join(dir, ".xenomoon"));
  const file = path.join(dir, ".xenomoon", "settings.json");
  writeFileSync(file, JSON.stringify({ onboarded: true }));
  assert.deepEqual(readBaseRepo(dir, "acme-co/alpha-app"), { state: "unasked" });
  assert.match(
    writeBaseRepo(dir, "acme-co/alpha-app", "https://bot:pw@github.com/x/y.git"),
    /password/,
  );
  assert.equal(
    writeBaseRepo(dir, "Acme-Co/Alpha-App", "git@github.com:acme-tmpl/alpha-app.git"),
    "",
  );
  assert.equal(writeBaseRepo(dir, "acme-co/alpha-site", null), "");
  const raw = /** @type {unknown} */ (JSON.parse(readFileSync(file, "utf8")));
  assert.deepEqual(raw, {
    onboarded: true,
    baseRepo: {
      "acme-co/alpha-app": "git@github.com:acme-tmpl/alpha-app.git",
      "acme-co/alpha-site": null,
    },
  });
  assert.deepEqual(readBaseRepo(dir, "ACME-CO/alpha-app"), { state: "set", address: "git@github.com:acme-tmpl/alpha-app.git" }); // prettier-ignore
  assert.deepEqual(readBaseRepo(dir, "acme-co/alpha-site"), { state: "none" });
});

void test("a broken baseRepo value stops the reader and the writer, naming the file", () => {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "xeno-base-repo-bad-")));
  mkdirSync(path.join(dir, ".xenomoon"));
  const file = path.join(dir, ".xenomoon", "settings.json");
  writeFileSync(file, JSON.stringify({ baseRepo: { "acme-co/alpha-app": "http://x/y.git" } }));
  assert.throws(() => readBaseRepo(dir, "acme-co/alpha-app"), /settings\.json: "baseRepo" of acme-co\/alpha-app is refused/); // prettier-ignore
  assert.match(writeBaseRepo(dir, "acme-co/alpha-site", null), /settings\.json/);
});

void test("an agent's edit tool cannot write the settings file: it is a protected state file", () => {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "xeno-base-repo-edit-")));
  assert.equal(
    protectedStateFile(path.join(dir, ".xenomoon", "settings.json"), dir),
    "settings.json",
  );
});
