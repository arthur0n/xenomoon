// The "How far" line of the contract, read from an issue body, and the stop sentence Publish
// shows when a move goes past it. Pure: strings in, strings out, no gh and no repo.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readHowFar, howFarStop, HOW_FAR_LABELS } from "./how-far.js";
import { STOP_LABELS } from "../../lib/stop-points.js";

/** @typedef {import("../../lib/ways-of-working.js").WaysOfWorking} WaysOfWorking */
/** @typedef {import("./how-far.js").HowFar} HowFar */
/** @type {{ toMain: WaysOfWorking, prMain: WaysOfWorking, develop: WaysOfWorking }} */
const WAYS = {
  toMain: { way: "push-to-main", main: "trunk", goLive: "none" },
  prMain: { way: "pr-into-main", main: "trunk", goLive: "ci" },
  develop: { way: "pr-into-develop", main: "trunk", develop: "dev", goLive: "ci" },
};

const ALL = /** @type {const} */ (["pr", "merged", "live", "none", "unclear"]);
const MOVES = /** @type {const} */ (["merge", "deploy"]);

test("the three values, as the template writes them", () => {
  const table = /** @type {const} */ ([
    ["How far: pull request opened, as the owner confirmed", "pr"],
    ["How far: merged, as the owner confirmed", "merged"],
    ["How far: go live, as the owner confirmed", "live"],
  ]);
  for (const [line, want] of table) assert.equal(readHowFar(line), want, line);
});

test("case, bullet, bold, backticks, CRLF and the short forms are read", () => {
  const table = /** @type {const} */ ([
    ["HOW FAR: MERGED, as the owner confirmed", "merged"],
    ["how far: Go Live", "live"],
    ["How far:  go   LIVE", "live"],
    ["- How far: merged, as the owner confirmed", "merged"],
    ["* How far: go live", "live"],
    ["**How far:** merged, as the owner confirmed", "merged"],
    ["**How far**: merged", "merged"],
    ["How far: **go live**, as the owner confirmed", "live"],
    ["How far: `merged`, as the owner confirmed", "merged"],
    ["How far: PR opened, as the owner confirmed", "pr"],
    ["How far: pr", "pr"],
    ["Title\r\nHow far: merged, as the owner confirmed\r\nNext", "merged"],
  ]);
  for (const [body, want] of table) assert.equal(readHowFar(body), want, JSON.stringify(body));
});

test("no line, and a body that is not a string, read as none", () => {
  assert.equal(readHowFar(""), "none");
  assert.equal(readHowFar("## Facts\nNothing about it here.\n"), "none");
  for (const body of [undefined, null, 42, {}, ["How far: merged"]]) {
    assert.equal(readHowFar(body), "none", JSON.stringify(body) ?? "undefined");
  }
});

test("the untouched template, an unknown value and an empty value read as unclear", () => {
  const table = [
    "How far: <pull request opened | merged | go live>, as the owner confirmed",
    "How far: shipped, as the owner confirmed",
    "How far: merged and go live",
    "How far:",
    "How far:   ",
    "How far: , as the owner confirmed",
  ];
  for (const body of table) assert.equal(readHowFar(body), "unclear", body);
});

test("two lines that agree give the value; two that differ are unclear", () => {
  assert.equal(
    readHowFar("How far: merged\n\nHow far: **merged**, as the owner confirmed"),
    "merged",
  );
  assert.equal(readHowFar("How far: pr\nHow far: pull request opened"), "pr");
  assert.equal(readHowFar("How far: merged\nHow far: go live"), "unclear");
  assert.equal(readHowFar("How far: merged\nHow far: shipped"), "unclear");
});

test("a line inside a ``` fence is not read", () => {
  const fenced = "```\nHow far: go live, as the owner confirmed\n```";
  assert.equal(readHowFar(fenced), "none");
  assert.equal(readHowFar(`${fenced}\nHow far: merged, as the owner confirmed`), "merged");
  assert.equal(readHowFar(`How far: pr\n${fenced}\n`), "pr");
  assert.equal(readHowFar("```md\nHow far: merged"), "none", "an unclosed fence hides the rest");
});

test("a line inside a ~~~ fence is not read", () => {
  const fenced = "~~~\nHow far: go live, as the owner confirmed\n~~~";
  assert.equal(readHowFar(fenced), "none");
  assert.equal(readHowFar(`${fenced}\nHow far: merged, as the owner confirmed`), "merged");
  assert.equal(readHowFar(`How far: pr\n${fenced}\n`), "pr");
});

test("a fence is closed only by the same character, and not by a shorter marker", () => {
  assert.equal(readHowFar("````\n```\nHow far: go live\n````\nHow far: pr"), "pr");
  assert.equal(readHowFar("```\n~~~\nHow far: go live\n```\nHow far: merged"), "merged");
});

test("a full realistic body reads the contract's value, not the fenced example", () => {
  const body = [
    "## Contract",
    "",
    "- Goal: the push gate names the issue it stops.",
    "- Done when: the stop sentence appears in the receipt.",
    "- Out of scope: deploy tooling.",
    "- Proof: node --test, then the page in Chrome.",
    "- Risk: low.",
    "- Owner stop: before Publish.",
    "- How far: merged, as the owner confirmed",
    "",
    "## Facts",
    "",
    "The gate reads the body once.",
    "",
    "## Tech design",
    "",
    "Write the line like this:",
    "",
    "```md",
    "How far: go live, as the owner confirmed",
    "```",
    "",
  ].join("\n");
  assert.equal(readHowFar(body), "merged");
  assert.equal(readHowFar(body.replace(/\n/g, "\r\n")), "merged");
});

test("howFarStop: landing on main only with go live; merge with merged or go live", () => {
  for (const howFar of ALL) {
    for (const move of MOVES) {
      const allowed =
        move === "deploy" ? howFar === "live" : howFar === "merged" || howFar === "live";
      const got = howFarStop(howFar, move, 110);
      if (allowed) assert.equal(got, "", `${howFar} ${move} must be allowed`);
      else assert.ok(got.length > 0, `${howFar} ${move} must be refused with a sentence`);
    }
  }
});

test("a refusal is one non-empty sentence, and an allowed move is the empty string", () => {
  const refused = howFarStop("pr", "merge", 110);
  assert.equal(typeof refused, "string");
  assert.ok(refused.trim().length > 0);
  assert.ok(!refused.includes("\n"), "one sentence, one line");
  assert.equal(howFarStop("live", "deploy", 110), "");
});

test("a stop sentence names the issue as #N for 110, '110' and '#110'", () => {
  for (const issue of [110, "110", "#110"]) {
    const got = howFarStop("pr", "merge", issue);
    assert.ok(got.includes("#110"), `${String(issue)}: ${got}`);
    assert.ok(!got.includes("##110"), `${String(issue)}: ${got}`);
  }
});

test("a stop sentence quotes the contract's words and says Ready, not published", () => {
  assert.deepEqual(HOW_FAR_LABELS, { ...STOP_LABELS, live: "go live" });
  for (const howFar of /** @type {const} */ (["pr", "merged"])) {
    const got = howFarStop(howFar, "deploy", "#7");
    assert.ok(got.includes(HOW_FAR_LABELS[howFar]), got);
    assert.ok(got.includes("Ready, not published"), got);
  }
  for (const howFar of /** @type {const} */ (["none", "unclear"])) {
    const got = howFarStop(howFar, "merge", 7);
    assert.ok(got.length > 0);
    assert.ok(got.includes("#7"), got);
    assert.ok(got.includes("Ready, not published"), got);
  }
  assert.ok(howFarStop("none", "merge", 7).includes('no "How far" line'));
});

test("the retired word deployed reads as unclear, in every form the reader tolerates", () => {
  for (const body of [
    "How far: deployed",
    "How far: deployed, as the owner confirmed",
    "- **How far:** **Deployed**",
    "HOW FAR: DEPLOYED",
  ])
    assert.equal(readHowFar(body), "unclear", body);
});

test("a stop sentence says the move in Git terms, never deploy", () => {
  assert.match(
    howFarStop("merged", "deploy", 7, "main"),
    /so landing on `main` \(go live\) is past/,
  );
  assert.match(howFarStop("pr", "merge", 7), /so a merge is past/);
  for (const howFar of ALL)
    for (const move of MOVES) assert.doesNotMatch(howFarStop(howFar, move, 7), /deploy/i);
});

test("the deploy stop names the project's main branch, else says the main branch", () => {
  const named = howFarStop("merged", "deploy", 7, "production");
  assert.match(named, /so landing on `production` \(go live\) is past/);
  assert.doesNotMatch(named, /`main`/);
  assert.match(
    howFarStop("merged", "deploy", 7),
    /so landing on the main branch \(go live\) is past/,
  );
  assert.match(howFarStop("pr", "merge", 7, "production"), /so a merge is past/);
});

test("every stop label reads back as its stop id, in any case; go live stays the legacy live", () => {
  for (const [id, label] of Object.entries(STOP_LABELS)) {
    assert.equal(readHowFar(`How far: ${label}, as the owner confirmed`), id, label);
    assert.equal(readHowFar(`- **How far:** ${label.toUpperCase()}`), id, label);
  }
  assert.equal(readHowFar("How far: go live"), "live");
  assert.equal(readHowFar("How far: merged to main\nHow far: merged"), "unclear");
});

test("deploy lands on the route's last point: allowed there, refused one point short", () => {
  /** @type {Array<[WaysOfWorking, HowFar, HowFar]>} */
  const table = [
    [WAYS.toMain, "push", "commit"],
    [WAYS.prMain, "merged", "pr"],
    [WAYS.develop, "merged-main", "merged"],
  ];
  for (const [ways, at, short] of table) {
    assert.equal(howFarStop(at, "deploy", 7, undefined, ways), "", `${ways.way} ${at}`);
    assert.equal(howFarStop("live", "deploy", 7, undefined, ways), "", `${ways.way} live`);
    assert.match(
      howFarStop(short, "deploy", 7, undefined, ways),
      /landing on `trunk` \(go live\) is past/,
    );
  }
});

test("the stop-point moves are decided by the route: allowed at or past, refused before or off it", () => {
  assert.equal(howFarStop("push", "push", 7, undefined, WAYS.toMain), "");
  assert.match(howFarStop("commit", "push", 7, undefined, WAYS.toMain), /so a push is past/);
  assert.equal(howFarStop("commit", "commit", 7, undefined, WAYS.prMain), "");
  assert.match(howFarStop("no-commit", "commit", 7, undefined, WAYS.prMain), /so a commit is past/);
  assert.equal(howFarStop("pr", "pr", 7, undefined, WAYS.prMain), "");
  assert.match(
    howFarStop("push", "pr", 7, undefined, WAYS.toMain),
    /so opening a pull request is past/,
  );
  assert.equal(howFarStop("merged-main", "merge-main", 7, undefined, WAYS.develop), "");
  assert.match(
    howFarStop("pr-main", "merge-main", 7, undefined, WAYS.develop),
    /so a merge into `trunk` is past/,
  );
  assert.equal(howFarStop("merged", "merge", 7, undefined, WAYS.prMain), "");
  assert.match(howFarStop("pr", "merge", 7, undefined, WAYS.prMain), /so a merge is past/);
});

test("a stop sentence names the stop's label, and an explicit main wins over the ways' main", () => {
  const got = howFarStop("pr-main", "merge-main", 7, undefined, WAYS.develop);
  assert.ok(got.includes('has "How far: pull request to main opened"'), got);
  assert.match(howFarStop("pr", "deploy", 7, "prod", WAYS.prMain), /landing on `prod`/);
});

test("push: refused at commit and allowed at push, on every route that has the point", () => {
  for (const ways of [WAYS.toMain, WAYS.prMain, WAYS.develop]) {
    assert.match(howFarStop("commit", "push", 7, undefined, ways), /so a push is past/, ways.way);
    assert.equal(howFarStop("push", "push", 7, undefined, ways), "", ways.way);
  }
});

test("pr: refused at push and allowed at pr, on the routes with a pull request", () => {
  for (const ways of [WAYS.prMain, WAYS.develop]) {
    assert.match(
      howFarStop("push", "pr", 7, undefined, ways),
      /so opening a pull request is past/,
      ways.way,
    );
    assert.equal(howFarStop("pr", "pr", 7, undefined, ways), "", ways.way);
  }
});

test("merge-main under pr-into-develop: refused at merged, allowed at merged-main; never on pr-into-main", () => {
  assert.match(
    howFarStop("merged", "merge-main", 7, undefined, WAYS.develop),
    /so a merge into `trunk` is past/,
  );
  assert.equal(howFarStop("merged-main", "merge-main", 7, undefined, WAYS.develop), "");
  assert.notEqual(howFarStop("merged", "merge-main", 7, undefined, WAYS.prMain), "");
  assert.notEqual(howFarStop("live", "merge-main", 7, undefined, WAYS.prMain), "");
});

test("deploy under push-to-main is the push move: same answer at every stop", () => {
  for (const stop of /** @type {const} */ (["no-commit", "commit", "push", "live", "merged"])) {
    assert.equal(
      howFarStop(stop, "deploy", 7, undefined, WAYS.toMain) === "",
      howFarStop(stop, "push", 7, undefined, WAYS.toMain) === "",
      stop,
    );
  }
  assert.equal(howFarStop("push", "deploy", 7, undefined, WAYS.toMain), "");
  assert.notEqual(howFarStop("commit", "deploy", 7, undefined, WAYS.toMain), "");
});

test("a new stop label inside a fence reads as none; two different new labels are unclear", () => {
  assert.equal(readHowFar("```\nHow far: no commit\n```"), "none");
  assert.equal(readHowFar("~~~\nHow far: pull request to main opened\n~~~"), "none");
  assert.equal(readHowFar("How far: push\nHow far: commit"), "unclear");
  assert.equal(readHowFar("How far: no commit\nHow far: merged to main"), "unclear");
  assert.equal(readHowFar("How far: push\nHow far: push, as the owner confirmed"), "push");
});
