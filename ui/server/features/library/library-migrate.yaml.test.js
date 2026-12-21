// migrateLibraryV03 and real YAML (#224): a value real YAML refuses or reads differently is quoted
// with the meaning the library reader gives it; an output real YAML still refuses writes nothing.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { migrateLibraryV03 } from "./library-migrate.js";

const tmp = mkdtempSync(path.join(os.tmpdir(), "lib-v03-yaml-"));
after(() => {
  rmSync(tmp, { recursive: true, force: true });
});

const rec = (/** @type {string[]} */ ...lines) => `---\n${lines.join("\n")}\n---\n\nDecision line.\n\n## Why\n\nBecause.\n`; // prettier-ignore
const GEN = "generated: { by: human:x, at: 2026-01-01T00:00:00Z }";

/** A new root under tmp holding `files` (`decisions/<slug>.md` → text). @param {string} name @param {Record<string, string>} files */
function rootWith(name, files) {
  const dir = path.join(tmp, name, "decisions");
  mkdirSync(dir, { recursive: true });
  for (const [slug, text] of Object.entries(files)) writeFileSync(path.join(dir, `${slug}.md`), text); // prettier-ignore
  return { root: path.join(tmp, name), read: (/** @type {string} */ slug) => readFileSync(path.join(dir, `${slug}.md`), "utf8") }; // prettier-ignore
}

test("a legacy value real YAML refuses is quoted, its meaning kept, the rest byte for byte", () => {
  const text = rec("type: decisions", "description: Run it: then stop", "tags: [a]", GEN);
  const { root, read } = rootWith("quoted", { x: text });
  const out = migrateLibraryV03(root);
  assert.deepEqual(out.problems, []);
  assert.equal(read("x"), text.replace("Run it: then stop", '"Run it: then stop"'));
  assert.deepEqual(out.changes, [{ file: "decisions/x.md", changes: ["quoted for YAML: description"] }]); // prettier-ignore
});

test("an output real YAML still refuses is a problem and nothing in the root is written", () => {
  const dup = rec("type: decisions", "title: A", "title: B", "audience: client", GEN);
  const other = rec("type: decisions", "audience: client", GEN);
  const { root, read } = rootWith("refused", { dup, other });
  const out = migrateLibraryV03(root);
  assert.match(out.problems.join("\n"), /^decisions\/dup\.md: real YAML refuses the frontmatter/);
  assert.equal(out.wrote, false);
  assert.equal(read("dup"), dup);
  assert.equal(read("other"), other);
});

test("a record the migration does not change is still checked by real YAML: nothing is written", () => {
  const dup = rec("type: decisions", "title: A", "title: B", GEN);
  const other = rec("type: decisions", "audience: client", GEN);
  const { root, read } = rootWith("unchanged-dup", { dup, other });
  const out = migrateLibraryV03(root);
  assert.match(out.problems.join("\n"), /^decisions\/dup\.md: real YAML refuses the frontmatter/);
  assert.equal(out.wrote, false);
  assert.equal(read("dup"), dup);
  assert.equal(read("other"), other);
});

test("a line the reader ignores is never dropped by the repair: the key stays and is named", () => {
  const text = rec("type: decisions", "description: Run it: then stop", '"x-other-note": keep', "# a note", GEN); // prettier-ignore
  const { root, read } = rootWith("ignored-line", { x: text });
  const out = migrateLibraryV03(root);
  assert.match(out.problems.join("\n"), /^decisions\/x\.md: real YAML refuses the frontmatter/);
  assert.equal(out.wrote, false);
  assert.equal(read("x"), text);
});

test("a line after a closed list is not the reader's: the group is kept, nothing written", () => {
  const text = rec("type: decisions", "title: T", "description: D.", "tags: []", "  lost]", GEN);
  const { root, read } = rootWith("after-list", { x: text });
  const out = migrateLibraryV03(root);
  assert.match(out.problems.join("\n"), /^decisions\/x\.md: real YAML refuses the frontmatter/);
  assert.equal(out.wrote, false);
  assert.equal(read("x"), text);
});

test("a wrapped list with a quoted ] and a broken item is repaired whole, LF or CRLF", () => {
  const lf = rec("type: decisions", "tags:", "  [", "    a: b,", '    "c]",', "  ]  ", GEN);
  const crlf = lf.replaceAll("\n", "\r\n");
  const { root, read } = rootWith("wrapped", { lf, crlf });
  const out = migrateLibraryV03(root);
  assert.deepEqual(out.problems, []);
  assert.equal(read("lf"), rec("type: decisions", 'tags: ["a: b", "c]"]', GEN));
  assert.equal(read("crlf"), rec("type: decisions", 'tags: ["a: b", "c]"]', GEN).replaceAll("\n", "\r\n")); // prettier-ignore
});
