// businessTermsFor (#76): the union of the flat library files and the `business-rules` records
// not deprecated, in the internal and the client library, through one line derivation.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { parseJSON } from "../../../lib/json.js";
import {
  businessTermsFor,
  denylistFor,
  FRAMEWORK_MARKERS,
  isFrameworkProject,
} from "./contamination.js";

/** The framework checkout's own package name, read from its package.json, never hard-coded. */
const FRAMEWORK_NAME = /** @type {{ name: string }} */ (
  parseJSON(readFileSync(new URL("../../../../package.json", import.meta.url), "utf8"))
).name;

const FLAT = "every refund above the limit needs a second approver";
const INTERNAL = "orders placed after the cutoff ship on the next working day";
const CLIENT = "a customer account is closed only after its last invoice is paid";

/** @param {(dir: string) => void} fn */
function withProject(fn) {
  const dir = mkdtempSync(path.join(tmpdir(), "xm-terms-"));
  try {
    fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** @param {string} root @param {string} kind @param {string} slug @param {string} body @param {string} [status] */
function record(root, kind, slug, body, status = "stable") {
  mkdirSync(path.join(root, kind), { recursive: true });
  writeFileSync(
    path.join(root, kind, `${slug}.md`),
    `---\ntitle: ${slug}\ndescription: short\nstatus: ${status}\n---\n# ${slug}\n\n- ${body}\n`,
  );
}

test("a project with only flat files gives the flat lines", () => {
  withProject((dir) => {
    mkdirSync(path.join(dir, ".claude", "library"), { recursive: true });
    writeFileSync(
      path.join(dir, ".claude", "library", "business-rules.md"),
      `# Rules\n\n- ${FLAT}\n`,
    );
    assert.deepEqual(businessTermsFor(dir), [FLAT]);
  });
});

test("a project with only records gives the lines of its business-rules records, internal and client", () => {
  withProject((dir) => {
    record(path.join(dir, ".claude", "library"), "business-rules", "cutoff", INTERNAL);
    record(path.join(dir, "docs", "library"), "business-rules", "closing", CLIENT);
    record(
      path.join(dir, "docs", "library"),
      "decisions",
      "other",
      "a decision line that is long enough to count",
    );
    assert.deepEqual(businessTermsFor(dir), [INTERNAL, CLIENT]);
  });
});

test("a project with both gives the union, and a deprecated record gives nothing", () => {
  withProject((dir) => {
    mkdirSync(path.join(dir, ".claude", "library"), { recursive: true });
    writeFileSync(path.join(dir, ".claude", "library", "business-rules.md"), `- ${FLAT}\n`);
    record(path.join(dir, ".claude", "library"), "business-rules", "cutoff", INTERNAL);
    record(path.join(dir, "docs", "library"), "business-rules", "old", CLIENT, "deprecated");
    assert.deepEqual(businessTermsFor(dir), [FLAT, INTERNAL]);
  });
});

test("a record's title and description go through the same derivation as its body", () => {
  withProject((dir) => {
    const root = path.join(dir, "docs", "library", "business-rules");
    mkdirSync(root, { recursive: true });
    const title = "Refunds always go back to the original card";
    const description = "the shop never refunds to store credit unless asked";
    writeFileSync(
      path.join(root, "refunds.md"),
      `---\ntitle: ${title}\ndescription: ${description}\n---\n# Refunds\n`,
    );
    assert.deepEqual(businessTermsFor(dir), [title, description]);
  });
});

/** @param {string} dir @param {string} body the raw package.json text */
function writePackage(dir, body) {
  writeFileSync(path.join(dir, "package.json"), body);
}

/** Write the framework's marker files into `dir`, at their paths. @param {string} dir */
function writeMarkers(dir) {
  for (const m of FRAMEWORK_MARKERS) {
    mkdirSync(path.dirname(path.join(dir, m)), { recursive: true });
    writeFileSync(path.join(dir, m), "");
  }
}

test("166: the framework's exact name plus its marker files is the framework, in any case", () => {
  for (const name of [FRAMEWORK_NAME, FRAMEWORK_NAME.toUpperCase()])
    withProject((dir) => {
      writePackage(dir, JSON.stringify({ name }));
      writeMarkers(dir);
      assert.equal(isFrameworkProject(dir), true, name);
    });
});

test("166: the framework's exact name without the marker files is not the framework", () => {
  withProject((dir) => {
    const shop = path.join(dir, "orchid-shop");
    mkdirSync(shop);
    writePackage(shop, JSON.stringify({ name: FRAMEWORK_NAME }));
    assert.equal(isFrameworkProject(shop), false);
    assert.deepEqual(denylistFor(shop), ["orchid-shop", FRAMEWORK_NAME.toLowerCase()]);
  });
});

test("166: a scoped variant of the framework's name with the marker files is not the framework", () => {
  withProject((dir) => {
    writePackage(dir, JSON.stringify({ name: `@acme/${FRAMEWORK_NAME}` }));
    writeMarkers(dir);
    assert.equal(isFrameworkProject(dir), false);
  });
});

test("166: another name, no package.json or an unparsable one is not the framework", () => {
  withProject((dir) => {
    assert.equal(isFrameworkProject(dir), false, "no package.json");
    writePackage(dir, JSON.stringify({ name: "lumen-pkg" }));
    assert.equal(isFrameworkProject(dir), false, "another name");
    writePackage(dir, `{"name": "${FRAMEWORK_NAME}",`);
    assert.equal(isFrameworkProject(dir), false, "unparsable");
  });
});

test("166: denylistFor gives nothing for the framework clone and the names of an ordinary project", () => {
  withProject((dir) => {
    const clone = path.join(dir, "fw-copy");
    const shop = path.join(dir, "orchid-shop");
    mkdirSync(clone);
    mkdirSync(shop);
    writePackage(clone, JSON.stringify({ name: FRAMEWORK_NAME }));
    writeMarkers(clone);
    writePackage(shop, JSON.stringify({ name: "@acme/lumen-pkg" }));
    assert.deepEqual(denylistFor(clone), []);
    assert.deepEqual([...denylistFor(shop)].sort(), ["lumen-pkg", "orchid-shop"]);
  });
});
