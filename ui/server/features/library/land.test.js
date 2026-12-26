// The land of an issue's decisions to keep (#76) on temp folders: first write, repeat, bring in
// line, the files it never touches, the refusals, the unlanded count and the internal part.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { landClient, landInternal, nowInternalText, unlandedCount } from "./land.js";

const tmp = (/** @type {string} */ p) => mkdtempSync(path.join(tmpdir(), `land-${p}-`));
const A = { sentence: "Records are one file each", why: "A diff names it.", audience: "client" };
const B = { sentence: "Search reads both parts", why: "One question, one answer.", audience: "client" }; // prettier-ignore
const C = { sentence: "The key stays local", why: "It is a secret.", audience: "internal" };

/** @typedef {import("../../../lib/types.js").FlowState} FlowState */
/** @typedef {(flow: FlowState) => { state?: FlowState, error?: string }} FlowFn */
/** @typedef {import("../../../lib/types.js").LandedEntry} LandedEntry */
/** @typedef {{ landed?: LandedEntry[], landedInternal?: LandedEntry[] }} Lists */
/** A board whose open flow of issue 7 stores `keep` and the land lists of `l`.
 * @param {object[] | null} keep @param {Lists} [l] */
const board = (keep, l = {}) =>
  keep === null
    ? []
    : [{ id: "t1", kind: "flow", status: "in_progress", title: "#7 · Build", flow: { issue: "7", at: "build", triage: 0, fix: 0, design: { keep }, ...l } }]; // prettier-ignore

/** The store's flow writer over `l`: `fn` gets the flow `flowOf` gives; a returned state's land
 * lists are kept in `l`. @param {Lists} l @param {() => FlowState} flowOf */
const writerOver = (l, flowOf) => (/** @type {string} */ _issue, /** @type {FlowFn} */ fn) => {
  const r = fn(flowOf());
  if (!r.state) return { error: r.error ?? "" };
  l.landed = r.state.landed;
  l.landedInternal = r.state.landedInternal;
  return { state: r.state };
};

/** landInternal's deps for `projectDir`, with a flow writer over its own lists.
 * @param {string} projectDir */
const internalDeps = (projectDir) => {
  /** @type {Lists} */
  const l = {};
  return {
    projectDir,
    writeFlow: writerOver(l, () => /** @type {FlowState} */ (board([], l)[0]?.flow)),
  };
};

/** Deps over a mutable board and a change folder for issue 7. @param {object[] | null} keep */
function rig(keep) {
  const changeDir = tmp("change");
  /** @type {{ keep: object[] | null } & Lists} */
  const s = { keep };
  const deps = {
    readTasks: () => /** @type {any} */ (board(s.keep, s)),
    changeDirFor: (/** @type {string | number} */ n) => (n === 7 ? changeDir : null),
    writeFlow: writerOver(s, () => /** @type {FlowState} */ (board(s.keep, s)[0]?.flow)),
  };
  const dir = path.join(changeDir, "docs", "library", "decisions");
  /** Record files (index excluded) → text. */
  const files = () =>
    existsSync(dir)
      ? Object.fromEntries(readdirSync(dir).filter((f) => f !== "index.md").map((f) => [f, readFileSync(path.join(dir, f), "utf8")])) // prettier-ignore
      : {};
  return { s, deps, dir, files, changeDir };
}

test("land writes every stored client record, and a second land changes nothing", () => {
  const { deps, files } = rig([A, B, C]);
  const first = landClient("7", deps);
  assert.ok("text" in first);
  assert.match(first.text, /written: decisions\/7-records-are-one-file-each, decisions\/7-search-reads-both-parts/); // prettier-ignore
  assert.deepEqual(Object.keys(files()).sort(), ["7-records-are-one-file-each.md", "7-search-reads-both-parts.md"]); // prettier-ignore
  const before = files();
  const again = landClient("7", deps);
  assert.ok("text" in again && !("wrote" in again));
  assert.match(again.text, /unchanged: decisions\/7-records-are-one-file-each, /);
  assert.doesNotMatch(again.text, /written|removed/);
  assert.deepEqual(files(), before);
});

test("after a new approval land rewrites a changed record, removes a dropped one, touches no other", () => {
  const { s, deps, dir, files } = rig([A, B]);
  landClient("7", deps);
  writeFileSync(path.join(dir, "8-other-issue.md"), "other issue\n");
  writeFileSync(path.join(dir, "7-hand-written.md"), "hand written\n");
  s.keep = [{ ...A, why: "A diff names the file." }];
  const r = landClient("7", deps);
  assert.ok("text" in r, JSON.stringify(r));
  assert.match(r.text, /written: decisions\/7-records-are-one-file-each\n {2}removed: decisions\/7-search-reads-both-parts/); // prettier-ignore
  const now = files();
  assert.match(String(now["7-records-are-one-file-each.md"]), /A diff names the file\./);
  assert.equal(now["7-search-reads-both-parts.md"], undefined);
  assert.equal(now["8-other-issue.md"], "other issue\n");
  assert.equal(now["7-hand-written.md"], "hand written\n");
});

test("a file of a stored record's name that land did not write refuses the whole land", () => {
  const { deps, dir, files } = rig([A, B]);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "7-search-reads-both-parts.md"), "mine\n");
  const r = landClient("7", deps);
  assert.ok("refused" in r);
  assert.match(r.refused, /7-search-reads-both-parts\.md exists and was not written for issue 7/);
  assert.deepEqual(files(), { "7-search-reads-both-parts.md": "mine\n" });
});

test("no open flow, no stored client record, no change folder: nothing written, one sentence", () => {
  assert.deepEqual(landClient("7", rig(null).deps), { text: "issue 7 has no open flow: nothing written." }); // prettier-ignore
  const none = rig([C]);
  assert.deepEqual(landClient("7", none.deps), { text: "issue 7 has no stored client record (decision to keep or held record): nothing written." }); // prettier-ignore
  assert.equal(existsSync(none.dir), false);
  const noDir = { ...rig([A]).deps, changeDirFor: () => null };
  const r = landClient("7", noDir);
  assert.ok("refused" in r);
  assert.match(r.refused, /no worktree.*`issuekit worktree 7`/);
});

test("unlandedCount counts the stored client records missing or different in the change folder", () => {
  const { s, deps } = rig([A, B, C]);
  assert.equal(unlandedCount("7", deps), 2);
  landClient("7", deps);
  assert.equal(unlandedCount("7", deps), 0);
  s.keep = [{ ...A, why: "Changed." }, B];
  assert.equal(unlandedCount("7", deps), 1);
  assert.equal(unlandedCount("7", { ...deps, changeDirFor: () => null }), 2);
  assert.equal(unlandedCount("7", { ...deps, readTasks: () => [] }), 0);
});

test("landInternal writes only the internal records into the project folder, repeatably", () => {
  const projectDir = tmp("project");
  const keep = /** @type {import("../../../lib/types.js").DesignKeep[]} */ ([A, C]);
  const dir = path.join(projectDir, ".claude", "library", "decisions");
  const deps = internalDeps(projectDir);
  assert.match(String(landInternal("7", keep, deps)), /written: decisions\/7-the-key-stays-local$/); // prettier-ignore
  assert.deepEqual(readdirSync(dir).sort(), ["7-the-key-stays-local.md", "index.md"]);
  assert.match(String(landInternal("7", keep, deps)), /unchanged: decisions\/7-the-key-stays-local$/); // prettier-ignore
  assert.match(String(landInternal("7", [], deps)), /removed: decisions\/7-the-key-stays-local$/); // prettier-ignore
  assert.equal(landInternal("7", [], deps), null);
});

test("landInternal refuses where git would deliver the internal part, and writes nothing", () => {
  const projectDir = tmp("repo");
  execFileSync("git", ["init", "-q"], { cwd: projectDir });
  const r = landInternal("7", /** @type {import("../../../lib/types.js").DesignKeep[]} */ ([C]), internalDeps(projectDir)); // prettier-ignore
  assert.match(String(r), /^Internal decisions to keep NOT written: .*git would deliver/);
  assert.equal(existsSync(path.join(projectDir, ".claude")), false);
});

/** A land result as one text. @param {ReturnType<typeof landClient>} r */
const textOf = (r) => ("text" in r ? r.text : r.refused);

/** A held business rule (complete, as the library tool stores it). @param {Record<string, unknown>} [more] */
const held = (more = {}) => ({ kind: "business-rules", slug: "refund-within-30-days", title: "Refunds within 30 days", description: "A refund is accepted within 30 days of delivery.", sections: { why: "The owner: we refund within 30 days." }, by: "agent:product-owner", ...more }); // prettier-ignore

/** Deps over a mutable board whose open flow of issue 7 holds `s.held` and keeps `s.keep`. */
function heldRig() {
  const changeDir = tmp("held");
  /** @type {{ keep: object[], held: object[] } & Lists} */
  const s = { keep: [A], held: [held()] };
  const flowOf = () => ({ issue: "7", at: "build", triage: 0, fix: 0, design: { keep: s.keep }, held: s.held, landed: s.landed }); // prettier-ignore
  const deps = {
    readTasks: () => /** @type {any} */ ([{ id: "t1", kind: "flow", status: "in_progress", title: "#7 · Build", flow: flowOf() }]), // prettier-ignore
    writeFlow: writerOver(s, () => /** @type {FlowState} */ (flowOf())),
    changeDirFor: (/** @type {string | number} */ n) => (n === 7 ? changeDir : null),
  };
  const lib = path.join(changeDir, "docs", "library");
  const rule = path.join(lib, "business-rules", "refund-within-30-days.md");
  return { s, deps, lib, rule };
}

test("land writes the held records beside the decisions to keep, under their own slug and the issue's mark", () => {
  const { deps, lib, rule } = heldRig();
  const r = landClient("7", deps);
  assert.ok("text" in r, JSON.stringify(r));
  assert.match(r.text, /written: decisions\/7-records-are-one-file-each, business-rules\/refund-within-30-days/); // prettier-ignore
  assert.match(readFileSync(rule, "utf8"), /generated: \{ by: "?flow:issue-7"?, at: [^}]+\}[\s\S]*## Why\n\nThe owner: we refund within 30 days\./); // prettier-ignore
  assert.match(
    readFileSync(path.join(lib, "business-rules", "index.md"), "utf8"),
    /refund-within-30-days/,
  );
  assert.match(textOf(landClient("7", deps)), /unchanged: decisions\/7-records-are-one-file-each, business-rules\/refund-within-30-days$/); // prettier-ignore
});

test("a changed held record is rewritten and a dropped one removed, by the mark, never a file without it", () => {
  const { s, deps, lib, rule } = heldRig();
  landClient("7", deps);
  const other = path.join(lib, "business-rules", "hand-written.md");
  writeFileSync(other, "hand written\n");
  s.held = [held({ description: "A refund is accepted within 14 days of delivery." })];
  assert.match(textOf(landClient("7", deps)), /written: business-rules\/refund-within-30-days/);
  assert.match(readFileSync(rule, "utf8"), /within 14 days/);
  assert.equal(unlandedCount("7", deps), 0);
  s.held = [];
  assert.match(textOf(landClient("7", deps)), /removed: business-rules\/refund-within-30-days/);
  assert.equal(existsSync(rule), false);
  assert.equal(readFileSync(other, "utf8"), "hand written\n");
});

test("a held record whose slug meets a file land did not write refuses the land, naming the file", () => {
  const { deps, rule } = heldRig();
  mkdirSync(path.dirname(rule), { recursive: true });
  writeFileSync(rule, "foreign\n");
  const r = landClient("7", deps);
  assert.ok("refused" in r);
  assert.match(
    r.refused,
    /business-rules\/refund-within-30-days\.md exists and was not written for issue 7/,
  );
  assert.equal(readFileSync(rule, "utf8"), "foreign\n");
});

test("unlandedCount counts held records with the decisions to keep", () => {
  const { s, deps } = heldRig();
  assert.equal(unlandedCount("7", deps), 2);
  assert.equal(unlandedCount("7", { ...deps, changeDirFor: () => null }), 2);
  landClient("7", deps);
  s.held = [held(), held({ slug: "no-refund-on-sale-items", description: "Sale items are not refunded." })]; // prettier-ignore
  assert.equal(unlandedCount("7", deps), 1);
});

test("a land that would fail on one record changes nothing: a landed record stays", () => {
  const { s, deps, files } = rig([A, B]);
  landClient("7", deps);
  const before = files();
  s.keep = [A, { ...B, sentence: "# Search reads both parts again" }];
  let checks = 0;
  const check = () => {
    checks += 1;
    return [];
  };
  const r = landClient("7", { ...deps, check });
  assert.ok("refused" in r, JSON.stringify(r));
  assert.match(r.refused, /not a heading/);
  assert.equal(checks, 0, "refused before the checked write began");
  assert.deepEqual(files(), before);
});

test("a file carrying the issue's mark that is not on its land list is an earlier flow's: listed so, never removed", () => {
  const { s, deps, dir, files } = rig([A, B]);
  landClient("7", deps);
  const copy = path.join(dir, "7-copied.md");
  const bytes = readFileSync(path.join(dir, "7-records-are-one-file-each.md"), "utf8");
  writeFileSync(copy, bytes);
  assert.ok("text" in landClient("7", deps));
  assert.deepEqual(s.landed?.at(-1), { id: "decisions/7-copied", sha256: null, earlier: true });
  s.keep = [];
  assert.ok("text" in landClient("7", deps));
  assert.deepEqual(files(), { "7-copied.md": bytes });
});

/** A flow writer that runs the land, then fails to save the board, as a full disk would.
 * @param {ReturnType<typeof rig>["s"]} s */
const failingSave = (s) => (/** @type {string} */ _i, /** @type {FlowFn} */ fn) => {
  fn(/** @type {FlowState} */ (board(s.keep, s)[0]?.flow));
  throw new Error("disk full");
};

test("a board save that fails undoes the land: nothing written stays, a removed record comes back", () => {
  const { s, deps, files, changeDir } = rig([A, B]);
  const r = landClient("7", { ...deps, writeFlow: failingSave(s) });
  assert.ok("refused" in r, JSON.stringify(r));
  assert.match(r.refused, /did not record the land \(disk full\); the library change was undone: nothing was changed/); // prettier-ignore
  assert.equal(existsSync(path.join(changeDir, "docs")), false);
  landClient("7", deps);
  const landed = files();
  s.keep = [A];
  assert.ok("refused" in landClient("7", { ...deps, writeFlow: failingSave(s) }));
  assert.deepEqual(files(), landed);
  assert.equal(unlandedCount("7", deps), 1); // B left the design and is back: one removal pending
});

test("a landed file changed after its land is never overwritten: the land is refused, naming it", () => {
  const { s, deps, dir } = rig([A, B]);
  landClient("7", deps);
  const file = path.join(dir, "7-records-are-one-file-each.md");
  const amended = `${readFileSync(file, "utf8")}\nAmended by hand.\n`;
  writeFileSync(file, amended);
  s.keep = [{ ...A, why: "A diff names the file." }, B];
  const r = landClient("7", deps);
  assert.ok("refused" in r, JSON.stringify(r));
  assert.equal(r.refused, `${file} was changed after it was landed. To keep the change, leave the file and remove this decision from the design (approve the design again); to drop the change, delete the file and run land again.`); // prettier-ignore
  assert.equal(readFileSync(file, "utf8"), amended);
});

test("an amended landed file whose decision left the design is kept, not removed", () => {
  const { s, deps, dir } = rig([A, B]);
  landClient("7", deps);
  const file = path.join(dir, "7-search-reads-both-parts.md");
  writeFileSync(file, `${readFileSync(file, "utf8")}\nAmended.\n`);
  s.keep = [A];
  assert.match(textOf(landClient("7", deps)), /kept \(changed after land\): decisions\/7-search-reads-both-parts$/); // prettier-ignore
  assert.match(readFileSync(file, "utf8"), /Amended\./);
  assert.match(textOf(landClient("7", deps)), /unchanged: decisions\/7-records-are-one-file-each\n {2}kept/); // prettier-ignore
});

test("unlandedCount: an amended landed file counts as landed; with no known hash it does not", () => {
  const { s, deps, dir } = rig([A]);
  landClient("7", deps);
  const file = path.join(dir, "7-records-are-one-file-each.md");
  writeFileSync(file, `${readFileSync(file, "utf8")}\nAmended.\n`);
  assert.equal(unlandedCount("7", deps), 0);
  s.landed = ["decisions/7-records-are-one-file-each"];
  assert.equal(unlandedCount("7", deps), 1);
});

test("unlandedCount counts a landed record withdrawn from the client sources until land removes it", () => {
  const { s, deps, dir, files } = rig([A, B]);
  landClient("7", deps);
  s.keep = [A, { ...B, audience: "internal" }];
  assert.equal(unlandedCount("7", deps), 1);
  const fileB = path.join(dir, "7-search-reads-both-parts.md");
  const landedB = readFileSync(fileB, "utf8");
  s.keep = [A]; // left the design (not re-marked internal)
  writeFileSync(fileB, `${landedB}\nAmended.\n`);
  assert.equal(unlandedCount("7", deps), 0); // amended after land: kept, never blocking
  writeFileSync(fileB, landedB);
  s.keep = [];
  assert.equal(unlandedCount("7", deps), 2);
  landClient("7", deps);
  assert.equal(unlandedCount("7", deps), 0);
  assert.deepEqual(files(), {});
});

test("a landed decision amended, then re-marked internal: land refuses naming it, the count blocks, deleting it unsticks", () => {
  const { s, deps, dir, files } = rig([A]);
  landClient("7", deps);
  const file = path.join(dir, "7-records-are-one-file-each.md");
  writeFileSync(file, `${readFileSync(file, "utf8")}\nAmended.\n`);
  s.keep = [{ ...A, audience: "internal" }];
  assert.equal(unlandedCount("7", deps), 1);
  assert.deepEqual(landClient("7", deps), { refused: nowInternalText(file) });
  assert.match(readFileSync(file, "utf8"), /Amended\./);
  rmSync(file);
  assert.ok("text" in landClient("7", deps));
  assert.equal(unlandedCount("7", deps), 0);
  assert.deepEqual(files(), {});
});

test("a now-internal client copy deleted by hand: counted until land, which rebuilds the index without it", () => {
  const { s, deps, dir } = rig([A]);
  landClient("7", deps);
  const file = path.join(dir, "7-records-are-one-file-each.md");
  writeFileSync(file, `${readFileSync(file, "utf8")}\nAmended.\n`);
  s.keep = [{ ...A, audience: "internal" }];
  assert.ok("refused" in landClient("7", deps));
  rmSync(file);
  const index = () => readFileSync(path.join(dir, "index.md"), "utf8");
  assert.match(index(), /Records are one file each/);
  assert.equal(unlandedCount("7", deps), 1);
  const r = landClient("7", deps);
  assert.ok("text" in r, JSON.stringify(r));
  assert.match(r.text, /index rebuilt: decisions$/);
  assert.doesNotMatch(index(), /Records are one file each|7-records-are-one-file-each/);
  assert.deepEqual(s.landed, []);
  assert.equal(unlandedCount("7", deps), 0);
});

test("a land with nothing to do on a consistent folder leaves the index bytes and the flow alone", () => {
  const { s, deps, dir } = rig([A]);
  landClient("7", deps);
  const before = readFileSync(path.join(dir, "index.md"));
  let saves = 0;
  const counting = (/** @type {string} */ i, /** @type {FlowFn} */ fn) => {
    const r = deps.writeFlow(i, fn);
    if ("state" in r) saves++;
    return r;
  };
  const again = landClient("7", { ...deps, writeFlow: counting });
  assert.ok("text" in again && !("wrote" in again));
  assert.deepEqual(readFileSync(path.join(dir, "index.md")), before);
  assert.equal(saves, 0);
  assert.equal(s.landed?.length, 1);
});

test("landInternal reconciles a listed internal file deleted by hand: index rebuilt, entry dropped", () => {
  const projectDir = tmp("internal-gone");
  const dir = path.join(projectDir, ".claude", "library", "decisions");
  const deps = internalDeps(projectDir);
  landInternal("7", /** @type {import("../../../lib/types.js").DesignKeep[]} */ ([C]), deps);
  rmSync(path.join(dir, "7-the-key-stays-local.md"));
  assert.match(String(landInternal("7", [], deps)), /index rebuilt: decisions$/);
  assert.doesNotMatch(readFileSync(path.join(dir, "index.md"), "utf8"), /The key stays local/);
  assert.equal(landInternal("7", [], deps), null);
});

test("an old string-only land list is read as hash unknown: an unchanged file gets its hash, a rewrite is refused", () => {
  const { s, deps } = rig([A]);
  landClient("7", deps);
  s.landed = ["decisions/7-records-are-one-file-each"];
  assert.match(textOf(landClient("7", deps)), /unchanged: decisions\/7-records-are-one-file-each$/); // prettier-ignore
  assert.match(JSON.stringify(s.landed), /"sha256":"[0-9a-f]{64}"/);
  s.landed = ["decisions/7-records-are-one-file-each"];
  s.keep = [{ ...A, why: "Changed." }];
  assert.match(textOf(landClient("7", deps)), /was changed after it was landed/);
});

test("a board that refuses the land's new list undoes the land too", () => {
  const { s, deps, changeDir } = rig([A]);
  const refusing = (/** @type {string} */ _i, /** @type {FlowFn} */ fn) => {
    fn(/** @type {FlowState} */ (board(s.keep, s)[0]?.flow));
    return { error: "the board refused" };
  };
  const r = landClient("7", { ...deps, writeFlow: refusing });
  assert.ok("refused" in r, JSON.stringify(r));
  assert.match(r.refused, /\(the board refused\); the library change was undone: nothing was changed/); // prettier-ignore
  assert.equal(existsSync(path.join(changeDir, "docs")), false);
});
