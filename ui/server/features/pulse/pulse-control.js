// Pulse's scheduler — ONE timer per server process, not one per websocket.
//
// Why a singleton: handleConnection() builds a fresh inbox per browser connection, so a
// per-connection timer would mean two tabs both computing the same delta and both injecting the
// same beat. All connections live in this one process (the port is pinned per project in
// .xenomoon.json), so a module-level timer plus "deliver to the most recently active session" is
// the whole fix — no lockfile, no lease. Two SERVER PROCESSES on one project would still race;
// the port binding prevents that, and it is the known boundary rather than a solved case.
//
// Deliberately NOT built on makeCheckLoop: that function reads readAutonomous(), writes
// recordCheck() and sends `autonomousMode` — it is Autonomous Mode, not a reusable timer. The two
// mechanics worth copying are here instead: skip the tick when the session is busy (never stack
// turns) and unref the timer (never block process exit).
import { readAutonomous } from "../autonomous/autonomous-store.js";
import { runChecks } from "./pulse-checks.js";
import { isPaused } from "../tasks/pause.js";
import { readTasks } from "../tasks/tasks-store.js";
import { flowIssueOf, isOpenFlow } from "../../../lib/flow-key.js";
import { PROJECT_DIR } from "../../core/config.js";
import {
  readPulse,
  recordBeat,
  pruneSeen,
  sleepPulse,
  wakePulse,
  publicPulse,
  FLAT_BEATS_TO_SLEEP,
} from "./pulse-store.js";

/** @typedef {import("@anthropic-ai/claude-agent-sdk").SDKUserMessage} SDKUserMessage */
/** @typedef {import("../../../lib/types.js").OutMsg} OutMsg */
/** @typedef {import("../../../lib/types.js").PulseItem} PulseItem */
/** `sid`: the session's SDK id, read when news is routed (#327; null until the SDK names it).
 * @typedef {{ id: number, push: (m: SDKUserMessage) => void, send: (o: OutMsg) => void, isBusy: () => boolean, lastActive: number, sid?: () => string | null | undefined }} PulseSession */

/** Live sessions, newest activity wins delivery. @type {Map<number, PulseSession>} */
const sessions = new Map();
/** @type {ReturnType<typeof setInterval> | null} */
let timer = null;
let nextId = 1;
let beating = false; // a beat is async — never let a second one overlap it

/** The session a beat is delivered to: the most recently active one. @returns {PulseSession | null} */
function target() {
  let best = null;
  for (const s of sessions.values()) if (!best || s.lastActive > best.lastActive) best = s;
  return best;
}

/** Broadcast the Pulse view to every connected client (the LED is per-browser, not per-session).
 * @param {import("../../../lib/types.js").Pulse} state */
function broadcast(state) {
  const view = publicPulse(state);
  for (const s of sessions.values()) s.send({ type: "pulse", payload: view });
}

/** The synthetic turn a found beat injects. Facts only — the doctrine lives in the spine, so we
 * don't pay for it on every beat. @param {number} n @param {PulseItem[]} items @returns {SDKUserMessage} */
function beatTurn(n, items) {
  const lines = items.map((i) => `· ${i.title} → ${i.action}`).join("\n");
  return {
    type: "user",
    parent_tool_use_id: null,
    message: {
      role: "user",
      content: [
        {
          type: "text",
          text:
            `[pulse · beat ${n}] changed since last beat:\n${lines}\n\n` +
            "Reconcile only (spine: Pulse). Land what is routine, file an ask-task for anything " +
            "needing the human, then stop. No code, no refactor, no new slices.",
        },
      ],
    },
  };
}

/** @typedef {{ paused: () => boolean, checks: typeof runChecks }} BeatDeps */
/** The real pause reader and sweep; tests replace them through beatNow. @type {BeatDeps} */
const BEAT_DEPS = { paused: () => isPaused(PROJECT_DIR), checks: runChecks };

/** News on an issue an open session held, kept until it is delivered (#327): by issue, so it goes
 * to whoever holds the issue at delivery, and a session's end does not drop it.
 * @type {Map<string, { n: number, items: PulseItem[] }>} */
const kept = new Map();

/** The issue a Pulse item names, if any. @param {PulseItem} item */
const issueOf = (item) => /^issue:(\d+):/.exec(item.id)?.[1];

/** The open session that holds `issue` now (#327): its open flow on the board carries that
 * session's SDK id. None for an issue no open session holds.
 * @param {string | undefined} issue @param {import("../../../lib/types.js").Task[]} board
 * @returns {PulseSession | undefined} */
function holderOf(issue, board) {
  const flow = issue ? board.find((t) => isOpenFlow(t) && flowIssueOf(t) === issue) : undefined;
  const sid = flow?.flow?.session;
  if (!sid) return undefined;
  for (const s of sessions.values()) if (s.sid?.() === sid) return s;
  return undefined;
}

/** The most recently active session that is free, if any. @returns {PulseSession | undefined} */
function freeTarget() {
  let best;
  for (const s of sessions.values())
    if (!s.isBusy() && (!best || s.lastActive > best.lastActive)) best = s;
  return best;
}

/** Deliver the kept news (#327): each issue's news goes to the session that holds the issue now,
 * once it is free; news on an issue no open session holds any more goes to the most recently
 * active session that is free. @param {import("../../../lib/types.js").Task[]} board */
function flushKept(board) {
  for (const [issue, k] of kept) {
    const s = holderOf(issue, board) ?? freeTarget();
    if (s && !s.isBusy()) {
      kept.delete(issue);
      s.push(beatTurn(k.n, k.items));
    }
  }
}

/** Inject the beat turn, unless the project is paused now (asked at delivery, #159: a beat skipped
 * under the pause is not kept). News on an issue an open session holds is kept for that issue and
 * goes to its holder at delivery (#327); the rest goes to the session most recently active, unless it is busy.
 * @param {number} n @param {PulseItem[]} fired @param {() => boolean} paused */
function deliver(n, fired, paused) {
  if (paused()) return;
  const board = readTasks();
  /** @type {PulseItem[]} */
  const rest = [];
  for (const item of fired) {
    const issue = issueOf(item);
    if (!issue || !holderOf(issue, board)) rest.push(item);
    // One entry per item id: the newest replaces the older (#327).
    else kept.set(issue, { n, items: [...(kept.get(issue)?.items ?? []).filter((i) => i.id !== item.id), item] }); // prettier-ignore
  }
  flushKept(board);
  const live = target(); // re-resolve: the async checks may have outlived the old target
  if (rest.length && live && !live.isBusy()) live.push(beatTurn(n, rest));
}

/** One beat. Runs the checks, keeps only NEW or CHANGED items, injects a turn if there are any.
 * Never throws — a failed beat records its error and the loop keeps its rhythm. While the project
 * is paused (#159, asked before the sweep and again at delivery) no turn is injected.
 * @param {BeatDeps} deps */
async function beat({ paused, checks }) {
  if (beating || paused()) return;
  if (kept.size) flushKept(readTasks());
  const state = readPulse();
  if (!state.active || state.sleeping) return;
  // Autonomous owns the session while it runs; a second injector would double-drive the Hive.
  if (readAutonomous().active) return;
  const to = target();
  if (!to || to.isBusy()) return; // no one to tell, or a turn is already in flight

  beating = true;
  try {
    const now = new Date().toISOString();
    const { items, error, degraded } = await checks(state.scope);
    // Delta: fire on a new id, or on an id whose action-deciding fingerprint changed.
    const fired = items.filter((i) => state.seen[i.id] !== i.fp);
    const suppressed = items.length - fired.length;

    // A DEGRADED sweep (a check could not run) must never be folded into the delta memory or the
    // sleep counter. Pruning on a blind sweep would wipe `seen` and re-report everything once the
    // eye returns, and counting it as flat would nap on a broken sensor — the failure that shipped:
    // five "clean" beats that had checked nothing at all.
    if (!degraded) pruneSeen(items.map((i) => i.id));
    const next = recordBeat({ fired, suppressed, now, error, flat: !degraded });

    if (fired.length) deliver(next.beats, fired, paused);
    broadcast(!degraded && next.flatBeats >= FLAT_BEATS_TO_SLEEP ? sleepPulse(now) : next);
  } catch (err) {
    const state2 = recordBeat({
      fired: [],
      suppressed: 0,
      now: new Date().toISOString(),
      error: err instanceof Error ? err.message : String(err),
    });
    broadcast(state2);
  } finally {
    beating = false;
  }
}

/** Start/stop the singleton timer to match persisted state. Safe to call repeatedly. */
export function syncTimer() {
  const state = readPulse();
  const wanted = state.active && !state.sleeping && sessions.size > 0;
  if (!wanted) {
    if (timer) clearInterval(timer);
    timer = null;
    return;
  }
  if (timer) return; // already ticking at the right cadence
  timer = setInterval(() => void beat(BEAT_DEPS), state.intervalMs);
  timer.unref?.(); // never hold the process open
}

/** Register a live session as a possible delivery target.
 * @param {Omit<PulseSession, "id" | "lastActive">} s @returns {number} handle for unregister */
export function registerSession(s) {
  const id = nextId++;
  sessions.set(id, { ...s, id, lastActive: Date.now() });
  s.send({ type: "pulse", payload: publicPulse(readPulse()) });
  syncTimer();
  return id;
}

/** @param {number} id */
export function unregisterSession(id) {
  sessions.delete(id); // its kept news stays, by issue, for whoever holds the issue next (#327)
  syncTimer();
}

/** Any human message: this session becomes the delivery target, and a sleeping Pulse wakes
 * silently — the human never has to remember to switch it back on. @param {number} id */
export function noteHumanActivity(id) {
  const s = sessions.get(id);
  if (s) s.lastActive = Date.now();
  const state = readPulse();
  if (state.active && state.sleeping) broadcast(wakePulse(new Date().toISOString()));
  syncTimer();
}

/** Fire a beat now (arming, or mcp__ui__pulse op:"now"). @param {Partial<BeatDeps>} [deps] tests */
export async function beatNow(deps) {
  await beat({ ...BEAT_DEPS, ...deps });
}

/** Re-broadcast current state to every client (after arm/disarm from a control message). */
export function publish() {
  broadcast(readPulse());
  syncTimer();
}
