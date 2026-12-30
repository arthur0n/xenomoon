// The weekly cards (#326, slice 1): after a weekly run the hub makes one fixed card of the run's new
// findings that were never on a card, keeps it in its private file (weekly-cards.json beside the
// Mac check's state, 0600) and hands it to the project's own server (POST /api/weekly-card), which
// puts it on its board. A finding on a card is taken: it goes on no other card. A card the server
// did not take (not running, another project on the port) waits and is handed over at a later try.
import { readFileSync } from "node:fs";
import path from "node:path";
import { reviewKey } from "../../cli/weekly-health.js";
import { HOLE } from "./mac-check.framework.js";
import { keepDated } from "./mac-check.report.js";
import { samePath } from "./status.js";
import { CARD_SOURCES, SOURCE } from "../../../lib/weekly-card.js";
import { projectCode } from "../../cli/weekly-filings.js";

/** @typedef {import("../../../lib/weekly-card.js").WeeklyCard} WeeklyCard */
/** @typedef {import("../../../lib/weekly-card.js").CardFinding} CardFinding */
/** A finding as a source gives it: `key` is private (never leaves the hub's file).
 * @typedef {CardFinding & { key: string }} SourceFinding */

/** The card's part of a finding: its allowed fields, never its key. @param {SourceFinding} f
 * @returns {CardFinding} */
const cardFinding = (f) =>
  f.kind === "hole"
    ? { n: f.n, severity: f.severity, kind: f.kind }
    : f.kind === "alert"
      ? { n: f.n, kind: f.kind }
      : { n: f.n, kind: f.kind, name: f.name };
/** A card in the hub's file: the card, its project, its findings' keys, when it was handed over.
 * @typedef {WeeklyCard & { project: string, keys: string[], delivered?: string }} KeptCard */
/** @typedef {{ taken: string[], cards: KeptCard[] }} CardsFile */
/** What a hand-over did: taken (now or before), refused (another project) or down (not reached).
 * @typedef {"taken" | "refused" | "down"} PostResult */
/** @typedef {(project: string, card: WeeklyCard) => Promise<PostResult>} PostCard */
/** @typedef {(dir: string, name: string, text: string) => boolean} Save */

export const CARDS_FILE = "weekly-cards.json";
/** Where the Mac check's reports are, as an issue may name it (never the owner's home path). */
export const REPORT_PLACE = "~/.xenomoon/mac-check";
/** How often the waiting cards are handed over again. */
export const DELIVER_MS = 5 * 60 * 1000;
const POST_MS = 10000;

/** The hub's file, or an empty one when it is missing or cannot be read.
 * @param {string} dir @returns {CardsFile} */
export function readCards(dir) {
  try {
    const raw = /** @type {unknown} */ (
      JSON.parse(readFileSync(path.join(dir, CARDS_FILE), "utf8"))
    );
    const x = /** @type {Partial<CardsFile>} */ (raw ?? {});
    if (Array.isArray(x.taken) && Array.isArray(x.cards)) return { taken: x.taken, cards: x.cards };
  } catch {
    // missing or broken: no card yet
  }
  return { taken: [], cards: [] };
}

/** The card as the project server gets it: no project path, no key. @param {KeptCard} c
 * @returns {WeeklyCard} */
export const publicCard = (c) => ({ id: c.id, run: c.run, report: c.report, findings: c.findings.map((f) => cardFinding({ ...f, key: "" })) }); // prettier-ignore

/**
 * One card of the run's findings not taken yet, or null when none is left; the new file takes them.
 * Pure: it does not know where the findings came from.
 * @param {CardsFile} file
 * @param {{ source: string, project: string, at: number, report: string, findings: SourceFinding[] }} run
 * @returns {{ file: CardsFile, card: KeptCard } | null} */
export function makeCard(file, { source, project, at, report, findings }) {
  if (!CARD_SOURCES.includes(source)) return null;
  /** @type {Set<string>} */
  const seen = new Set(file.taken);
  const fresh = findings.filter((f) => !seen.has(f.key) && (seen.add(f.key), true));
  if (!fresh.length) return null;
  const iso = new Date(at).toISOString();
  /** @type {KeptCard} */
  const card = {
    id: `weekly-${iso.replace(/[:.]/g, "-")}-${source}-${projectCode(project)}`,
    run: iso.slice(0, 10),
    report,
    findings: fresh.map(cardFinding),
    project,
    keys: fresh.map((f) => f.key),
  };
  const taken = [...file.taken, ...card.keys];
  return { file: { taken, cards: [...file.cards, card] }, card };
}

/** The framework review's new holes as findings: number in the report, severity, private key.
 * @param {import("./mac-check.framework.js").CodePart} part @param {string[]} holes
 * @returns {SourceFinding[]} */
export function holeFindings(part, holes) {
  /** @type {SourceFinding[]} */
  const out = [];
  part.findings.forEach((f, i) => {
    const key = HOLE + reviewKey(f);
    if (holes.includes(key)) out.push({ key, n: i + 1, severity: f.severity, kind: "hole" });
  });
  return out;
}

/** The fake report of the test card (F14): a test run with one fake hole. @param {string} iso */
export const fakeReport = (iso) =>
  `Mac check, ${iso}\nResult: test card (#326), not a weekly run\n\n=== Framework code ===\nFindings: 1\n1. low · fake hole (new) · none -\n   title: fake hole\n   why: a test card\n   fix: none\n`;

/** The Mac message of a card handed over: its number of findings only. @param {number} n */
export const cardMessage = (n) => ({
  title: `Weekly review: a card with ${n} new ${n === 1 ? "finding" : "findings"} is on the board`,
  body: "Tick the findings to file as issues on the project's board.",
});

/**
 * The hub's weekly cards. `add` makes the run's card (the dated report first) and hands it over;
 * `deliver` hands over every waiting card, one try at a time; `start` tries now and every DELIVER_MS.
 * @param {{ dir: string, save: Save, post: PostCard, announce: import("./mac-check.js").Announce, now?: () => number }} deps
 */
export function makeWeeklyCards({ dir, save, post, announce, now = () => Date.now() }) {
  /** @type {Promise<void> | null} */
  let running = null;
  /** @type {ReturnType<typeof setInterval> | null} */
  let timer = null;
  /** @param {CardsFile} file */
  const write = (file) => save(dir, CARDS_FILE, JSON.stringify(file, null, 2));

  const deliverOnce = async () => {
    for (const card of readCards(dir).cards.filter((c) => !c.delivered)) {
      if ((await post(card.project, publicCard(card))) !== "taken") continue;
      const file = readCards(dir);
      const at = new Date(now()).toISOString();
      write({ ...file, cards: file.cards.map((c) => (c.id === card.id ? { ...c, delivered: at } : c)) }); // prettier-ignore
      await announce(cardMessage(card.findings.length));
    }
  };
  const deliver = () => {
    running ??= deliverOnce()
      .catch(() => {})
      .finally(() => {
        running = null;
      });
    return running;
  };

  /**
   * The run's card, its dated report kept first (F3). `card` null with `saved` true: nothing was
   * left for a card. `saved` false: the dated report or the card could not be written; nothing is
   * taken, and the caller tells nothing (mac-check.js).
   * @param {{ source: string, project: string, at: number, text: string, findings: SourceFinding[] }} run
   * @returns {Promise<{ saved: boolean, card: KeptCard | null }>} */
  const add = async ({ source, project, at, text, findings }) => {
    const file = readCards(dir);
    // A private project's run with no new finding still keeps its dated report (Design slice 4).
    if (!makeCard(file, { source, project, at, report: "", findings }))
      return { saved: source !== SOURCE.project || !!keepDated(dir, text, at, save), card: null }; // prettier-ignore
    const name = keepDated(dir, text, at, save);
    const made = name ? makeCard(file, { source, project, at, report: `${REPORT_PLACE}/${name}`, findings }) : null; // prettier-ignore
    if (!made || !write(made.file)) return { saved: false, card: null };
    await deliver();
    return { saved: true, card: made.card };
  };

  return {
    add,
    deliver,
    /** The test card (F14): one fixed fake hole for `project`, on the same path; no caller text.
     * @param {string} project */
    testCard: (project) => {
      const at = now();
      const iso = new Date(at).toISOString();
      const findings = [{ key: `test:${iso}`, n: 1, severity: "low", kind: /** @type {const} */ ("hole") }]; // prettier-ignore
      return add({ source: SOURCE.test, project, at, text: fakeReport(iso), findings });
    },
    start: () => {
      if (timer) return;
      void deliver();
      timer = setInterval(() => void deliver(), DELIVER_MS);
      timer.unref();
    },
    stop: () => {
      if (timer) clearInterval(timer);
      timer = null;
    },
  };
}

/** @typedef {ReturnType<typeof makeWeeklyCards>} WeeklyCards */

/**
 * The hand-over through the project's own server: the hub's rows of `project` are probed, and the
 * one that is on gets POST /api/weekly-card with `{ project, card }` (its own path, as /api/pause).
 * @param {{ rows: () => import("./rows.js").HubRow[], snapshot: (rows: import("./rows.js").HubRow[]) => Promise<{ rows: import("./status.js").HubRowStatus[] }>, fetchImpl?: typeof fetch }} deps
 * @returns {PostCard} */
export function makeCardPost({ rows, snapshot, fetchImpl = fetch }) {
  return async (project, card) => {
    try {
      const mine = rows().filter((r) => samePath(r.project, project));
      const { rows: seen } = await snapshot(mine);
      const on = seen.find((r) => r.state === "on" && r.status && r.port !== null);
      if (!on?.status || on.port === null) return "down";
      if (!samePath(on.status.path, project)) return "refused";
      const res = await fetchImpl(`http://127.0.0.1:${String(on.port)}/api/weekly-card`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ project: on.status.path, card }),
        redirect: "error",
        signal: AbortSignal.timeout(POST_MS),
      });
      if (res.status === 409) return "refused";
      const raw = /** @type {unknown} */ (await res.json());
      const body = /** @type {{ ok?: unknown }} */ (raw ?? {});
      return res.status === 200 && body.ok === true ? "taken" : "down";
    } catch {
      return "down";
    }
  };
}
