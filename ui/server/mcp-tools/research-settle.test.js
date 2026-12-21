// #225: the feedback verdict settles a run's research file, on a throwaway project: useful moves it
// to .xenomoon/handoffs/, partial and not-useful delete it, everything else stays untouched.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { settleLine, settleResearch } from "./research-settle.js";

const STAMP = "2026-12-21T10-00-00-000Z";

/** A throwaway project whose research folder holds `names` (each file's text is its name).
 * @param {string[]} names */
function project(names) {
  const dir = mkdtempSync(path.join(tmpdir(), "xm-settle-alpha-app-"));
  const research = path.join(dir, ".xenomoon", "research");
  mkdirSync(research, { recursive: true });
  for (const n of names) writeFileSync(path.join(research, n), n);
  return { dir, research, handoffs: path.join(dir, ".xenomoon", "handoffs") };
}

test("useful moves the run's file to .xenomoon/handoffs/, the text unchanged", () => {
  const name = `${STAMP}-hermes-r1.md`;
  const p = project([name]);
  const s = settleResearch("r1", "useful", p.dir);
  assert.equal(s.kind, "moved");
  assert.equal(s.kind === "moved" ? path.dirname(s.file) : "", realHandoffs(p));
  assert.equal(readFileSync(path.join(p.handoffs, name), "utf8"), name);
  assert.ok(!existsSync(path.join(p.research, name)));
});

test("useful never overwrites a handoff of the same name: the moved file gets -2", () => {
  const name = `${STAMP}-hermes-r1.md`;
  const p = project([name]);
  mkdirSync(p.handoffs);
  writeFileSync(path.join(p.handoffs, name), "older");
  const s = settleResearch("r1", "useful", p.dir);
  assert.equal(s.kind === "moved" ? path.basename(s.file) : "", `${STAMP}-hermes-r1-2.md`);
  assert.equal(readFileSync(path.join(p.handoffs, name), "utf8"), "older");
});

for (const verdict of /** @type {const} */ (["partial", "not-useful"])) {
  test(`${verdict} deletes the run's file (a -n suffixed name too); nothing goes to handoffs`, () => {
    const name = `${STAMP}-hermes-r1-2.md`;
    const p = project([name]);
    assert.equal(settleResearch("r1", verdict, p.dir).kind, "deleted");
    assert.ok(!existsSync(path.join(p.research, name)));
    assert.ok(!existsSync(p.handoffs));
  });
}

test("another run's file, an off-pattern name, or no file: nothing is touched", () => {
  const names = [`${STAMP}-hermes-r10.md`, `hermes-r1.md`, `${STAMP}-hermes-r1.md.bak`, "notes.md"];
  const p = project(names);
  for (const verdict of /** @type {const} */ (["useful", "not-useful"]))
    assert.deepEqual(settleResearch("r1", verdict, p.dir), { kind: "none" });
  for (const n of names) assert.ok(existsSync(path.join(p.research, n)), n);
  assert.deepEqual(settleResearch("r1", "partial", mkdtempSync(path.join(tmpdir(), "xm-"))), {
    kind: "none",
  });
});

test("a run file that is a symlink leading out of the project is refused and left alone", () => {
  const away = mkdtempSync(path.join(tmpdir(), "xm-settle-away-"));
  const outside = path.join(away, "secret.md");
  writeFileSync(outside, "outside");
  const p = project([]);
  const link = path.join(p.research, `${STAMP}-hermes-r1.md`);
  symlinkSync(outside, link);
  assert.equal(settleResearch("r1", "not-useful", p.dir).kind, "refused");
  assert.equal(settleResearch("r1", "useful", p.dir).kind, "refused");
  assert.equal(readFileSync(outside, "utf8"), "outside");
  assert.ok(existsSync(link));
});

test("the reply line: moved names the path and the handoff agent; deleted; none found", () => {
  const p = project([`${STAMP}-hermes-r1.md`, `${STAMP}-hermes-r2.md`]);
  assert.match(
    settleLine("r1", "useful", p.dir),
    /moved to .*handoffs.*xenomoon:handoff-summarizer/,
  );
  assert.match(settleLine("r2", "partial", p.dir), /^Research file deleted \(verdict partial\)/);
  assert.match(settleLine("r3", "useful", p.dir), /^No research file found for run r3/);
});

/** The canonical handoffs folder (macOS tmp is a symlink, /var -> /private/var).
 * @param {{ dir: string }} p */
function realHandoffs(p) {
  return path.join(realpathSync(p.dir), ".xenomoon", "handoffs");
}
