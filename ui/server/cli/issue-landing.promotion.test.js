// `promotionOf` (#201): the develop → main pull request that carries a develop merge. Merged: the
// OLDEST that contains it (the one that first carried it to main), read further while every listed
// one contains it; open: the newest. gh is a fake keyed on its argv; no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { promotionOf } from "./issue-landing.js";

const DEV_MERGE = "d".repeat(40);
/** @type {import("../../lib/ways-of-working.js").WaysOfWorking} */
const WAYS = { way: "pr-into-develop", main: "main", develop: "develop", goLive: "ci" };
/** Promotion #n; its head is `h<n>`, its merge commit `m<n>`. @param {number} n */
const promo = (n) => ({ number: n, headRefOid: `h${n}`, mergeCommit: { oid: `m${n}` }, mergedAt: `2026-12-${String(n % 28 + 1).padStart(2, "0")}T00:00:00Z` }); // prettier-ignore

/** Fake gh: `promos` newest first as GitHub lists them, cut to `--limit`; a head contains the
 * develop merge when its number is at least `from`. @param {{ promos: object[], from: number }} o
 * @param {string[][]} calls */
const fake = (o, calls) => (/** @type {string[]} */ a) => {
  calls.push(a);
  if (a[0] === "pr" && a[1] === "list") return JSON.stringify(o.promos.slice(0, Number(a[a.indexOf("--limit") + 1]))); // prettier-ignore
  const n = Number(/\.\.\.h(\d+)$/.exec(a[1] ?? "")?.[1]);
  if (a[0] === "api") return n >= o.from ? "ahead\n" : "diverged\n";
  throw new Error(`unexpected gh ${a.join(" ")}`);
};
/** @param {number} count @param {number} newest */
const merged = (count, newest) => Array.from({ length: count }, (_, i) => promo(newest - i));

test("promotionOf merged: the oldest promotion that contains the develop merge, not a later one that also does", () => {
  /** @type {string[][]} */ const calls = [];
  const got = promotionOf(fake({ promos: merged(15, 30), from: 20 }, calls), "o/r", WAYS, DEV_MERGE, "merged"); // prettier-ignore
  assert.deepEqual(got, { number: 20, mergeCommit: "m20", mergedAt: promo(20).mergedAt });
  assert.equal(calls.filter((c) => c[1] === "list").length, 1);
});

test("promotionOf merged: every listed promotion contains it in a full listing → it reads further, then answers the oldest", () => {
  /** @type {string[][]} */ const calls = [];
  const got = promotionOf(fake({ promos: merged(60, 60), from: 10 }, calls), "o/r", WAYS, DEV_MERGE, "merged"); // prettier-ignore
  assert.equal(got?.number, 10);
  assert.deepEqual(calls.filter((c) => c[1] === "list").map((c) => c[c.indexOf("--limit") + 1]), ["20", "100"]); // prettier-ignore
});

test("promotionOf merged: all of the largest listing contain it → a named error, never a later promotion", () => {
  const gh = fake({ promos: merged(1000, 1000), from: 0 }, []);
  assert.throws(() => promotionOf(gh, "o/r", WAYS, DEV_MERGE, "merged"), /all 1000 merged develop → main pull requests listed contain ddddddd/); // prettier-ignore
});

test("promotionOf open: the newest open promotion that contains it, one listing of 20", () => {
  /** @type {string[][]} */ const calls = [];
  const got = promotionOf(fake({ promos: merged(20, 40), from: 0 }, calls), "o/r", WAYS, DEV_MERGE, "open"); // prettier-ignore
  assert.equal(got?.number, 40);
  assert.deepEqual(calls.filter((c) => c[1] === "list").map((c) => c[c.indexOf("--limit") + 1]), ["20"]); // prettier-ignore
});

test("promotionOf merged: none contains it → null", () => {
  assert.equal(promotionOf(fake({ promos: merged(5, 30), from: 99 }, []), "o/r", WAYS, DEV_MERGE, "merged"), null); // prettier-ignore
});
