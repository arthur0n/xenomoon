// library-io (#73): strict is the default — it adds legacy-field and body problems and checks
// unindexed folders that hold record files; `{ strict: false }` keeps the old lenient reading.
// Fixtures live in a temp dir only.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { readLibrary, syncIndex, checkRoots } from "./library-io.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "library-io-test-"));
after(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

/** Write files under a new root, then fill each existing index.md from its records. @param {string} name @param {Record<string, string>} files */
function fixture(name, files) {
  const root = path.join(tmp, name);
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  }
  for (const kd of readLibrary(root)) syncIndex(kd, true);
  return root;
}

const legacy = `---
name: Pick queue
kind: verdicts
status: accepted
date: 2026-01-01
description: d
---
# Pick queue

Text.
`;

const mixed = fixture("mixed", {
  "verdicts/index.md": "# Verdicts\n",
  "verdicts/pick-queue.md": legacy,
  "sources/list.md": "Free-form source list.\n",
});

test("non-strict: legacy record and unindexed free-form folder → zero errors; bodies readable", () => {
  const res = checkRoots([mixed], false, { strict: false });
  assert.deepEqual(res.errors, []);
  assert.equal(res.indexes, 1);
  const kinds = readLibrary(mixed, { strict: false });
  const v = kinds.find((k) => k.kind === "verdicts");
  const s = kinds.find((k) => k.kind === "sources");
  assert.equal(v?.bodies.get("pick-queue"), "# Pick queue\n\nText.\n");
  assert.equal(s?.bodies.get("list"), "Free-form source list.\n");
  assert.deepEqual(v?.problems, []);
});

test("default is strict: a legacy record under the default call reports legacy fields", () => {
  const r = `${mixed}/verdicts/pick-queue.md`;
  assert.ok(checkRoots([mixed], false).errors.includes(`${r}: legacy field \`name\``));
  const v = readLibrary(mixed).find((k) => k.kind === "verdicts");
  assert.ok(
    v?.problems.includes("verdicts/pick-queue.md: legacy field `name`"),
    v?.problems.join("\n"),
  );
});

test("strict: missing index, legacy fields and body problems are reported", () => {
  const { errors } = checkRoots([mixed], false, { strict: true });
  const r = `${mixed}/verdicts/pick-queue.md`;
  for (const want of [
    `${mixed}/sources/index.md is missing`,
    `${mixed}/sources/list.md: no frontmatter`,
    `${r}: legacy field \`name\``,
    `${r}: legacy field \`kind\``,
    `${r}: legacy field \`date\``,
    `${r}: legacy field status \`accepted\``,
    `${r}: missing \`generated\``,
    `${r}: H1 heading \`# Pick queue\` is not allowed`,
    `${r}: missing \`## Why\``,
  ])
    assert.ok(errors.includes(want), `missing error: ${want}\n${errors.join("\n")}`);
});

test("strict: a folder with only index.md, or no record file, is not a missing-index error", () => {
  const root = fixture("empty", {
    "verdicts/index.md": "# Verdicts\n",
    "notes/index.md": "# N\n",
    "assets/readme.txt": "not a record\n",
  });
  assert.deepEqual(checkRoots([root], false, { strict: true }).errors, []);
});

test("strict: a conforming record → zero errors", () => {
  const lines = (/** @type {string} */ p, /** @type {number} */ k) =>
    Array.from({ length: k }, (_, i) => `${p}${i + 1}`).join("\n");
  const body = `Decision.\n\n## Context\n${lines("c", 4)}\n## Why\n${lines("w", 3)}\n## Rejected\n${lines("r", 5)}\n## Consequences\n${lines("k", 3)}\n`;
  const root = fixture("good", {
    "verdicts/index.md": "# Verdicts\n",
    "verdicts/pick-queue.md": `---
type: verdicts
title: Pick queue
description: d
status: stable
generated: { by: human:x, at: 2026-11-07T10:00:00+00:00 }
---
${body}`,
  });
  const res = checkRoots([root], false, { strict: true });
  assert.deepEqual(res.errors, []);
  assert.equal(res.records, 1);
});

test("strict (#224): a record real YAML refuses is named, and the checked write of it is undone", async () => {
  const { checkedWrite } = await import("./project-write.js");
  const { safeWrite } = await import("./safe-path.js");
  const good = `---
type: verdicts
title: Pick queue
description: d
status: stable
generated: { by: human:x, at: 2026-11-07T10:00:00+00:00 }
---
Decision.

## Why

w
`;
  const root = fixture("yaml", { "verdicts/index.md": "# Verdicts\n", "verdicts/pick-queue.md": good }); // prettier-ignore
  const file = path.join(root, "verdicts/pick-queue.md");
  const bad = good.replace("description: d", "description: `npm test` reads: it");
  const r = checkedWrite(root, () => {
    safeWrite(root, file, bad);
  });
  assert.ok("refused" in r);
  assert.match(r.refused, /verdicts\/pick-queue\.md: real YAML refuses the frontmatter/);
  assert.equal(fs.readFileSync(file, "utf8"), good);
});

test("defaultRoots: the framework library plus each domain pack's plugin/library that exists", async () => {
  const { defaultRoots, REPO } = await import("./library-io.js");
  const domains = path.join(REPO, "domains");
  const packs = fs
    .readdirSync(domains, { withFileTypes: true })
    .filter(
      (d) => d.isDirectory() && fs.existsSync(path.join(domains, d.name, "plugin", "library")),
    )
    .map((d) => path.join(domains, d.name, "plugin", "library"));
  const roots = defaultRoots();
  assert.equal(roots[0], path.join(REPO, "plugin", "library"));
  assert.ok(packs.length > 0);
  assert.deepEqual(roots.slice(1).sort(), packs.sort());
});

test("defaultRoots(repo): the roots of the named framework folder, not this checkout's", async () => {
  const { defaultRoots } = await import("./library-io.js");
  const repo = path.join(tmp, "other-install");
  for (const rel of ["plugin/library", "domains/a/plugin/library", "domains/b/plugin"])
    fs.mkdirSync(path.join(repo, rel), { recursive: true });
  assert.deepEqual(defaultRoots(repo), [
    path.join(repo, "plugin", "library"),
    path.join(repo, "domains", "a", "plugin", "library"),
  ]);
});
