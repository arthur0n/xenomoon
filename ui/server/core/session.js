// One WebSocket connection == one Claude Code session — but no longer one-to-one for its
// LIFETIME: the browser socket is swappable (connection.js Conn), a disconnect DETACHES rather
// than aborts, and a reconnecting client re-attaches to the same live session (registry.js), so
// in-flight sub-agents survive a blip. This file allocates the per-connection state and drives
// the SDK stream. The layers with clean seams live beside it: connection plumbing + detach/grace
// lifecycle (connection.js), stream bookkeeping (session-stream-tracker.js), the permission layer
// (session-permissions.js), browser-message dispatch (session-client-messages.js), and
// plugin resolution (session-plugins.js).
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { query } from "@anthropic-ai/claude-agent-sdk";
import { features } from "./feature-port.js";
import { buildUiServer } from "../mcp-tools/ui-server.js";
import { maybeKickoffSyncHold } from "./first-boot.js";
import { runWithRetry } from "./stream.js";
import { getLive, trackSession, findByKey, registerLive } from "./registry.js";
import { keyMatches } from "./key-hash.js";
import {
  closeForGood,
  createLogger,
  createInbox,
  makeWaitFor,
  buildSessionHooks,
  teardown,
  evaluateGrace,
  flushBuffer,
  replayPending,
  onSocketDetach,
  helloMessage,
  BOOT,
} from "./connection.js";
import { trackMessage, settleAllBackground } from "./session-stream-tracker.js";
import { makeCallerQueue, makeCanUseTool } from "./session-permissions.js";
import { handleClientMessage, setReopenChat } from "./session-client-messages.js";
import { chatKnown } from "./chat-known.js";
import { resolveSessionPlugins, resolveSessionRoots } from "./session-plugins.js";
import { browserExtraArgs } from "./session-browser.js";
import { buildSessionEnv } from "./session-env.js";
import { SESSION_DISALLOWED_TOOLS, SESSION_SETTINGS } from "./session-settings.js";
import { countPushes, makeTurnEnd } from "./turn-end.js";
import { restoreOtherAtEnd } from "./restore-other.js";
import { armUnlessHeld, dropLoops } from "./autonomous-holder.js";
import { readOwnerRules } from "./owner-rules.js";
import { readOwnerAsks, readOwnerRequests, readOwnerTyped } from "./owner-requests.js";
import { closeTurn, guardedChat } from "../../lib/own-folder-changes.js";
import { readChat, scheduleChatSave } from "./chat-store.js";
import { sdkModel } from "../../lib/sdk-model.js";

import {
  DEFAULT_POLICY,
  MODEL,
  EFFORT,
  getOrchestratorPrompt,
  getHermesBlock,
  getCodexBlock,
  getClaudeReviewerBlock,
  getEconomicsBlock,
  getIssuekitBlock,
  getBranchModelBlock,
  getKimiBlock,
  getHermesConfig,
  getKimiConfig,
  PROJECT_DIR,
  FRAMEWORK_PLUGIN_DIR,
  DOMAIN_PLUGIN_DIR,
  CODEX_PLUGIN_DIR,
  getCodexConfig,
  AUTO_ALLOW_TOOLS,
  DOMAIN,
} from "./config.js";

/**
 * The settings a project session loads: the project's (CLAUDE.md, .claude/) and its local file.
 * No "user": the owner's personal skills, hooks and settings of ~/.claude stay out (#112). His
 * ~/.claude/CLAUDE.md still loads, in the main session and in sub-agents: the project's CLAUDE.md is
 * found by a walk up the parent folders, which reaches it for a project under his home folder, as it
 * does a workspace parent's CLAUDE.md. His file holds no rules today (#202).
 * @type {readonly ("project" | "local")[]}
 */
export const SETTING_SOURCES = Object.freeze(["project", "local"]);

/** @typedef {import("../../lib/types.js").OutMsg} OutMsg */
/** @typedef {import("../../lib/types.js").Reply} Reply */
/** @typedef {import("../../lib/types.js").WaitFor} WaitFor */
/** @typedef {import("../../lib/types.js").RunningAgentWire} RunningChip */
/** @typedef {import("@anthropic-ai/claude-agent-sdk").SDKUserMessage} SDKUserMessage */
/** @typedef {import("./connection.js").Pending} Pending */
/** @typedef {import("./connection.js").Conn} Conn */
/** @typedef {import("./connection.js").LiveSession} LiveSession */
/** Per-connection mutable session state, shared between runSession and the client-message
 * handlers. `autonomousLoop` is set by runSession once the check loop is built.
 * @typedef {{ policy: string, query?: { interrupt?: () => Promise<void>, stopTask?: (taskId: string) => Promise<void> }, autonomousLoop?: import("./feature-port.js").CheckLoop, autonomousActive?: boolean, pulseId?: number, fetchedDocs?: Set<string> }} SessionState */

/** Everything appended to Claude Code's own preset: the orchestrator role, then the blocks that
 * describe THIS session's actual team and tools. Hermes/Kimi/Codex appear only when those
 * integrations are on, so the routing instructions never name a worker that is not there. With
 * Codex switched off the Claude reviewer's block takes its place (#272); the test is the setting
 * itself, as in reviewerFor, not `codexOn` (which is also false when the Codex plugin is missing).
 * @param {boolean} codexOn @returns {string} */
export function orchestratorAppend(codexOn) {
  return (
    getOrchestratorPrompt() +
    (getHermesConfig().enabled ? "\n\n" + getHermesBlock() : "") +
    (getKimiConfig().enabled ? "\n\n" + getKimiBlock() : "") +
    (codexOn ? "\n\n" + getCodexBlock() : "") +
    (getCodexConfig().enabled ? "" : "\n\n" + getClaudeReviewerBlock()) +
    "\n\n" +
    getEconomicsBlock() +
    // `issuekit` runs by name in every agent (plugin/hooks/issuekit-on-path.sh).
    "\n\n" +
    getIssuekitBlock() +
    // The project's way of working (`waysOfWorking` in its settings); when none is recorded the block
    // tells the orchestrator to ask the setup questions one at a time, so it is never empty.
    (getBranchModelBlock() ? "\n\n" + getBranchModelBlock() : "")
  );
}

/** The turn-end hook of one session: a turn that ends mid-work with nothing waiting on the owner
 * gets one nudge (turn-end.js, #112). @param {LiveSession} ls
 * @param {import("./turn-end.js").CountedInbox} inbox @param {Map<string, RunningChip>} running */
const turnEndHook = (ls, inbox, running) =>
  makeTurnEnd({
    readTasks: () => features().tasks.readTasks(),
    pending: ls.pending,
    runningAgents: () => running.size,
    inbox,
    busy: ls.busy,
    abort: ls.abort,
    paused: () => features().tasks.isPaused(PROJECT_DIR), // quiet under the pause (#159)
    send: ls.send,
    textWait: ls.textWait,
    // The proof run (#241): this session's SDK id (#327), and whether the run's session still works.
    key: () => ls.id,
    works: (k) => {
      const s = getLive(k);
      return !!s && !s.done && s.busy.value;
    },
  });

/** A turn-end hook that first closes the files the owner's order opened for this chat (#334).
 * @template {unknown[]} A @param {LiveSession} ls @param {(...a: A) => void} next
 * @returns {(...a: A) => void} */
const closingTurn =
  (ls, next) =>
  (...a) => {
    closeTurn(PROJECT_DIR, ls.id);
    next(...a);
  };

/** The session's own MCP tools (ui-server.js), moved out of runSession (its line cap): its inbox
 * push, its log and its key, so a board question remembers which session asked (#156); the
 * autonomous tool's "complete"/"pause" disarm every session's check loop (autonomous-holder.js).
 * @param {LiveSession} ls @param {Omit<Parameters<typeof buildUiServer>[0], "hermesPush" | "log" | "key" | "session" | "disarm">} deps */
const uiTools = (ls, deps) =>
  buildUiServer({
    ...deps,
    hermesPush: ls.inbox.push,
    log: ls.log,
    key: ls.key,
    session: () => ls.id, // the board names a session by its SDK id (#327)
    disarm: () => {
      dropLoops(ls.session.autonomousLoop);
    },
  });

/**
 * Drive the Claude Code session and stream its messages to the browser.
 * @param {{ resumeId: string | null, inbox: import("./turn-end.js").CountedInbox, send: (obj: OutMsg) => void, canUseTool: import("@anthropic-ai/claude-agent-sdk").CanUseTool, abort: AbortController, waitFor: WaitFor, agentByTool: Map<string, string>, callers: import("./session-permissions.js").CallerQueue, session: SessionState, ls: LiveSession }} deps
 */
function runSession({
  resumeId,
  inbox,
  send,
  canUseTool,
  abort,
  waitFor,
  agentByTool,
  callers,
  session,
  ls,
}) {
  /** @type {Set<string>} */
  const bgSpawns = new Set(); // tool_use ids spawned with run_in_background
  /** @type {Map<string, string>} */
  const bgBoard = new Map(); // sdk task_id -> bridged board task id
  /** @type {Map<string, RunningChip>} */
  const runningByTask = new Map(); // sdk task_id -> live sub-agent chip (authoritative running set)
  // `busy.value` lets the check loop skip ticks mid-turn AND drives the detach grace
  // (connection.js evaluateGrace). It lives on the LiveSession so the grace policy can read it;
  // stash loop on session so the control handler + autonomous tool can arm/disarm it.
  const busy = ls.busy;
  const { autonomous, pulse } = features(); // read at session start, never at load (#154)
  const checkLoop = autonomous.makeCheckLoop({ push: inbox.push, send, isBusy: () => busy.value });
  const { onSessionId, onBusyChange } = buildSessionHooks({ ls, send, session, runningByTask });
  session.autonomousLoop = checkLoop;
  // Pulse is a PROCESS singleton (one timer for all connections), so a session only registers
  // itself as a possible delivery target — see features/pulse/pulse-control.js for why.
  session.pulseId = pulse.registerSession({ push: inbox.push, send, isBusy: () => busy.value, sid: () => ls.id }); // prettier-ignore
  // The files the owner's order opened for this chat close also when the session ends or errors,
  // and a resumed session starts with none open (#334); a refused resume takes the error path.
  void guardedChat(PROJECT_DIR, resumeId, () => ls.id, {
    body: async () => {
      ls.resync(); // the same authoritative snapshots a re-attaching client gets
      // Only an unread continue and the sync hold speak by themselves, in one turn; a project that needs setup waits for the page's
      // `start_setup` (session-client-messages.js, first-boot.js startSetup).
      maybeKickoffSyncHold(inbox.push);
      // Re-arm the check loop if a goal survived the reconnect (resync already sent the flag).
      // fireNow=true on resume: first interval tick is 5 min away
      armUnlessHeld(checkLoop, (session.autonomousActive = autonomous.readAutonomous().active));
      if (resumeId) {
        // the timeline starts from the saved chat (startSession) plus the transcript turns written
        // after it; a session with no saved chat, from its transcript alone. The page gets it as
        // entries, like a reload (#176).
        ls.chat.seed(features().transcripts.sessionHistory(resumeId, ls.chat.savedAt()));
        send({ type: "history", entries: ls.chat.entries() });
        send({ type: "status", text: `resumed session ${resumeId.slice(0, 8)}…` });
      } else {
        send({ type: "status", text: `session starting in ${PROJECT_DIR}` });
      }
      // The framework plugin ALWAYS loads, then the domain plugin when its folder exists; the
      // OPTIONAL Codex plugin only when enabled AND vendored (session-plugins.js owns the gating).
      const codexOn = getCodexConfig().enabled && existsSync(CODEX_PLUGIN_DIR);
      const plugins = resolveSessionPlugins({
        baseDir: FRAMEWORK_PLUGIN_DIR,
        domainDir: DOMAIN_PLUGIN_DIR,
        codexEnabled: getCodexConfig().enabled,
        codexDir: CODEX_PLUGIN_DIR,
      });
      // Wrapped so runWithRetry rebuilds it on each 529-retry attempt, resuming the SAME session.
      /** @param {string | null} resume */
      const makeQuery = (resume) =>
        query({
          // A continue turn dropped by a newer pause is skipped; one read removes its note (#168).
          prompt: features().tasks.readContinueTurns(inbox.iterable),
          options: {
            ...(resume ? { resume } : {}),
            // The session runs in the project folder. Under a way that works on branches, each issue
            // is built in its own worktree, made by `issuekit worktree` (a sibling of the project
            // folder). Approvals do not depend on the path. One builder runs at a time per worktree;
            // the dispatch rules are in the `pipeline-dispatch` skill and the flow's build.md.
            cwd: PROJECT_DIR,
            // The session's variables (Bash timeouts lifted, fork subagents off, auto-background
            // dropped; rules in session-env.js), read from process.env NOW: the server sets the
            // project's GitHub identity after this module loads (index.js), so never a load-time copy.
            env: buildSessionEnv(process.env, PROJECT_DIR),
            // The framework's agents/skills/hooks come from the plugin (single source of truth),
            // not from copies in the project — the project folder stays pure. Its slash commands
            // (`/codex:review`) expand from the user's prompt text, and its `codex:codex-rescue`
            // subagent becomes delegable when the Codex plugin is on. skipMcpDiscovery inside:
            // the UI owns its MCP tools (below). Capabilities namespace as `xenomoon:`.
            plugins,
            // The framework plugin (agents/skills/hooks, library/) and the domain plugin live
            // OUTSIDE the project cwd. Mount each as an extra working root so researcher
            // agents can read it AND write new knowledge / promoted capabilities back into
            // the framework (the self-improvement loop). Gated by policy + hooks.
            additionalDirectories: resolveSessionRoots(FRAMEWORK_PLUGIN_DIR, DOMAIN_PLUGIN_DIR),
            // Pick up the project's CLAUDE.md + any project-local .claude/ (project-specific
            // agents/skills the user hasn't promoted to the framework yet). Never "user"; the
            // CLAUDE.md files of the parent folders load too (SETTING_SOURCES).
            settingSources: [...SETTING_SOURCES],
            // No Co-Authored-By trailer on the session's commits (#161; session-settings.js).
            settings: SESSION_SETTINGS,
            // Bare-name pre-approval for the read/research/exec toolset, so a
            // BACKGROUNDED (headless) sub-agent — which has no approver and so auto-denies
            // anything not pre-approved — can actually research. Argument-scoped settings
            // rules (Bash(**), Read(**)) do NOT reach headless sub-agents; only bare names
            // do (see config.js). Bash stays safe via the destructive-* PreToolUse hooks.
            allowedTools: AUTO_ALLOW_TOOLS,
            // The four built-ins the framework never uses leave the session (#257).
            disallowedTools: [...SESSION_DISALLOWED_TOOLS],
            model: sdkModel(MODEL),
            // Orchestrator routes more than it reasons; sub-agents override via their
            // own `effort:` frontmatter while active.
            effort: EFFORT,
            // Skill index = a tight allowlist (resolveSessionSkills): the framework meta floor
            // (caveman and the like) + the built-ins the user enabled via the skill wizard
            // (skillOverrides). DOMAIN skills are excluded — both the framework's domain-specific skills
            // and the project's own `.claude/skills` — because the orchestrator only routes; those
            // belong to the implementer agents. A context filter, not a sandbox: unlisted skills
            // stay on disk and remain loadable by the agents that list them.
            skills: features().skills.resolveSessionSkills(),
            // Keep Claude Code's tooling behavior, append the orchestrator role.
            // Hermes and Codex blocks are injected only when those integrations are active,
            // so the orchestrator's routing instructions match the actual team each session.
            systemPrompt: {
              type: "preset",
              preset: "claude_code",
              append: orchestratorAppend(codexOn),
            },
            canUseTool,
            abortController: abort,
            mcpServers: { ui: uiTools(ls, { waitFor, callers, send }) },
            // `--chrome` when the baked descriptor says browser: "chrome"; {} otherwise, which is the
            // SDK's own default for extraArgs (see session-browser.js).
            extraArgs: browserExtraArgs(DOMAIN.browser),
          },
        });
      // Stream the session, auto-retrying a sustained API 529 every 5 min (resume, self-
      // stopping) instead of dying on the first overload. runWithRetry owns session.query
      // and the "session ended"/"resumed after overload" status; non-overload errors
      // propagate to the catch below.
      await runWithRetry({
        makeQuery,
        trackMessage,
        trackDeps: { agentByTool, bgSpawns, bgBoard, runningByTask, send, session: () => ls.id },
        send,
        abort,
        busy,
        session,
        inbox,
        resumeId,
        onSessionId,
        onBusyChange,
        onTurnEnd: closingTurn(ls, turnEndHook(ls, inbox, runningByTask)), // the turn-end nudge (#112); the order's files close (#334)
        activity: ls, // the status endpoint's lastLine/runningAgents/activitySeq (issue #60)
      });
    },
    onError: (err) => {
      const reason = err instanceof Error ? err.message : String(err);
      send({ type: "status", text: `session error: ${reason}` });
    },
    onEnd: () => {
      // Every exit path lands here — normal end, SDK error, or early iterator end. The
      // client clears `busy`/the running strip only on a `result`; an abnormal end emits
      // none, so settle dead background workers and signal idle to unstick the UI.
      settleAllBackground({ bgBoard, runningByTask, send });
      send({ type: "idle" });
      // The stream is over for good (it only ends via abort/inbox-close at teardown, or an SDK
      // error). Tear down — drops it from the registry so a reconnect disk-resumes, not re-attaches
      // to a dead session. Idempotent: a disconnect-driven teardown already ran the grace timer.
      teardown(ls);
      restoreOtherAtEnd(ls.id);
    },
  });
}

/** Wire a socket's message + close handlers to a live session. The lifecycle helpers
 * (onSocketDetach / evaluateGrace / teardown / buffer flush) live in connection.js — bindSocket and
 * reattach stay here because they wire handleClientMessage (session-client-messages.js) with this
 * session's captured deps. @param {import("ws").WebSocket} ws @param {LiveSession} ls */
function bindSocket(ws, ls) {
  ws.on("message", (raw) => {
    if (ls.done) return; // an ended session takes no message, whatever its type (#156)
    handleClientMessage(raw, {
      log: ls.log,
      send: ls.send,
      inbox: ls.inbox,
      holder: ls,
      session: ls.session,
      key: ls.key,
    });
  });
  ws.on("close", () => {
    onSocketDetach(ws, ls);
  });
}

/** Re-bind a browser (an in-page reconnect, a reload, a second tab) to its still-running session:
 * close any other open socket, swap in the new one, cancel the grace timer, then send the session
 * id, the chat timeline (`history`: its entries, which the page merges by counter, #176), the
 * detached buffer (flushBuffer: an entry it carries again replaces the same counter, never doubles),
 * the snapshots (resync) and the open approval cards. No second query is started.
 * @param {LiveSession} ls @param {import("ws").WebSocket} ws */
function reattach(ls, ws) {
  const old = ls.conn.socket;
  if (old && old !== ws && old.readyState === old.OPEN) {
    closeForGood(old, "replaced", 4000, "session re-attached"); // the old page stops reconnecting
  }
  ls.conn.socket = ws;
  bindSocket(ws, ls);
  evaluateGrace(ls); // attached now → cancels any pending teardown
  ls.send(helloMessage()); // first, before the session id, the buffer, resync and the replay (#132)
  ls.send({ type: "session", id: ls.id, key: ls.key }); // (re)assert the client's reconnect keys
  ls.send({ type: "history", entries: ls.chat.entries() });
  flushBuffer(ls);
  ls.resync();
  replayPending(ls);
  console.log(`[${ls.id ?? "pre-id"}] reattach — re-bound to live session`);
}

/** A session key as randomUUID makes it (lowercase v4). */
const KEY_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** The key of a new session: the page's `?session` key when it is a valid key (a cold resume keeps
 * it, so the page's address and tab name stay right, #192), else a new random one. The caller has
 * checked that no live session has it. @param {string | null} key @returns {string} */
const keptKey = (key) => (key && KEY_SHAPE.test(key) ? key : randomUUID());

/** The page id (`?tab`) of the tab that holds each live session (#192); null when an older page
 * that sends no `tab` holds it. @type {WeakMap<LiveSession, string | null>} */
const ownerTabs = new WeakMap();

/** The hash of the key a session had before the restart, for each session continue resumed (#312).
 * @type {WeakMap<LiveSession, string>} */
const formerKeyHashes = new WeakMap();

/** True when this connect must be refused with "replaced": it names a tab, asks no takeover, and
 * another tab holds the session (a background reconnect of a tab the session has left), or no tab
 * holds it and the connect does not carry the key the session had before the restart (#312: the
 * tab that stayed open gets back the session continue resumed; with no saved hash none does).
 * A connect without `tab` (an older page) takes over as before.
 * @param {LiveSession} ls @param {string | null} tab @param {boolean} takeover
 * @param {string | null} key */
function refusedReconnect(ls, tab, takeover, key) {
  if (tab === null || takeover) return false;
  if (!ownerTabs.has(ls)) return !keyMatches(formerKeyHashes.get(ls), key);
  return ownerTabs.get(ls) !== tab;
}

/** Wire up one browser connection. If it presents a `?session=<key>` (#156) or a `?resume=<id>` of a
 * session still LIVE in the registry (brief disconnect / laptop wake / refresh within the grace
 * window), re-attach to it — the sub-agents never died; the key wins over the id. A key that is not
 * live with no `resume` gets `session_closed` "gone" and no session. Otherwise build a fresh session
 * (disk-resume when `?resume` is set but the session is gone: grace expired or server restarted;
 * the disk-resume keeps a valid `?session` key, keptKey).
 * `?tab=<page id>` names the connecting tab (#192): a re-attach from a tab that does not hold the
 * session and sends no `takeover=1` gets `session_closed` "replaced" and the holder keeps it.
 * Either way the first message is `hello`.
 * `run` starts the session (runSession); a test passes a double so no SDK query starts.
 * @param {import("ws").WebSocket} ws @param {import("node:http").IncomingMessage} req
 * @param {typeof runSession} [run] */
export function handleConnection(ws, req, run = runSession) {
  const params = new URL(req.url ?? "/", "http://localhost").searchParams;
  const resumeId = params.get("resume");
  const key = params.get("session");
  const tab = params.get("tab");

  const existing = findByKey(key) ?? getLive(resumeId);
  if (existing) {
    if (refusedReconnect(existing, tab, params.get("takeover") === "1", key)) {
      console.log(`[${existing.id ?? "pre-id"}] reconnect refused — tab ${tab} does not hold it`);
      closeForGood(ws, "replaced", 4000, "session held by another tab");
      return;
    }
    ownerTabs.set(existing, tab);
    reattach(existing, ws);
    return;
  }
  if (key && !resumeId) {
    closeForGood(ws, "gone");
    return;
  }
  startSession({ resumeId, key, ws, tab }, run);
}

// An answer to a closed chat's card starts that chat again in the background (#327).
setReopenChat((id) => (chatKnown(id) ? startSession({ resumeId: id }) : undefined), chatKnown);

/** Build and run one session (#168): the one place a session is built. With a socket (a browser
 * connect) the page gets `hello` and its key, the socket is bound and its tab holds the session.
 * With none (continue after a restart resumes a listed session) it starts detached: `send` buffers,
 * no tab holds it (a fresh page connects with takeover, or the tab that sends the key whose hash is
 * `keyHash`, #312), and the idle grace is armed now, so one that never gets work ends like any
 * detached idle session.
 * @param {{ resumeId?: string | null, key?: string | null, ws?: import("ws").WebSocket | null, tab?: string | null, keyHash?: string }} opts
 * @param {typeof runSession} [run] @returns {LiveSession} */
export function startSession(
  { resumeId = null, key = null, ws = null, tab = null, keyHash },
  run = runSession,
) {
  /** @type {Conn} */
  const conn = { socket: ws, buffer: [] };
  /** @type {{ ls?: LiveSession }} */
  const self = {}; // the save below runs on a later message, once the live session exists
  const { log, send, end, timeline } = createLogger(conn, {
    saved: resumeId ? readChat(resumeId) : null, // a resume starts from its saved chat (#176)
    onEntries: () => {
      if (self.ls) scheduleChatSave(self.ls); // coalesced; flushed on the id and at teardown
    },
  });
  const inbox = countPushes(createInbox()); // the push count lets a turn-end nudge yield to input
  /** @type {Pending} */
  const pending = new Map();
  /** @type {SessionState} */
  const session = { policy: DEFAULT_POLICY };
  /** @type {Set<string>} */
  const sessionAllowed = new Set(); // tools approved with "Always" this session
  const abort = new AbortController(); // tears the CLI down at teardown (NOT on a mere disconnect)
  /** @type {Map<string, string>} */
  const agentByTool = new Map(); // tool_use id -> agent label (main | subagent_type)
  const callers = makeCallerQueue(); // agent label per allowed form/design call, per tool
  /** @type {LiveSession} */
  const ls = {
    key: keptKey(key),
    id: resumeId,
    conn,
    inbox,
    pending,
    abort,
    session,
    busy: { value: false },
    send,
    log,
    endLog: end,
    graceTimer: null,
    announced: false,
    done: false,
    resync: () => {}, // replaced by runSession once its authoritative snapshots exist
    lastLine: "",
    activity: "", // stream.js activityLine: the tool in use or the last text line (status `activity`)
    runningAgents: 0,
    activitySeq: 0,
    chat: timeline, // the chat timeline deliver stamps (#176); runSession seeds it on a disk resume
    textWait: { sent: false, line: "" }, // a wait written only in chat (turn-end.text-wait.js, #153)
    ownerRules: readOwnerRules(resumeId), // a resumed session's saved switches; a new one: both off (#222)
    ownerRequests: readOwnerRequests(resumeId), // a resumed chat keeps the owner's bug requests (#319)
    ownerAsks: readOwnerAsks(resumeId), // and his texts that ask to open an issue (#331)
    ownerTyped: readOwnerTyped(resumeId), // and his last typed messages (#334)
  };
  self.ls = ls;
  if (ws) ownerTabs.set(ls, tab);
  if (keyHash) formerKeyHashes.set(ls, keyHash);
  // A resume is found by its id at once (#168, #312): a second connect with the same `?resume`
  // before the SDK names it joins this session instead of starting a second copy. onSessionId
  // re-registers the same id, or drops it for a new one.
  if (resumeId) registerLive(resumeId, ls);
  trackSession(ls); // the status endpoint sees it from start (before the SDK id exists) to teardown
  const waitFor = makeWaitFor(send, ls, timeline.lastCardId(BOOT));
  const canUseTool = makeCanUseTool({
    session,
    sessionAllowed,
    waitFor,
    log,
    agentByTool,
    callers,
    chatId: () => ls.id, // the chat's SDK id: the files the owner's order opened (#334)
  });

  if (ws) {
    send(helloMessage()); // first, before resync and any session output (#132)
    send({ type: "session", id: resumeId, key: ls.key }); // the page's reconnect key, before an SDK id
    bindSocket(ws, ls);
  } else {
    evaluateGrace(ls); // detached from birth (#168): the idle grace starts now
  }
  run({
    resumeId,
    inbox,
    send,
    canUseTool,
    abort,
    waitFor,
    agentByTool,
    callers,
    session,
    ls,
  });
  return ls;
}
