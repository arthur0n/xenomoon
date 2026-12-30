// One hub per machine: `npm run hub` serves the hub's JSON surface on 127.0.0.1 (XENOMOON_HUB_PORT,
// default 3110). Before listening it asks the port: a running hub means print its address and exit 0,
// any other holder means exit 1; then it builds the page when stale (a failed build exits 1).
// Its watcher follows each "on" project's status stream (the CLI adds a Mac notification per new
// question, off with XENOMOON_HUB_NOTIFY=0) and it runs the weekly Mac check (mac-check.js, off
// with XENOMOON_HUB_MAC_CHECK=0); Ctrl+C or SIGTERM stops them all and ends open streams.
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { makeRowLoader } from "../features/hub/rows.js";
import { aggregate } from "../features/hub/status.js";
import { makeLifecycle } from "../features/hub/lifecycle.js";
import { ensureAppBuilt } from "../core/app-build.js";
import {
  closeHub,
  makeHubFeed,
  makeHubHandler,
  makeHubStream,
  startHubServer,
} from "../features/hub/server.js";
import { makeNotifier } from "../features/hub/notifier.js";
import { makeMacCheck, saveFile } from "../features/hub/mac-check.js";
import { makeCardPost, makeWeeklyCards } from "../features/hub/weekly-cards.js";
import { frameworkDir } from "../features/hub/mac-check.framework.js";
import { ghReportReader, makeProjectWatch } from "../features/hub/weekly-projects.js";
import { hooksOffWarning } from "./install-main-guard.js";

/** The framework checkout this file lives in. */
const INSTALL_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

/** @typedef {import("../features/hub/server.js").HubFeed} HubFeed */
/** @typedef {import("../features/hub/server.js").HubStream} HubStream */

export const DEFAULT_HUB_PORT = 3110;

/** XENOMOON_HUB_PORT when it is a positive integer, else the default.
 * @param {string | undefined} raw @returns {number} */
export function hubPort(raw) {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : DEFAULT_HUB_PORT;
}

/** Ask the port who holds it, through the ping route, which does no work (status would wait on
 * project probes, so a stalled project would read as a stranger).
 * @param {string} base @param {typeof fetch} fetchImpl
 * @returns {Promise<"hub" | "free" | "other">} */
async function probePort(base, fetchImpl) {
  /** @type {Response} */
  let res;
  try {
    res = await fetchImpl(`${base}/api/hub/ping`, { signal: AbortSignal.timeout(1000) });
  } catch (err) {
    const cause = /** @type {{ cause?: { code?: unknown } }} */ (err)?.cause;
    return cause?.code === "ECONNREFUSED" ? "free" : "other";
  }
  if (res.status !== 200) return "other";
  try {
    /** @type {unknown} */
    const json = await res.json();
    const body = /** @type {{ hub?: unknown } | null} */ (json);
    return body?.hub === true ? "hub" : "other";
  } catch {
    return "other";
  }
}

/** @param {number} port @returns {string} */
const heldLine = (port) => `port ${port} is held by another server; set XENOMOON_HUB_PORT`;

/** Probe the port before listening; true when the hub must not listen (exit already called).
 * @param {{ port: number, host: string, fetchImpl: typeof fetch, log: (line: string) => void, exit: (code: number) => void }} o
 * @returns {Promise<boolean>} */
async function refusedBeforeListen({ port, host, fetchImpl, log, exit }) {
  const base = `http://${host}:${port}`;
  const holder = await probePort(base, fetchImpl);
  if (holder === "free") return false;
  log(holder === "hub" ? `hub already running at ${base}` : heldLine(port));
  exit(holder === "hub" ? 0 : 1);
  return true;
}

/** Build the page before listening; true when the build failed (error on stderr, exit 1 called).
 * @param {{ ensureBuilt: () => Promise<unknown>, errLog: (line: string) => void, exit: (code: number) => void }} o
 * @returns {Promise<boolean>} */
export async function buildFailedBeforeListen({ ensureBuilt, errLog, exit }) {
  try {
    await ensureBuilt();
    return false;
  } catch (err) {
    // An AppBuildError's message already carries Vite's output.
    errLog(err instanceof Error ? err.message : String(err));
    exit(1);
    return true;
  }
}

/** The port probe (skipped on port 0), then the page build when `ensureBuilt` is given; true when
 * the hub must not listen (exit already called).
 * @param {Parameters<typeof refusedBeforeListen>[0] & { errLog: (line: string) => void, ensureBuilt: (() => Promise<unknown>) | undefined }} o
 * @returns {Promise<boolean>} */
async function refusedBeforeStart({ ensureBuilt, errLog, ...probe }) {
  if (probe.port !== 0 && (await refusedBeforeListen(probe))) return true;
  return ensureBuilt ? buildFailedBeforeListen({ ensureBuilt, errLog, exit: probe.exit }) : false;
}

/** Listen; a port taken between the probe and listen logs the held line and exits 1 (null).
 * @param {{ handler: (req: import("node:http").IncomingMessage, res: import("node:http").ServerResponse) => void, host: string, port: number, log: (line: string) => void, exit: (code: number) => void }} o
 * @returns {Promise<{ server: import("node:http").Server, address: string } | null>} */
async function listenOrRefuse({ handler, host, port, log, exit }) {
  try {
    return await startHubServer({ handler, host, port });
  } catch (err) {
    if (/** @type {{ code?: unknown }} */ (err)?.code !== "EADDRINUSE") throw err;
    log(heldLine(port));
    exit(1);
    return null;
  }
}

/** SIGINT/SIGTERM stop the watcher, the notifier and the Mac check, end the open streams, close the
 * hub and exit 0. However the server closes, those stop with it and the signal listeners go away.
 * @param {{ server: import("node:http").Server, feed: HubFeed, stream: HubStream, notifier?: { stop: () => void }, macCheck?: { stop: () => void } }} parts
 * @param {(code: number) => void} exit */
function closeOnSignals(parts, exit) {
  const stop = () => {
    void closeHub(parts).then(() => {
      exit(0);
    });
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  parts.server.once("close", () => {
    parts.feed.stop();
    parts.notifier?.stop();
    parts.macCheck?.stop();
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
  });
}

/** The feed, with the notifier's listener when a factory is given (on unless the environment's
 * XENOMOON_HUB_NOTIFY is "0"); the returned stop ends the notifier once (a no-op without one).
 * `macCheck` gives the view's last Mac check.
 * @param {Parameters<typeof makeHubFeed>[0]["load"]} load
 * @param {typeof makeNotifier | undefined} make
 * @param {() => import("../features/hub/mac-check.js").MacCheckView | null} macCheck */
function feedWithNotifier(load, make, macCheck) {
  /** @type {import("../features/hub/mac-check.js").Announce} */
  const silent = () => Promise.resolve(false);
  if (!make) {
    const feed = makeHubFeed({ load, aggregate, macCheck });
    return { feed, notifier: { stop: () => {} }, announce: silent };
  }
  const notifier = make({ enabled: process.env.XENOMOON_HUB_NOTIFY !== "0" });
  let stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    notifier.stop();
  };
  const feed = makeHubFeed({ load, aggregate, macCheck, onRowChange: notifier.onRowChange });
  return { feed, notifier: { stop }, announce: notifier.announce };
}

/** The Mac check when a factory is given and the environment's XENOMOON_HUB_MAC_CHECK is not "0";
 * each new result refreshes the feed (so the page hears it); its messages go through `announce`.
 * Null otherwise.
 * @param {typeof makeMacCheck | undefined} make @param {() => HubFeed | null} feedOf
 * @param {import("../features/hub/mac-check.js").Announce} announce
 * @param {Parameters<typeof makeHubFeed>[0]["load"]} load the hub's projects: the framework is the
 *   first of the domain "framework" (#255)
 * `weeklyTest` makes the one fixed test card for the framework project (#326 F14).
 * @param {import("../features/hub/weekly-projects.js").ReportReader | undefined} read the private
 *   projects' report reader (#326 slice 4); none: no project's report is looked at
 * @returns {(import("../features/hub/mac-check.js").MacCheck & { weeklyTest: () => Promise<boolean> }) | null} */
function macCheckOf(make, feedOf, announce, load, read) {
  if (!make || process.env.XENOMOON_HUB_MAC_CHECK === "0") return null;
  // The weekly cards (#326): kept beside the Mac check's state, handed to the project's own server.
  const post = makeCardPost({ rows: () => load().rows, snapshot: (rows) => aggregate(rows) });
  const dir = path.join(homedir(), ".xenomoon", "mac-check");
  const cards = makeWeeklyCards({ dir, save: saveFile, post, announce });
  // The private projects' cards (#326 slice 4): each project's report, looked at every 5 minutes.
  // Only the CLI passes the real reader, so a test never reaches GitHub.
  const rows = () => load().rows;
  const watch = read
    ? makeProjectWatch({ rows, read, cards, dir, save: saveFile })
    : { start: () => {}, stop: () => {} };
  const check = make({
    onChange: () =>
      void feedOf()
        ?.refresh()
        .catch(() => {}),
    announce,
    framework: () => frameworkDir(load().rows),
    cards,
  });
  return {
    ...check,
    start: () => {
      check.start();
      cards.start();
      watch.start();
    },
    stop: () => {
      watch.stop();
      cards.stop();
      check.stop();
    },
    weeklyTest: async () => {
      const project = frameworkDir(load().rows);
      return project ? (await cards.testCard(project)).card !== null : false;
    },
  };
}

/** The feed with its notifier and the Mac check whose result the view shows; `macRun` is the check,
 * or a no-op start/stop without one; `reports` gives its report (null without one: a 404).
 * @param {Parameters<typeof makeHubFeed>[0]["load"]} load
 * @param {typeof makeNotifier | undefined} make @param {typeof makeMacCheck | undefined} makeCheck
 * @param {import("../features/hub/weekly-projects.js").ReportReader | undefined} read */
function hubParts(load, make, makeCheck, read) {
  /** @type {HubFeed | null} */
  let feedRef = null;
  /** @type {import("../features/hub/mac-check.js").Announce} */
  let announceRef = () => Promise.resolve(false);
  const macCheck = macCheckOf(
    makeCheck,
    () => feedRef,
    (text) => announceRef(text),
    load,
    read,
  );
  const parts = feedWithNotifier(load, make, () => macCheck?.view() ?? null);
  const { feed, notifier } = parts;
  feedRef = feed;
  announceRef = parts.announce;
  const macRun = macCheck ?? { start: () => {}, stop: () => {} };
  const reports = { report: () => macCheck?.report() ?? null };
  // The hub's test card address (#326 F14) only with weekly cards.
  const weekly = macCheck ? { weeklyTest: macCheck.weeklyTest } : {};
  return { feed, notifier, reports, macRun, weekly };
}

/** One warning line when the install is bound and its git hooks are off.
 * @param {string} installDir @param {(line: string) => void} errLog */
function warnWhenHooksOff(installDir, errLog) {
  const warning = hooksOffWarning(installDir);
  if (warning) errLog(`warning: ${warning}`);
}

/**
 * @typedef {{
 *   port?: number,
 *   host?: string,
 *   sidecarDir?: string,
 *   registryFile?: string,
 *   log?: (line: string) => void,
 *   errLog?: (line: string) => void,
 *   exit?: (code: number) => void,
 *   ensureBuilt?: () => Promise<unknown>,
 *   distDir?: string,
 *   installDir?: string,
 *   fetchImpl?: typeof fetch,
 *   load?: () => { rows: import("../features/hub/rows.js").HubRow[], errors: import("../features/hub/rows.js").HubError[] },
 *   makeNotifier?: typeof makeNotifier,
 *   makeMacCheck?: typeof makeMacCheck,
 *   readReports?: import("../features/hub/weekly-projects.js").ReportReader,
 * }} HubOptions
 */

/** Start the hub, or report the one already running. The page build runs after the port probe (a
 * second hub exits before it) and before listen; without `ensureBuilt` no build runs, without
 * `makeNotifier` no notification is shown, without `makeMacCheck` no Mac check runs (the CLI passes
 * all three, so a test never shows a notification nor runs claude).
 * @param {HubOptions} [options]
 * @returns {Promise<{ server: import("node:http").Server, address: string } | null>} null when it exited */
export async function runHub({
  port = hubPort(process.env.XENOMOON_HUB_PORT),
  host = "127.0.0.1",
  sidecarDir = path.join(homedir(), ".xenomoon", "hub"),
  registryFile,
  log = console.log,
  errLog = console.error,
  exit = process.exit,
  ensureBuilt,
  distDir,
  installDir = INSTALL_DIR,
  fetchImpl = fetch,
  load = makeRowLoader({ sidecarDir, ...(registryFile ? { registryFile } : {}) }),
  makeNotifier: make,
  makeMacCheck: makeCheck,
  readReports,
} = {}) {
  if (await refusedBeforeStart({ port, host, fetchImpl, log, errLog, exit, ensureBuilt }))
    return null;
  // ownHost is known only after listen (port 0); the handler reads it per request via this getter.
  let ownHost = `${host}:${port}`;
  const { feed, notifier, reports, macRun, weekly } = hubParts(load, make, makeCheck, readReports);
  const stream = makeHubStream(feed);
  const deps = {
    load,
    feed,
    stream,
    lifecycle: makeLifecycle({ load }),
    ...(distDir ? { distDir } : {}),
    macCheck: reports,
    ...weekly,
    get ownHost() {
      return ownHost;
    },
  };
  const started = await listenOrRefuse({ handler: makeHubHandler(deps), host, port, log, exit });
  if (!started) return null; // the feed and the Mac check never started: nothing to stop
  const { server, address } = started;
  ownHost = address.replace(/^http:\/\//, "");
  closeOnSignals({ server, feed, stream, notifier, macCheck: macRun }, exit);
  void feed.start(); // never rejects; status and stream wait for its first read
  macRun.start(); // a round now, then each hour (macOS only)
  log(`hub listening at ${address}`);
  warnWhenHooksOff(installDir, errLog);
  return started;
}

if (process.argv[1] === fileURLToPath(import.meta.url))
  await runHub({
    ensureBuilt: ensureAppBuilt,
    makeNotifier,
    makeMacCheck,
    readReports: ghReportReader(),
  });
