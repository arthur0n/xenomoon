// prepareLesson (#147): the pack form of a project record, and each refusal that stops it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { setFrontmatterFields } from "../../../lib/frontmatter.js";
import { createRecord } from "../library/record-ops.js";
import { strictProblems } from "../library/record-ops.text.js";
import { prepareLesson } from "./promote-lesson.js";

const WHY = "a retry without a limit turns one slow call into a storm of calls";

/** @param {(t: { dir: string, pack: string, add: (audience: string, kind: string, slug: string, description?: string) => string }) => void} fn */
function withProject(fn) {
  const dir = mkdtempSync(path.join(tmpdir(), "xm-lesson-"));
  const pack = path.join(dir, "pack-library");
  writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "projectalpha" }));
  /** @param {string} audience @param {string} kind @param {string} slug @param {string} [description] */
  const add = (audience, kind, slug, description = "retries back off and stop after a limit") => {
    const root = path.join(dir, audience === "client" ? "docs/library" : ".claude/library");
    return createRecord(
      { root, domainRoot: null },
      { kind, slug, description, by: "test", audience, status: "stable", sections: { why: WHY } },
    ).file;
  };
  try {
    fn({ dir, pack, add });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** @param {import("./promote-lesson.js").Prepared} out @param {RegExp} re */
function refused(out, re) {
  assert.equal(out.ok, false);
  if (!out.ok) assert.match(out.refusal, re);
}

test("a decision becomes a verdict that passes the strict check, without the audience key", () => {
  withProject(({ dir, pack, add }) => {
    const file = add("client", "decisions", "retry-limit");
    const out = prepareLesson({
      projectDir: dir,
      name: "decisions/retry-limit",
      packLibraryDir: pack,
    });
    assert.ok(out.ok, out.ok ? "" : out.refusal);
    assert.equal(out.lesson.kind, "verdicts");
    assert.equal(out.lesson.relPath, "verdicts/retry-limit.md");
    assert.match(out.lesson.text, /^type: verdicts$/m);
    assert.doesNotMatch(out.lesson.text, /x-xenomoon-audience/);
    assert.deepEqual(strictProblems("x", out.lesson.text, "verdicts"), []);
    assert.equal(out.lesson.source.file, file);
    assert.equal(out.lesson.source.audience, "client");
    assert.equal(out.lesson.source.sha256.length, 64);
    assert.match(readFileSync(file, "utf8"), /x-xenomoon-audience: client/); // source untouched
  });
});

test("an internal finding stays a finding", () => {
  withProject(({ dir, pack, add }) => {
    add("internal", "findings", "slow-calls");
    const out = prepareLesson({
      projectDir: dir,
      name: "findings/slow-calls",
      packLibraryDir: pack,
    });
    assert.ok(out.ok);
    assert.equal(out.lesson.relPath, "findings/slow-calls.md");
    assert.equal(out.lesson.source.audience, "internal");
  });
});

test("a business rule is refused as one client's", () => {
  withProject(({ dir, pack }) => {
    const out = prepareLesson({ projectDir: dir, name: "business-rules/x", packLibraryDir: pack });
    refused(out, /a business rule belongs to one client; it is never a domain lesson/);
  });
});

test("a kind other than findings or decisions is refused", () => {
  withProject(({ dir, pack }) => {
    const out = prepareLesson({ projectDir: dir, name: "notes/x", packLibraryDir: pack });
    refused(out, /only a `findings` or `decisions` record can become a lesson/);
  });
});

test("a record in neither library is refused, naming where it looked", () => {
  withProject(({ dir, pack }) => {
    const out = prepareLesson({ projectDir: dir, name: "findings/none", packLibraryDir: pack });
    refused(
      out,
      /was not found: looked in .*docs\/library\/findings\/none\.md and .*\.claude\/library\/findings\/none\.md/,
    );
  });
});

test("a record in both libraries is refused, naming both", () => {
  withProject(({ dir, pack, add }) => {
    add("client", "findings", "twice");
    add("internal", "findings", "twice");
    const out = prepareLesson({ projectDir: dir, name: "findings/twice", packLibraryDir: pack });
    refused(
      out,
      /is in both libraries \(.*docs\/library\/findings\/twice\.md and .*\.claude\/library\/findings\/twice\.md\)/,
    );
  });
});

test("a deprecated record is refused", () => {
  withProject(({ dir, pack, add }) => {
    const file = add("internal", "findings", "old");
    writeFileSync(file, setFrontmatterFields(readFileSync(file, "utf8"), { status: "deprecated" }));
    const out = prepareLesson({ projectDir: dir, name: "findings/old", packLibraryDir: pack });
    refused(out, /is deprecated/);
  });
});

test("a record linking to other project records is refused", () => {
  withProject(({ dir, pack, add }) => {
    const file = add("internal", "findings", "linked");
    const text = setFrontmatterFields(readFileSync(file, "utf8"), {
      "x-xenomoon-amends": ["other"],
    });
    writeFileSync(file, text);
    const out = prepareLesson({ projectDir: dir, name: "findings/linked", packLibraryDir: pack });
    refused(out, /a lesson must stand alone/);
  });
});

test("a name already in the pack is refused", () => {
  withProject(({ dir, pack, add }) => {
    add("internal", "decisions", "taken");
    mkdirSync(path.join(pack, "verdicts"), { recursive: true });
    writeFileSync(path.join(pack, "verdicts", "taken.md"), "x");
    const out = prepareLesson({ projectDir: dir, name: "decisions/taken", packLibraryDir: pack });
    refused(
      out,
      /a lesson with this name is already in the pack: change it there by a normal pull request/,
    );
  });
});

test("a pack form that fails the strict check is refused with its problems", () => {
  withProject(({ dir, pack, add }) => {
    const file = add("internal", "findings", "bare");
    writeFileSync(file, readFileSync(file, "utf8").replace(/^generated:.*\n/m, ""));
    const out = prepareLesson({ projectDir: dir, name: "findings/bare", packLibraryDir: pack });
    refused(out, /fails the record check.*missing `generated`/);
  });
});

test("a record naming the project is refused on the codename signal", () => {
  withProject(({ dir, pack, add }) => {
    add("internal", "findings", "named", "projectalpha retries back off and stop");
    const out = prepareLesson({ projectDir: dir, name: "findings/named", packLibraryDir: pack });
    refused(out, /codename "projectalpha"/);
  });
});

test("a record copying a business-rule line is refused on the business-rule signal", () => {
  withProject(({ dir, pack, add }) => {
    const rule = "orders placed after the cutoff ship on the next working day";
    add("internal", "business-rules", "cutoff", rule);
    add("internal", "findings", "copied", rule);
    const out = prepareLesson({ projectDir: dir, name: "findings/copied", packLibraryDir: pack });
    refused(out, /business-rule-leak "orders placed after the cutoff/);
  });
});

test("a record mapping to our project is refused on the mapping signal", () => {
  withProject(({ dir, pack, add }) => {
    add("internal", "findings", "ours", "retries suit our stack best");
    const out = prepareLesson({ projectDir: dir, name: "findings/ours", packLibraryDir: pack });
    refused(out, /one-project-mapping "our stack"/);
  });
});

test("a slug holding the project's name is refused even when the text does not", () => {
  withProject(({ dir, pack, add }) => {
    const file = add("internal", "findings", "projectalpha-retries");
    writeFileSync(
      file,
      setFrontmatterFields(readFileSync(file, "utf8"), { title: "Retries stop" }),
    );
    assert.doesNotMatch(readFileSync(file, "utf8"), /projectalpha/i);
    const out = prepareLesson({ projectDir: dir, name: "findings/projectalpha-retries", packLibraryDir: pack }); // prettier-ignore
    refused(out, /its name is not agnostic[\s\S]*codename "projectalpha"/);
  });
});
