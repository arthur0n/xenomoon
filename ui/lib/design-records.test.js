// #333: the record-change part of a Design's DB line, and the refusal of a malformed one.
import { test } from "node:test";
import assert from "node:assert/strict";
import { RECORDS_FORM, designPartsError, parseDesignRecords } from "./design-records.js";

test("parseDesignRecords reads each records part; free text with no part names none", () => {
  const db = "No schema change. records: 29 run: `node fix.js` trial: `node fix.js --dry` undo: `node undo.js`"; // prettier-ignore
  assert.deepEqual(parseDesignRecords(db), { records: [{ count: 29, command: "node fix.js", trial: "node fix.js --dry", undo: "node undo.js" }], malformed: [] }); // prettier-ignore
  assert.deepEqual(parseDesignRecords("no change"), { records: [], malformed: [] });
});

test("#333 review fix 2: a run or trial of several commands is refused: the gate reads only one plain command", () => {
  for (const [run, trial] of [
    ["node a.js && node b.js", "node a.js --dry"],
    ["node a.js | tee log", "node a.js --dry"],
    ["node a.js; node b.js", "node a.js --dry"],
    ["node a.js", "node a.js --dry && echo x"],
  ]) {
    const db = `records: 3 run: \`${run}\` trial: \`${trial}\` undo: \`node u.js\``;
    assert.deepEqual(parseDesignRecords(db).records, [], run);
    assert.match(designPartsError({ external: "no change", db }) ?? "", /is not one plain command/, run); // prettier-ignore
  }
  const ok = "records: 3 run: `rtk node a.js --apply` trial: `node a.js` undo: `node u.js`";
  assert.equal(designPartsError({ external: "no change", db: ok }), null);
});

test("designPartsError refuses a records part without its number, trial or undo, naming the form", () => {
  const err = designPartsError({ external: "no change", db: "records: many run: `node fix.js`" });
  assert.match(err ?? "", /the line "DB" has a record change in a wrong form: records: many/);
  assert.ok(err?.includes(RECORDS_FORM));
  assert.equal(designPartsError({ external: "no change", db: "no change" }), null);
  assert.match(designPartsError({ external: "package: add dev x", db: "" }) ?? "", /the line "External" has a package change in a wrong form/); // prettier-ignore
});
