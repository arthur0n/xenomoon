// The project server's background page build (#127): start() runs the one build function without
// being awaited and never rejects (Node 24 exits on an unhandled rejection); state() gives the
// build's phase and the text the page at / shows: while "building" every page answer is that 503, also
// when an older page is on disk. The build and the log are injected for tests.

/** @typedef {{ phase: "building" | "ok" | "failed", text: string, retryAfter?: number }} AppState */

export const BUILDING = "the page is being built, reload in a moment";
const FAILED = "the page build failed: ";
const NOT_BUILT = "the page is not built yet";
const SHORT_MAX = 200;
const LOG_LINES = 15;

/** The first line that names an error, else the last line, of `text`; capped.
 * @param {string} text @returns {string} */
export function shortReason(text) {
  const lines = text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  const line = lines.find((l) => /error|failed|cannot|not found/i.test(l)) ?? lines.at(-1) ?? "";
  return line.length > SHORT_MAX ? `${line.slice(0, SHORT_MAX)}…` : line || "unknown error";
}

/** @param {unknown} err @returns {{ short: string, detail: string }} */
function describe(err) {
  const message = err instanceof Error ? err.message : String(err);
  const output = /** @type {{ output?: unknown } | null | undefined} */ (err)?.output;
  const head = message.split("\n")[0] ?? "";
  if (typeof output !== "string") return { short: shortReason(head), detail: head };
  const detail = [head, ...output.split("\n").slice(0, LOG_LINES)].join("\n").trimEnd();
  return { short: shortReason(output || head), detail };
}

/**
 * @param {{ ensureBuilt: () => Promise<{ built: boolean, reason: string }>, log?: (line: string) => void, errLog?: (line: string) => void }} o
 */
export function makeAppBuildState({ ensureBuilt, log = console.log, errLog = console.error }) {
  // Tracked apart from the files on disk: "building" from start() until the build settles.
  // Before start() the build is about to run (index.js starts it once listening), so it is "building".
  /** @type {"building" | "ok" | "failed"} */
  let phase = "building";
  let failure = "";
  /** @returns {AppState} */
  const state = () => {
    if (phase === "building") return { phase, text: BUILDING, retryAfter: 2 };
    return phase === "failed" ? { phase, text: FAILED + failure } : { phase, text: NOT_BUILT };
  };
  /** Run the build once; the returned promise always resolves. */
  async function start() {
    phase = "building";
    try {
      const r = await ensureBuilt();
      log(r.built ? `app page built: ${r.reason}` : "app page: up to date");
      phase = "ok";
    } catch (err) {
      const { short, detail } = describe(err);
      failure = short;
      phase = "failed";
      errLog(`app page build failed: ${detail}`);
    }
  }
  return { state, start };
}
