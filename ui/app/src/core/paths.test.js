// Pure tests of the one path-shortening rule (paths.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { shortenPath } from "./paths.js";

void test("shorten: a sibling folder (-, digit, .) stays in full", () => {
  const cmd = "rm -rf /work/app-prod /work/app2 /work/app.bak /work/app_x";
  assert.equal(shortenPath(cmd, { project: "/work/app" }), cmd);
});

void test("shorten: the folder as a whole path is cut, bare, quoted or before a file", () => {
  assert.equal(shortenPath("cat /work/app/src/a.js", { project: "/work/app" }), "cat src/a.js");
  assert.equal(shortenPath("cd /work/app && ls", { project: "/work/app" }), "cd . && ls");
  assert.equal(shortenPath('ls "/work/app"', { project: "/work/app" }), 'ls "."');
  assert.equal(shortenPath("/work/app", { project: "/work/app" }), ".");
});

void test("shorten: a longer path ending in the folder is not cut (left boundary)", () => {
  const cmd = "ls /data/work/app x/work/app/a.js";
  assert.equal(shortenPath(cmd, { project: "/work/app" }), cmd);
});

void test("shorten: a folder with regex characters and a space is matched as text", () => {
  const dir = "/w/a.b+(c) d";
  assert.equal(shortenPath(`ls '${dir}/x' ${dir}`, { project: dir }), "ls 'x' .");
  assert.equal(shortenPath("ls /w/aXbc d", { project: dir }), "ls /w/aXbc d");
  assert.equal(shortenPath(`ls ${dir}x ${dir}.bak`, { project: dir }), `ls ${dir}x ${dir}.bak`);
});

void test("shorten: an astral letter, a combining mark or an emoji after the folder keeps it", () => {
  for (const tail of ["\u{10400}", "́", "\u{1F600}", "\u{1F600}/x"]) {
    const cmd = `rm -rf /work/app${tail}`;
    assert.equal(shortenPath(cmd, { project: "/work/app" }), cmd);
  }
});

void test("shorten: an astral letter before the folder keeps it (left boundary)", () => {
  const cmd = "ls \u{10400}/work/app/x \u{1F600}/work/app";
  assert.equal(shortenPath(cmd, { project: "/work/app" }), cmd);
});

void test("shorten: = and : are separators; ~ @ \\ + $ before the folder are not", () => {
  const dir = "/work/app";
  assert.equal(
    shortenPath(`x --out=${dir}/b PATH=${dir}:/bin`, { project: dir }),
    "x --out=b PATH=.:/bin",
  );
  const kept = `ls ~${dir} @${dir}/a \\${dir} +${dir} $${dir}`;
  assert.equal(shortenPath(kept, { project: dir }), kept);
});

void test("shorten: the folder / shortens nothing; a trailing / on the folder is ignored", () => {
  assert.equal(shortenPath("rm -rf / /etc", { project: "/" }), "rm -rf / /etc");
  assert.equal(shortenPath("cat /work/app/a /work/app", { project: "/work/app/" }), "cat a .");
  assert.equal(shortenPath("ls /work/app-prod", { project: "/work/app/" }), "ls /work/app-prod");
});

void test("shorten: 200 000 characters of sibling folders stay in full, quickly", () => {
  const cmd = "/work/app-".repeat(20_000);
  const t0 = performance.now();
  assert.equal(shortenPath(cmd, { project: "/work/app" }), cmd);
  assert.ok(performance.now() - t0 < 1000);
});

void test("shorten: the same 200 000 characters with both folders stay in full, quickly", () => {
  const cmd = "/work/app-".repeat(20_000);
  const t0 = performance.now();
  assert.equal(shortenPath(cmd, { project: "/work/app", install: "/opt/xm" }), cmd);
  assert.ok(performance.now() - t0 < 1000);
});

void test("shorten: an empty or missing folder shortens nothing", () => {
  assert.equal(shortenPath("ls /work/app", { project: "" }), "ls /work/app");
  assert.equal(shortenPath("ls /work/app", { project: undefined }), "ls /work/app");
});

void test("shorten: the longer folder wins where the project sits inside the install", () => {
  const folders = { project: "/a/install/projects/p", install: "/a/install" };
  assert.equal(shortenPath("/a/install/projects/p/src/x.js", folders), "src/x.js");
  assert.equal(shortenPath("/a/install/plugin/docs/x.md", folders), "plugin/docs/x.md");
  assert.equal(shortenPath("/a/install/projects/p", folders), ".");
});

void test("shorten: the longer folder wins whichever key holds it", () => {
  const folders = { project: "/a/install", install: "/a/install/projects/p" };
  assert.equal(shortenPath("/a/install/projects/p/src/x.js", folders), "src/x.js");
});

void test("shorten: both folders are cut inside one shell command", () => {
  const folders = { project: "/a/install/projects/p", install: "/a/install" };
  const cmd = "cp /a/install/plugin/x.md /a/install/projects/p/src && cd /a/install";
  assert.equal(shortenPath(cmd, folders), "cp plugin/x.md src && cd .");
});

void test("shorten: the install folder alone is cut; a sibling of it stays in full", () => {
  assert.equal(shortenPath("cat /a/install/x.md", { install: "/a/install" }), "cat x.md");
  const cmd = "ls /a/install2/x /a/install-old /data/a/install/x";
  assert.equal(shortenPath(cmd, { project: "/a/proj", install: "/a/install" }), cmd);
});

void test("shorten: text naming neither folder is returned unchanged", () => {
  const cmd = "ls /a/project2/x /tmp/y";
  assert.equal(shortenPath(cmd, { project: "/a/proj", install: "/a/inst" }), cmd);
});

void test("shorten: an empty or missing install folder removes nothing more", () => {
  assert.equal(shortenPath("ls /a/install/x", { project: "/b/p", install: "" }), "ls /a/install/x");
  assert.equal(shortenPath("ls /a/install/x", {}), "ls /a/install/x");
  assert.equal(shortenPath("ls /a/install/x"), "ls /a/install/x");
});
