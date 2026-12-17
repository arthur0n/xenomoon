// issueDeployed reads the deploy workflow's runs from the landing on (#201), not the newest N:
// a deploy of the landing commit behind many newer timer runs still counts, and a history too
// long to read is undecided history-incomplete, never waiting. gh injected, no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { issueDeployed, RUN_PAGES, CLOCK_MARGIN_MS } from "./deployed.js";
import { PER_PAGE } from "./ci-run.js";

const LANDING = "a".repeat(40);
const NEWER = "c".repeat(40);
const LANDED_AT = "2026-12-01T10:00:00Z";
const Q = { repo: "o/r", workflow: "deploy.yml", branch: "main", landing: LANDING };

/** One run row as GitHub's REST list answers it, `minutes` after the landing.
 * @param {string} sha @param {number} id @param {number} minutes */
const rest = (sha, id, minutes) => ({
  id, head_sha: sha, status: "completed", conclusion: "success",
  created_at: new Date(Date.parse(LANDED_AT) + minutes * 60_000).toISOString(),
  html_url: `https://x/runs/${id}`,
}); // prettier-ignore

/** A gh over `all` runs (any order): the REST list pages newest first, `gh run list` honours
 * --limit; `deployed` names the runs whose deploy job succeeded (others skipped); `date` the
 * landing commit's committer date.
 * @param {ReturnType<typeof rest>[]} all @param {Set<number>} deployed @param {string[][]} calls
 * @param {string} [date] */
function fakeGh(all, deployed, calls, date = LANDED_AT) {
  const newest = [...all].sort((a, b) => b.created_at.localeCompare(a.created_at));
  const row = (/** @type {ReturnType<typeof rest>} */ r) => ({ databaseId: r.id, headSha: r.head_sha, status: r.status, conclusion: r.conclusion, createdAt: r.created_at, url: r.html_url }); // prettier-ignore
  return {
    gh: (/** @type {string[]} */ a) => {
      calls.push(a);
      if (a[1] === "list") {
        const limit = Number(a[a.indexOf("--limit") + 1]);
        return JSON.stringify(newest.slice(0, limit).map(row));
      }
      if (a[1] === "view") {
        const ok = deployed.has(Number(a[2]));
        return JSON.stringify({ jobs: [{ name: "Deploy API", status: "completed", conclusion: ok ? "success" : "skipped" }] }); // prettier-ignore
      }
      const path = String(a[1]);
      if (path === `repos/o/r/commits/${LANDING}`) return `${date}\n`;
      if (path.startsWith("repos/o/r/actions/workflows/deploy.yml/runs?")) {
        const q = new URLSearchParams(path.split("?")[1]);
        const per = Number(q.get("per_page"));
        const page = Number(q.get("page"));
        const since = String(q.get("created")).replace(/^>=/, "");
        const list = newest.filter((r) => r.created_at >= since);
        return JSON.stringify(list.slice((page - 1) * per, page * per).map(row));
      }
      if (path.startsWith("repos/o/r/compare/")) return "ahead\n";
      throw new Error(`unexpected gh ${a.join(" ")}`);
    },
  };
}

test("a deploy of the landing commit behind 40 newer timer runs (deploy skipped) is still deployed", () => {
  const runs = [rest(LANDING, 1, 1), ...Array.from({ length: 40 }, (_, i) => rest(NEWER, 100 + i, 60 * (i + 1)))]; // prettier-ignore
  /** @type {string[][]} */ const calls = [];
  const v = issueDeployed(Q, fakeGh(runs, new Set([1]), calls));
  assert.deepEqual(v, { state: "deployed", url: "https://x/runs/1", sha: LANDING });
});

test("the run list asks for the runs created at or after the landing commit's date less the clock margin, paged", () => {
  /** @type {string[][]} */ const calls = [];
  issueDeployed(Q, fakeGh([rest(LANDING, 1, 1)], new Set([1]), calls));
  const list = calls.find((c) => String(c[1]).includes("/actions/workflows/"));
  assert.ok(list, "the REST list of the workflow's runs is read");
  const q = new URLSearchParams(String(list[1]).split("?")[1]);
  const since = new Date(Date.parse(LANDED_AT) - CLOCK_MARGIN_MS).toISOString();
  assert.equal(q.get("created"), `>=${since}`);
  assert.equal(q.get("branch"), "main");
  assert.equal(q.get("per_page"), String(PER_PAGE));
  assert.equal(q.get("page"), "1");
});

test("no decision within RUN_PAGES full pages is undecided history-incomplete, never waiting", () => {
  const many = Array.from({ length: RUN_PAGES * PER_PAGE + 5 }, (_, i) => rest(NEWER, 1000 + i, i + 1)); // prettier-ignore
  /** @type {string[][]} */ const calls = [];
  const v = issueDeployed(Q, fakeGh(many, new Set(), calls));
  assert.equal(v.state, "undecided");
  assert.equal(v.state === "undecided" && v.reason, "history-incomplete");
  const pages = calls.filter((c) => String(c[1]).includes("/actions/workflows/"));
  assert.equal(pages.length, RUN_PAGES, "the page bound is kept");
});

test("a short history read to its end with no deploy is waiting, not undecided", () => {
  /** @type {string[][]} */ const calls = [];
  const v = issueDeployed(Q, fakeGh([rest(LANDING, 1, 1), rest(NEWER, 2, 60)], new Set(), calls));
  assert.deepEqual(v, { state: "waiting" });
});

test("a deploy found in the read pages decides deployed even when the page bound is hit", () => {
  const many = Array.from({ length: RUN_PAGES * PER_PAGE + 5 }, (_, i) => rest(NEWER, 1000 + i, i + 1)); // prettier-ignore
  const newestId = 1000 + RUN_PAGES * PER_PAGE + 4;
  const v = issueDeployed(Q, fakeGh(many, new Set([newestId]), []));
  assert.equal(v.state, "deployed");
});

const DAY = 24 * 60 * 60_000;
const at = (/** @type {number} */ ms) => new Date(Date.parse(LANDED_AT) + ms).toISOString();

test("a merge commit dated two days after the pull request's mergedAt still finds the deploy run created right after mergedAt", () => {
  const v = issueDeployed({ ...Q, landedAt: LANDED_AT }, fakeGh([rest(LANDING, 1, 1)], new Set([1]), [], at(2 * DAY))); // prettier-ignore
  assert.deepEqual(v, { state: "deployed", url: "https://x/runs/1", sha: LANDING });
});

test("a push-to-main commit dated in the future finds a run created today: the list starts at min(committer date, now) less the margin", () => {
  const now = () => Date.parse(at(DAY));
  const v = issueDeployed(Q, { ...fakeGh([rest(LANDING, 1, 23 * 60)], new Set([1]), [], at(5 * DAY)), now }); // prettier-ignore
  assert.deepEqual(v, { state: "deployed", url: "https://x/runs/1", sha: LANDING });
});
