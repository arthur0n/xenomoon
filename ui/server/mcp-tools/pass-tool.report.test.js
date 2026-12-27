// The owner pass's file part (#239, slice 2): the strict read of the name lists
// (known-projects.js strictProjectTerms: a list that exists but cannot be read is said, a missing
// one is fine), the report's shape check, and the name check that never names what it matched.
// Fixtures in a temp folder, alpha-app / alpha-site only; the home folder is never read.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { strictProjectTerms } from "../cli/known-projects.js";
import { namedRefusal, postRefusal, reportShapeRefusal } from "./pass-tool.report.js";

const root = mkdtempSync(path.join(tmpdir(), "xm-pass-report-"));
after(() => {
  rmSync(root, { recursive: true, force: true });
});
const install = path.join(root, "install");
mkdirSync(path.join(root, "alpha-app"), { recursive: true });
mkdirSync(install);
writeFileSync(path.join(install, ".xenomoon.json"), JSON.stringify({ projects: { site: { dir: path.join(root, "alpha-app") } } })); // prettier-ignore
const registry = path.join(root, "installs.json");
writeFileSync(registry, JSON.stringify({ installs: { [install]: null } }));
const denylist = path.join(root, "denylist.txt");
writeFileSync(denylist, "alpha-site\n");
/** An env with only the given denylist file, never the home folder's. @param {string} file */
const envWith = (file) => ({ HOME: path.join(root, "no-home"), XENOMOON_DENYLIST: file });

test("strict read: registry, install file and denylist all give their names", () => {
  const got = strictProjectTerms({ registry, env: envWith(denylist) });
  assert.ok("terms" in got);
  assert.ok(got.terms.includes("alpha-app") && got.terms.includes("alpha-site"));
});

test("strict read: a registry and a default denylist that do not exist are fine (no names)", () => {
  const got = strictProjectTerms({ env: { HOME: path.join(root, "no-home") } });
  assert.deepEqual(got, { terms: [] });
});

test("strict read: a list that exists but cannot be read is said, never taken as empty", () => {
  const badJson = path.join(root, "bad.json");
  writeFileSync(badJson, "{ not json");
  const badInstall = path.join(root, "bad-install");
  mkdirSync(badInstall);
  writeFileSync(path.join(badInstall, ".xenomoon.json"), "[]");
  const badRegistry = path.join(root, "bad-install-registry.json");
  writeFileSync(badRegistry, JSON.stringify({ installs: { [badInstall]: null } }));
  for (const [opts, want] of /** @type {const} */ ([
    [{ registry: badJson, env: envWith(denylist) }, "the install registry cannot be read"],
    [{ registry: path.join(root, "dir-not-file"), env: envWith(denylist), readFile: () => { throw Object.assign(new Error("x"), { code: "EACCES" }); } }, "the install registry cannot be read"], // prettier-ignore
    [{ registry: badRegistry, env: envWith(denylist) }, "an install's .xenomoon.json cannot be read"], // prettier-ignore
    [{ registry, env: envWith(path.join(root, "missing.txt")) }, "the denylist file cannot be read"], // prettier-ignore
  ])) {
    assert.deepEqual(strictProjectTerms(/** @type {any} */ (opts)), { unreadable: want });
  }
});

const REPORT = { title: "No tool renames a local branch", whatHappened: "git branch -m was refused", expected: "a way to rename it" }; // prettier-ignore

test("the name check names the part, never the matched name; no list or no names refuse nothing", () => {
  const report = { ...REPORT, title: "alpha-site rename", expected: "ALPHA-APP renamed" };
  const r = namedRefusal(report, { terms: ["alpha-app", "alpha-site"] }) ?? "";
  assert.match(r, /in: title, expected\)/);
  assert.doesNotMatch(r, /alpha-(app|site)/i);
  assert.equal(namedRefusal(REPORT, { terms: ["alpha-app"] }), null);
  assert.equal(namedRefusal(report, { unreadable: "x" }), null);
  const words = namedRefusal(REPORT, { terms: ["alpha-app"] }, "Alpha-App rename") ?? "";
  assert.match(words, /in: searchWords\)/);
  assert.doesNotMatch(words, /alpha-app/i);
});

test("the check right before a post refuses an unreadable or empty list and a name anywhere in the text, never naming it", () => {
  const text = "No tool renames a local branch\n\nseen in ALPHA-SITE too";
  assert.equal(postRefusal({ terms: ["alpha-app"] }, text), null);
  assert.match(postRefusal({ unreadable: "the denylist file cannot be read" }, text) ?? "", /^Not posted: right before the post a name list could not be read \(the denylist file cannot be read\)/); // prettier-ignore
  assert.match(postRefusal({ terms: [] }, text) ?? "", /^Not posted: right before the post no project names were found/); // prettier-ignore
  const named = postRefusal({ terms: ["alpha-app", "alpha-site"] }, text) ?? "";
  assert.match(named, /^Not posted: right before the post the text names a known project/);
  assert.doesNotMatch(named, /alpha-site/i);
});

test("a report issuekit new would refuse is refused before the card", () => {
  assert.equal(reportShapeRefusal(REPORT), null);
  assert.match(reportShapeRefusal({ ...REPORT, title: "x".repeat(121) }) ?? "", /over the limit of 120/); // prettier-ignore
  assert.match(reportShapeRefusal({ ...REPORT, title: "a\nb" }) ?? "", /more than one line/);
  assert.match(reportShapeRefusal({ ...REPORT, whatHappened: "# heading" }) ?? "", /heading/);
});
