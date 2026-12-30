// The hub's weekly cards (#326 slice 1): one card per run, a finding on a waiting card goes on no
// other card, the dated report is kept before the card, a card waits while the project is not
// running and is handed over later, another project refuses it. Temp folders and fake holes only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "../../../lib/test-temp-dir.js";
import { saveFile } from "./mac-check.js";
import { HOLE } from "./mac-check.framework.js";
import { reviewKey, SEVERITIES } from "../../cli/weekly-health.js";
import { CARD_SOURCES, cleanCard } from "../../../lib/weekly-card.js";
import { projectCode } from "../../cli/weekly-filings.js";
import { holeFindings, makeCard, makeCardPost, makeWeeklyCards, publicCard, readCards, REPORT_PLACE } from "./weekly-cards.js"; // prettier-ignore

const T1 = Date.parse("2026-12-28T10:00:00.000Z");
const T2 = Date.parse("2027-01-04T10:00:00.000Z");
const PROJECT = "/fake/framework";
/** @param {number} at */
const text = (at) => `Mac check, ${new Date(at).toISOString()}\n1. high · fake hole · fake.js f\n`;
/** @param {string} key @param {number} n @param {string} [severity] */
const hole = (key, n, severity = "high") => ({ key, n, severity, kind: /** @type {const} */ ("hole") }); // prettier-ignore

/** Cards over a temp dir with a post that answers `answers` in turn (then the last one).
 * @param {import("./weekly-cards.js").PostResult[]} answers */
function setup(answers) {
  const dir = testTempDir("weekly-cards-");
  /** @type {{ project: string, card: import("../../../lib/weekly-card.js").WeeklyCard, reportThere: boolean }[]} */
  const posts = [];
  /** @type {{ title: string, body: string }[]} */
  const told = [];
  /** @type {import("./weekly-cards.js").PostCard} */
  const post = (project, card) => {
    const name = card.report.slice(REPORT_PLACE.length + 1);
    posts.push({ project, card, reportThere: existsSync(path.join(dir, name)) });
    return Promise.resolve(answers[Math.min(posts.length - 1, answers.length - 1)] ?? "down");
  };
  const announce = (/** @type {{ title: string, body: string }} */ m) => {
    told.push(m);
    return Promise.resolve(true);
  };
  const cards = makeWeeklyCards({ dir, save: saveFile, post, announce, now: () => T2 });
  return { dir, cards, posts, told };
}

test("one run makes one card of its new findings, its dated report kept before the hand-over", async () => {
  const s = setup(["taken"]);
  const made = await s.cards.add({ source: "framework", project: PROJECT, at: T1, text: text(T1), findings: [hole("hole:a", 1), hole("hole:b", 3, "low")] }); // prettier-ignore
  assert.equal(made.saved, true);
  assert.ok(made.card);
  assert.equal(s.posts.length, 1);
  assert.deepEqual(s.posts[0]?.card, {
    id: `weekly-2026-12-28T10-00-00-000Z-framework-${projectCode(PROJECT)}`,
    run: "2026-12-28",
    report: `${REPORT_PLACE}/report-2026-12-28T10-00-00.000Z.txt`,
    findings: [
      { n: 1, severity: "high", kind: "hole" },
      { n: 3, severity: "low", kind: "hole" },
    ],
  });
  assert.equal(
    s.posts[0]?.reportThere,
    true,
    "the dated report exists when the card is handed over",
  );
  assert.equal(readFileSync(path.join(s.dir, "report-2026-12-28T10-00-00.000Z.txt"), "utf8"), text(T1)); // prettier-ignore
  assert.equal(readCards(s.dir).cards.length, 1);
  assert.ok(readCards(s.dir).cards[0]?.delivered);
});

test("the card and the Mac message hold no finding's text or key", async () => {
  const s = setup(["taken"]);
  await s.cards.add({ source: "framework", project: PROJECT, at: T1, text: text(T1), findings: [hole("hole:fake.js f", 1)] }); // prettier-ignore
  const sent = JSON.stringify([s.posts.map((p) => p.card), s.told]);
  assert.doesNotMatch(sent, /fake|hole:/);
  assert.deepEqual(s.told, [{ title: "Weekly review: a card with 1 new finding is on the board", body: "Tick the findings to file as issues on the project's board." }]); // prettier-ignore
});

test("a finding on a waiting card goes on no other card; a run with none left makes none", async () => {
  const s = setup(["down"]);
  await s.cards.add({ source: "framework", project: PROJECT, at: T1, text: text(T1), findings: [hole("hole:a", 1), hole("hole:b", 2)] }); // prettier-ignore
  const second = (await s.cards.add({ source: "framework", project: PROJECT, at: T2, text: text(T2), findings: [hole("hole:a", 1), hole("hole:c", 2)] })).card; // prettier-ignore
  assert.deepEqual(
    second?.findings.map((f) => f.n),
    [2],
  );
  assert.deepEqual(second?.keys, ["hole:c"]);
  const third = await s.cards.add({ source: "framework", project: PROJECT, at: T2 + 1, text: text(T2 + 1), findings: [hole("hole:a", 1)] }); // prettier-ignore
  assert.deepEqual(third, { saved: true, card: null });
  assert.equal(readCards(s.dir).cards.length, 2);
});

test("project not running: the card waits, then is handed over once it runs", async () => {
  const s = setup(["down", "taken"]);
  await s.cards.add({ source: "framework", project: PROJECT, at: T1, text: text(T1), findings: [hole("hole:a", 1)] }); // prettier-ignore
  assert.equal(readCards(s.dir).cards[0]?.delivered, undefined);
  assert.equal(s.told.length, 0);
  await s.cards.deliver();
  assert.equal(readCards(s.dir).cards[0]?.delivered, new Date(T2).toISOString());
  await s.cards.deliver();
  assert.equal(s.posts.length, 2, "a delivered card is not handed over again");
  assert.equal(s.told.length, 1);
});

test("the hand-over is refused for another project, and a card refused waits", async () => {
  const row = /** @type {import("./rows.js").HubRow} */ (/** @type {unknown} */ ({ project: PROJECT, port: 3999 })); // prettier-ignore
  /** @param {string} at */
  const seenAt = (at) => () =>
    Promise.resolve({ rows: [/** @type {import("./status.js").HubRowStatus} */ (/** @type {unknown} */ ({ ...row, state: "on", status: { path: at } }))] }); // prettier-ignore
  /** @type {string[]} */
  const bodies = [];
  /** @type {typeof fetch} */
  const fetchImpl = (_url, init) => {
    bodies.push(typeof init?.body === "string" ? init.body : "");
    return Promise.resolve(new Response(JSON.stringify({ error: "not this project" }), { status: 409 })); // prettier-ignore
  };
  const card = { id: "weekly-x", run: "2026-12-28", report: "~/r.txt", findings: [] };
  const other = makeCardPost({ rows: () => [row], snapshot: seenAt("/fake/other"), fetchImpl });
  assert.equal(await other(PROJECT, card), "refused");
  assert.equal(bodies.length, 0, "another project on the port is not even asked");
  const same = makeCardPost({ rows: () => [row], snapshot: seenAt(PROJECT), fetchImpl });
  assert.equal(await same(PROJECT, card), "refused");
  assert.deepEqual(JSON.parse(bodies[0] ?? "{}"), { project: PROJECT, card });
  const s = setup(["refused"]);
  await s.cards.add({ source: "framework", project: PROJECT, at: T1, text: text(T1), findings: [hole("hole:a", 1)] }); // prettier-ignore
  assert.equal(readCards(s.dir).cards[0]?.delivered, undefined);
});

test("a card that cannot be written is not saved and takes nothing", async () => {
  const dir = testTempDir("weekly-cards-");
  /** @type {string[]} */
  const names = [];
  /** @type {import("./weekly-cards.js").Save} */
  const save = (d, name, t) => (names.push(name), name === "weekly-cards.json" ? false : saveFile(d, name, t)); // prettier-ignore
  const post = () => Promise.resolve(/** @type {const} */ ("taken"));
  const cards = makeWeeklyCards({ dir, save, post, announce: () => Promise.resolve(true) });
  const run = { source: "framework", project: PROJECT, at: T1, text: text(T1), findings: [hole("hole:a", 1)] }; // prettier-ignore
  assert.deepEqual(await cards.add(run), { saved: false, card: null });
  assert.deepEqual(readCards(dir), { taken: [], cards: [] });
});

test("the test card is the one fixed fake hole, whatever is asked", async () => {
  const s = setup(["taken"]);
  const made = await s.cards.testCard(PROJECT);
  assert.equal(made.saved, true);
  assert.deepEqual(s.posts[0]?.card.findings, [{ n: 1, severity: "low", kind: "hole" }]);
  assert.match(s.posts[0]?.card.id ?? "", /^weekly-.*-test-[0-9a-f]{12}$/);
  assert.equal(s.posts[0]?.reportThere, true);
});

test("the hub's source words come from the list: another word makes no card, each listed one passes cleanCard", () => {
  const run = { project: PROJECT, at: T1, report: `${REPORT_PLACE}/report-2026-12-28T10-00-00.000Z.txt`, findings: [hole("hole:a", 1)] }; // prettier-ignore
  const empty = { taken: [], cards: [] };
  assert.equal(makeCard(empty, { ...run, source: "fakeholetext" }), null);
  for (const source of CARD_SOURCES) {
    const made = makeCard(empty, { ...run, source });
    assert.ok(made && cleanCard(publicCard(made.card), SEVERITIES), source);
  }
});

test("a hole's number on the card is its number in the report; only new holes are taken", () => {
  const f = (/** @type {string} */ file) => ({ kind: "injection", file, func: "f", line: 1, severity: "high", title: "fake hole", why: "w", fix: "x" }); // prettier-ignore
  const part = /** @type {import("./mac-check.framework.js").CodePart} */ (/** @type {unknown} */ ({ state: "good", findings: [f("a.js"), f("b.js"), f("c.js")] })); // prettier-ignore
  const keys = part.findings.map((x) => HOLE + reviewKey(x));
  const two = holeFindings(part, [keys[2] ?? "", keys[0] ?? ""]);
  assert.deepEqual(
    two.map((h) => h.n),
    [1, 3],
  );
});
