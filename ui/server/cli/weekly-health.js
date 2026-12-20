// Weekly health report (#203). A webapp project runs a copy of this file as
// `.github/scripts/weekly-health.mjs` from its `weekly-health.yml` workflow (seeded by
// prepare-project.js). It keeps ONE open GitHub issue labelled `weekly-health` up to date with the
// open Dependabot alerts by severity and the exact pins behind npm latest. It writes no file.
// Node built-ins only: the project installs nothing to run it.
//
// GitHub REST, checked 2026-12-20 in GitHub's docs:
//   - GET /repos/{owner}/{repo}/dependabot/alerts?state=open&per_page=100 — cursor pagination, the
//     next page is the Link header's rel="next" URL; per_page max 100. The workflow's GITHUB_TOKEN
//     needs `vulnerability-alerts: read` (the workflow-syntax page: "For Dependabot alerts, use the
//     vulnerability-alerts permission").
//   - GET/POST/PATCH /repos/{owner}/{repo}/issues — `issues: write`.
import { readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

export const LABEL = "weekly-health";
const SEVERITIES = ["critical", "high", "medium", "low"];
const EXACT_PIN = /^(\d+)\.(\d+)\.(\d+)(-[0-9A-Za-z.-]+)?$/;

/**
 * @typedef {(url: string, init?: { method?: string, headers?: Record<string, string>, body?: string }) => Promise<{ ok: boolean, status: number, headers: { get(name: string): string | null }, json(): Promise<unknown> }>} FetchLike
 * @typedef {{ api: string, repo: string, token: string, fetch: FetchLike }} Gh
 * @typedef {{ name: string, pinned: string, latest: string | null }} Pin
 * @typedef {{ off: string } | { counts: Record<string, number>, total: number }} Alerts
 */

/** @param {Gh} gh @returns {Record<string, string>} */
function headers(gh) {
  return {
    Accept: "application/vnd.github+json",
    Authorization: `Bearer ${gh.token}`,
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "weekly-health",
  };
}

/**
 * The rel="next" URL of a Link header, or null.
 * @param {string | null} link @returns {string | null}
 */
export function nextLink(link) {
  const m = /<([^>]+)>;\s*rel="next"/.exec(link ?? "");
  return m?.[1] ?? null;
}

/**
 * Every page of open Dependabot alerts, counted by severity once all pages are read. Alerts that
 * cannot be read (off for the repo, or no permission) come back as `{ off }` with GitHub's words.
 * @param {Gh} gh @returns {Promise<Alerts>}
 */
export async function readAlerts(gh) {
  /** @type {Record<string, number>} */
  const counts = Object.fromEntries(SEVERITIES.map((s) => [s, 0]));
  let total = 0;
  /** @type {string | null} */
  let url = `${gh.api}/repos/${gh.repo}/dependabot/alerts?state=open&per_page=100`;
  while (url) {
    const res = await gh.fetch(url, { headers: headers(gh) });
    if (!res.ok) {
      const body = /** @type {{ message?: string }} */ (await res.json().catch(() => ({})));
      return { off: `HTTP ${res.status}: ${body.message ?? "no message"}` };
    }
    const page =
      /** @type {{ security_vulnerability?: { severity?: string }, security_advisory?: { severity?: string } }[]} */ (
        await res.json()
      );
    for (const a of page) {
      const sev = a.security_vulnerability?.severity ?? a.security_advisory?.severity ?? "low";
      counts[sev] = (counts[sev] ?? 0) + 1;
      total += 1;
    }
    url = nextLink(res.headers.get("link"));
  }
  return { counts, total };
}

/**
 * True when version `b` is newer than the exact pin `a`.
 * @param {string} a @param {string} b @returns {boolean}
 */
export function isNewer(a, b) {
  const x = EXACT_PIN.exec(a);
  const y = EXACT_PIN.exec(b);
  if (!x || !y) return false;
  for (let i = 1; i <= 3; i += 1) {
    const d = Number(y[i]) - Number(x[i]);
    if (d !== 0) return d > 0;
  }
  return Boolean(x[4]) && !y[4];
}

/**
 * The exact pins of a package.json (dependencies + devDependencies) that are behind npm latest.
 * A package whose latest cannot be read is listed with `latest: null`.
 * @param {{ dependencies?: Record<string, string>, devDependencies?: Record<string, string> }} pkg
 * @param {FetchLike} fetch @param {string} [registry]
 * @returns {Promise<Pin[]>}
 */
export async function pinsBehind(pkg, fetch, registry = "https://registry.npmjs.org") {
  const pins = Object.entries({ ...pkg.dependencies, ...pkg.devDependencies }).filter(([, v]) =>
    EXACT_PIN.test(v),
  );
  /** @type {Pin[]} */
  const out = [];
  for (const [name, pinned] of pins.sort(([a], [b]) => a.localeCompare(b))) {
    const res = await fetch(`${registry}/${name.replace("/", "%2F")}/latest`, {
      headers: { Accept: "application/json" },
    });
    const latest = res.ok ? /** @type {{ version?: unknown }} */ (await res.json()).version : null;
    if (typeof latest !== "string") out.push({ name, pinned, latest: null });
    else if (isNewer(pinned, latest)) out.push({ name, pinned, latest });
  }
  return out;
}

/**
 * The issue body.
 * @param {{ repo: string, date: string, alerts: Alerts, behind: Pin[] }} r @returns {string}
 */
export function reportText({ repo, date, alerts, behind }) {
  const alertLines =
    "off" in alerts
      ? [`Dependabot alerts are off or cannot be read for this repo (${alerts.off}).`]
      : [
          `${alerts.total} open: ` +
            SEVERITIES.map((s) => `${s} ${alerts.counts[s] ?? 0}`).join(", ") +
            ".",
          `List: https://github.com/${repo}/security/dependabot`,
        ];
  const pinLines = behind.length
    ? [
        "| Package | Pinned | Latest |",
        "| --- | --- | --- |",
        ...behind.map((p) => `| ${p.name} | ${p.pinned} | ${p.latest ?? "could not read"} |`),
      ]
    : ["None: every exact pin is at npm latest."];
  return [
    `Weekly health of ${repo}, ${date}. The weekly-health workflow rewrites this text on each run; write notes as comments.`,
    "",
    "## Open Dependabot alerts",
    "",
    ...alertLines,
    "",
    "## Exact pins behind npm latest",
    "",
    ...pinLines,
    "",
  ].join("\n");
}

/**
 * Update the one open issue labelled `weekly-health`, or create it when there is none.
 * @param {Gh} gh @param {string} title @param {string} body
 * @returns {Promise<{ action: "created" | "updated", number: number }>}
 */
export async function upsertIssue(gh, title, body) {
  const base = `${gh.api}/repos/${gh.repo}/issues`;
  const list = await gh.fetch(`${base}?state=open&labels=${LABEL}&per_page=100`, {
    headers: headers(gh),
  });
  if (!list.ok) throw new Error(`listing issues failed: HTTP ${list.status}`);
  const open = /** @type {{ number: number, pull_request?: unknown }[]} */ (
    await list.json()
  ).filter((i) => !i.pull_request);
  const found = open.length ? Math.min(...open.map((i) => i.number)) : null;
  const res = await gh.fetch(found === null ? base : `${base}/${found}`, {
    method: found === null ? "POST" : "PATCH",
    headers: { ...headers(gh), "Content-Type": "application/json" },
    body: JSON.stringify(found === null ? { title, body, labels: [LABEL] } : { title, body }),
  });
  if (!res.ok) throw new Error(`writing the issue failed: HTTP ${res.status}`);
  const number = /** @type {{ number: number }} */ (await res.json()).number;
  return { action: found === null ? "created" : "updated", number };
}

/**
 * One run: read the alerts and the pins, then write the one issue.
 * @param {{ env: Record<string, string | undefined>, fetch: FetchLike, cwd: string, date: string }} o
 * @returns {Promise<{ action: "created" | "updated", number: number }>}
 */
export async function run({ env, fetch, cwd, date }) {
  const repo = env.GITHUB_REPOSITORY;
  const token = env.GITHUB_TOKEN;
  if (!repo || !token) throw new Error("GITHUB_REPOSITORY and GITHUB_TOKEN are required");
  const gh = { api: env.GITHUB_API_URL ?? "https://api.github.com", repo, token, fetch };
  /** @type {unknown} */
  const raw = JSON.parse(readFileSync(path.join(cwd, "package.json"), "utf8"));
  const pkg = /** @type {Parameters<typeof pinsBehind>[0]} */ (raw);
  const alerts = await readAlerts(gh);
  const behind = await pinsBehind(pkg, fetch);
  return upsertIssue(gh, `Weekly health: ${repo}`, reportText({ repo, date, alerts, behind }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  run({
    env: process.env,
    fetch: /** @type {FetchLike} */ (/** @type {unknown} */ (globalThis.fetch)),
    cwd: process.cwd(),
    date: new Date().toISOString().slice(0, 10),
  }).then(
    (r) => {
      console.log(`weekly-health: ${r.action} issue #${r.number}`);
    },
    (e) => {
      console.error(`weekly-health: ${e instanceof Error ? e.message : String(e)}`);
      process.exitCode = 1;
    },
  );
}
