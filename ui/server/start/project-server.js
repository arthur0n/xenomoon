// The project server: bridges a browser (WebSocket) to a Claude Code session (Agent SDK).
// Started through its entry path: node ui/server/core/index.js /path/to/your/project
// Requires Claude Code installed and authenticated on this machine — the SDK
// drives the same local Claude Code the terminal uses.
import http from "node:http";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { WebSocketServer } from "ws";
import { parseJSON } from "../../lib/json.js";
import path from "node:path";
import {
  PORT,
  PROJECT_DIR,
  PROJECT_FOUND,
  CONFIG_FILE,
  DOMAIN,
  DOMAIN_PLUGIN_DIR,
  ENGINE_LABEL,
  FRAMEWORK_DIR,
  TRANSCRIPT_DIR,
} from "../core/config.js";
import { tryEnsureIgnores, ensureLogDir } from "../core/project-side.js";
import { applyProjectGithubIdentity } from "../core/gh-token.js";
import { AGENT_REGISTRY } from "../agents/registry.js";
import { listAgentsWithHealth, startHealthSweeps } from "../agents/agents-health.js";
import { handleAgentApi } from "../agents/agents-http.js";
import { sweepKimiWorktrees } from "../integrations/kimi/kimi-worktree.js";
import { maybeStartHermesGateway } from "../integrations/hermes/hermes-gateway.js";
import { wireBrokerSweep } from "../integrations/codex/broker-sweep.wire.js";
import { registerShutdownStep, runShutdown } from "../core/shutdown.js";
import { makeRestartExit } from "../core/restart-exit.js";
import { respawn, respawnPlan } from "../core/restart-respawn.js";
import { projectState } from "../core/http/project-state.js";
import { recentSessions } from "../features/transcripts/transcripts.js";
import {
  claudeNamer,
  makeSessionNames,
  makeSessionNamesPost,
  startIdleNaming,
} from "../features/transcripts/session-names.js";
import { projectSessionNamesFile } from "../../lib/project-paths.js";
import { writeTranscript } from "../features/transcripts/transcript-write.js";
import { chatKnown } from "../core/chat-known.js";
import { readTasks, readTasksChecked, reapHandoffs } from "../features/tasks/tasks-store.js";
import { dropChat, forgetUnknownSessions } from "../features/tasks/tasks-store.chats.js";
import { restoreOtherAtStart } from "../core/restore-other.js";
import { readBuildOutside } from "../../lib/project-settings.js";
import { startCompactHint } from "../core/compact-hint.js";
import { makeRequestHandler } from "../core/http/request-handler.js";
import { makeAppPage } from "../core/http/app-page.js";
import { ensureAppBuilt } from "../core/app-build.js";
import { makeAppBuildState } from "../core/app-build-state.js";
import { currentStatus, runningNow } from "../core/http/status.js";
import { makeStatusStream } from "../core/http/status-stream.js";
import { attachSessionUpgrade } from "../core/http/upgrade.js";
import { liveSessions, nextActivity, onStatusChange } from "../core/registry.js";
import { saveAllChats } from "../core/chat-store.js";
import { releaseHeldRetries } from "../core/stream.js";
import { makeContinuePost, makePausePost, readPause } from "../features/tasks/pause.js";
import { makeWeeklyCardPost, resumeWeeklyCards } from "../features/tasks/weekly-card.run.js";
import { broadcastBoard, stopSessionByKey } from "../core/connection.js";
import { reclaimPortIfBusy } from "../core/http/port.js";
import { handleConnection, startSession } from "../core/session.js";
import { prepareGame } from "../cli/materialize.js";
import { addProjectCommand } from "../cli/project-entry.js";
import { computeUsage } from "../core/http/usage.js";
import { makeOrchestratorModelRoutes } from "../core/http/orchestrator-model.js";
import {
  getWorkspaceSkills,
  BUILTIN_SKILLS,
  SKILL_CONTEXTS,
  getSkillOverrides,
  saveSkillOverrides,
  saveSkillSetup,
  applySkillSetup,
  hasSkillSetup,
} from "../features/skills/skills.js";
import { listAgentSkills, applyAssignment } from "../features/skills/agent-skills.js";
import { readSkills } from "../features/skills/skill-registry.js";
import { readPromotions } from "../features/promotions/promotions-store.js";
import { settleLessonsAtStart } from "../features/promotions/promote-lesson.settle.js";
import { installFeatures } from "./install-features.js";
import { useOutsideCheck } from "../features/tasks/tasks-store.outside.js";
import { landOutside } from "../features/tasks/tasks-store.outside-land.js";
import { makeLandingCheck } from "../features/tasks/outside-landing.js";
import { startOutsideLanding } from "../features/tasks/outside-landing.start.js";
import { postAllRecordComments } from "../features/tasks/record-comments.js";

// Core reaches the features only through its port (#154): hand them over before anything runs.
installFeatures();
// A move into Proof asked through the tasks tool reads the same landing evidence as the sweep (#191).
useOutsideCheck(makeLandingCheck({ projectDir: PROJECT_DIR }));

/** Read a request body and write it as a transcript; respond with the path or an error.
 * @param {import("node:http").IncomingMessage} req @param {import("node:http").ServerResponse} res */
function handleTranscriptPost(req, res) {
  /** @type {Buffer[]} */
  const chunks = [];
  req.on("data", (/** @type {Buffer} */ c) => {
    chunks.push(c);
  });
  req.on("end", () => {
    /** @type {{ path: string } | { error: string }} */
    let result;
    try {
      const body = /** @type {{ name?: string, text?: string }} */ (
        parseJSON(Buffer.concat(chunks).toString("utf8"))
      );
      result = writeTranscript(body.name ?? "", body.text ?? "");
    } catch {
      result = { error: "bad request" };
    }
    res.writeHead("error" in result ? 400 : 200, { "content-type": "application/json" });
    res.end(JSON.stringify(result));
  });
}

/** Persist the settings the ⚙ panel submitted into .xenomoon.json — one optional block per
 * registered external agent (hermes, codex, kimi — see AGENT_REGISTRY) — then respond with the
 * secret-free public views so the panel re-renders from truth. Only what the panel sent is
 * written. Takes effect immediately — each getXConfig re-reads the file per call, so no server
 * restart is needed.

 * @param {import("node:http").IncomingMessage} req @param {import("node:http").ServerResponse} res */
function handleSettingsPost(req, res) {
  /** @type {Buffer[]} */
  const chunks = [];
  req.on("data", (/** @type {Buffer} */ c) => {
    chunks.push(c);
  });
  req.on("end", () => {
    /** @type {Record<string, object> | { error: string }} */
    let result;
    try {
      const body = /** @type {Record<string, object | undefined>} */ (
        parseJSON(Buffer.concat(chunks).toString("utf8"))
      );

      const errors = [];
      for (const agent of AGENT_REGISTRY) {
        const patch = body[agent.id];
        if (!patch) continue;
        const saved = agent.saveConfig(patch);
        if ("error" in saved) errors.push(saved.error);
      }
      result = errors.length
        ? { error: errors.join("; ") }
        : {
            ...Object.fromEntries(AGENT_REGISTRY.map((a) => [a.id, a.publicConfig()])),
          };
    } catch {
      result = { error: "bad request" };
    }
    res.writeHead("error" in result ? 400 : 200, { "content-type": "application/json" });
    res.end(JSON.stringify(result));
  });
}

// The project's GitHub identity before anything calls gh (and before the session env is built):
// a project that names a github user runs as that user, or the server does not start.
try {
  const identity = applyProjectGithubIdentity({ projectDir: PROJECT_DIR, env: process.env });
  if (identity) console.log(`github: gh calls act as ${identity.user}`);
} catch (e) {
  console.error(`\nCould not start the UI server: ${/** @type {Error} */ (e).message}`);
  process.exit(1);
}

ensureLogDir(PROJECT_DIR);

// Materialize the framework's per-project files (only domains that opt in — gitignored):
// tools copied, library symlinked. The plugin is the single source; the project stays pure.
if (PROJECT_FOUND) {
  const ign = tryEnsureIgnores(PROJECT_DIR, DOMAIN.materializeIntoProject);
  if (!ign.ok)
    console.warn(`gitignore: could not update (${ign.reason}); add ${ign.rules.join(" ")}`);
  const { tools, lib } = prepareGame(PROJECT_DIR);
  if (tools.copied) console.log(`tools: refreshed ${tools.copied} file(s) in ${PROJECT_DIR}/tools`);
  if (lib.linked && lib.reason === "created") console.log(`library: linked → plugin/library`);
  const skillSetup = applySkillSetup();
  if (skillSetup.applied)
    console.log("skills: applied skill-setup overrides from .xenomoon/skill-setup.json");
  // A promoted lesson now in the domain pack leaves the project (#147); logs, never stops the start.
  settleLessonsAtStart({
    projectDir: PROJECT_DIR,
    packLibraryDir: path.join(DOMAIN_PLUGIN_DIR, "library"),
    readRows: readPromotions,
  });
}

/** Save the wizard result to .xenomoon/skill-setup.json (applied to settings on next startup).
 * @param {import("node:http").IncomingMessage} req @param {import("node:http").ServerResponse} res */
function handleSkillSetupPost(req, res) {
  /** @type {Buffer[]} */
  const chunks = [];
  req.on("data", (/** @type {Buffer} */ c) => {
    chunks.push(c);
  });
  req.on("end", () => {
    /** @type {{ ok: true } | { error: string }} */
    let result;
    try {
      const body = /** @type {{ context?: string, overrides?: Record<string, string> }} */ (
        parseJSON(Buffer.concat(chunks).toString("utf8"))
      );
      result = saveSkillSetup(body.context ?? "", body.overrides ?? {});
    } catch {
      result = { error: "bad request" };
    }
    res.writeHead("error" in result ? 400 : 200, { "content-type": "application/json" });
    res.end(JSON.stringify(result));
  });
}

/** Save skillOverrides sent by the settings panel into the project's .claude/settings.json.
 * @param {import("node:http").IncomingMessage} req @param {import("node:http").ServerResponse} res */
function handleSkillsPost(req, res) {
  /** @type {Buffer[]} */
  const chunks = [];
  req.on("data", (/** @type {Buffer} */ c) => {
    chunks.push(c);
  });
  req.on("end", () => {
    /** @type {{ ok: true } | { error: string }} */
    let result;
    try {
      const body = /** @type {{ overrides?: Record<string, string> }} */ (
        parseJSON(Buffer.concat(chunks).toString("utf8"))
      );
      result = saveSkillOverrides(body.overrides ?? {});
    } catch {
      result = { error: "bad request" };
    }
    res.writeHead("error" in result ? 400 : 200, { "content-type": "application/json" });
    res.end(JSON.stringify(result));
  });
}

/** Apply a batch of agent-skill assignment changes from the recalibration panel — each edits the
 * framework registry (skill tag + agent frontmatter), applied on the next session.
 * @param {import("node:http").IncomingMessage} req @param {import("node:http").ServerResponse} res */
function handleAgentSkillsPost(req, res) {
  /** @type {Buffer[]} */
  const chunks = [];
  req.on("data", (/** @type {Buffer} */ c) => {
    chunks.push(c);
  });
  req.on("end", () => {
    /** @type {{ ok: true } | { error: string }} */
    let result;
    try {
      const body = /** @type {{ changes?: { agent: string, skill: string, on: boolean }[] }} */ (
        parseJSON(Buffer.concat(chunks).toString("utf8"))
      );
      /** @type {string[]} */
      const errors = [];
      for (const ch of body.changes ?? []) {
        const r = applyAssignment(ch.agent, ch.skill, ch.on);
        if ("error" in r) errors.push(`${ch.agent} / ${ch.skill}: ${r.error}`);
      }
      result = errors.length ? { error: errors.join("; ") } : { ok: true };
    } catch {
      result = { error: "bad request" };
    }
    res.writeHead("error" in result ? 400 : 200, { "content-type": "application/json" });
    res.end(JSON.stringify(result));
  });
}

/** Skill-config lists for the settings panel + wizard. Each skill name appears ONCE, in the right
 * bucket: FRAMEWORK skills (plugin/skills/*, e.g. caveman) are always-on and dropped from the
 * toggleable lists entirely; WORKSPACE (~/.claude/commands) is discovered live; BUILTINS are the
 * known Claude Code list minus anything already covered by framework or workspace — so a skill that
 * exists in several places (caveman: framework + workspace + the built-in list) no longer triple-lists. */
function skillsConfig() {
  const framework = new Set(readSkills().keys());
  const workspace = getWorkspaceSkills().filter((s) => !framework.has(s.name));
  const wsNames = new Set(workspace.map((s) => s.name));
  const builtins = BUILTIN_SKILLS.filter((n) => !framework.has(n) && !wsNames.has(n));
  return {
    workspace,
    builtins,
    overrides: getSkillOverrides(),
    setupDone: hasSkillSetup(),
    contexts: SKILL_CONTEXTS,
  };
}

// The Settings window's Orchestrator section (#210): the model used from the next start.
const orchestratorModel = makeOrchestratorModelRoutes({ projectDir: PROJECT_DIR });

// The recent sessions' names (#313): each attempt's end is announced to every open page; nothing is
// named while the project is paused.
const sessionNames = makeSessionNames({
  file: projectSessionNamesFile(PROJECT_DIR),
  dir: TRANSCRIPT_DIR,
  name: claudeNamer(PROJECT_DIR),
  broadcast: broadcastBoard,
  paused: () => !!readPause(PROJECT_DIR),
});

// A weekly card left in progress by a stop of this server waits again for the button (#326).
resumeWeeklyCards();

/** Simple GET endpoints: url → data producer. Keeps the main handler under the
 * complexity cap by replacing N if-branches with a single lookup.
 * @type {Record<string, () => unknown>} */
const GET_ROUTES = {
  "/api/orchestrator-model": orchestratorModel.get,
  "/api/state": projectState,
  "/api/sessions": () => recentSessions(TRANSCRIPT_DIR, sessionNames.view),
  "/api/tasks": readTasks,
  "/api/usage": computeUsage,
  "/api/skills": skillsConfig,
  "/api/agent-skills": listAgentSkills,
  "/api/agents": listAgentsWithHealth,
};

/** This server run's id (#312): go idle writes it into pause.json, and continue starts the listed
 * sessions only when the pause came from another run (the server restarted under it). */
const SERVER_RUN = randomUUID();

/** POST endpoints: url → handler. Keeps the request dispatcher under the complexity
 * cap by replacing N if-branches with a single lookup (mirrors GET_ROUTES).
 * @type {Record<string, (req: import("node:http").IncomingMessage, res: import("node:http").ServerResponse) => void>} */
const POST_ROUTES = {
  "/api/restart": handleRestartPost,
  "/api/transcript": handleTranscriptPost,
  "/api/session-names": makeSessionNamesPost(sessionNames),
  "/api/settings": handleSettingsPost,
  "/api/skills": handleSkillsPost,
  "/api/setup/skills": handleSkillSetupPost,
  "/api/agent-skills": handleAgentSkillsPost,
  "/api/orchestrator-model": orchestratorModel.post,
  // The hub's go idle (#168): the owner's pause, for this project only (409 for another).
  "/api/pause": makePausePost({
    projectDir: PROJECT_DIR,
    running: runningNow,
    changed: nextActivity,
    sessions: liveSessions, // their SDK ids go into pause.json, for a continue after a restart
    run: SERVER_RUN,
  }),
  // The hub's continue (#168): ends the pause, releases held retries, a continue turn per session;
  // after a restart, each session the pause listed that is not live starts again with no browser.
  "/api/continue": makeContinuePost({
    projectDir: PROJECT_DIR,
    running: runningNow,
    changed: nextActivity,
    sessions: liveSessions,
    release: releaseHeldRetries,
    resume: (id, keyHash) => startSession({ resumeId: id, keyHash }), // the tab with the old key gets it back
    run: SERVER_RUN,
  }),
  // The hub's weekly card (#326): put on this project's board once (409 for another project).
  "/api/weekly-card": makeWeeklyCardPost({ projectDir: PROJECT_DIR, broadcast: broadcastBoard }),
  // Legacy per-agent aliases — kept one release so old callers keep working; the
  // portal speaks only the generic /api/agents/:id/* form (see agents-http.js).
  "/api/hermes/check": (req, res) => {
    handleAgentApi(req, res, "/api/agents/hermes/check");
  },
  "/api/codex/check": (req, res) => {
    handleAgentApi(req, res, "/api/agents/codex/check");
  },
  "/api/codex/setup": (req, res) => {
    handleAgentApi(req, res, "/api/agents/codex/setup");
  },
  "/api/hermes/setup": (req, res) => {
    handleAgentApi(req, res, "/api/agents/hermes/setup");
  },
};

/** Self-restart ("apply & restart" in the UI — the ONE remaining restart is a domain/project
 * switch; config-block edits are already per-session). Supervisor-aware: under `npm run start-project`
 * (XENOMOON_SUPERVISED=1) exit with code 87 and start-profile respawns us; under a bare
 * `npm start` spawn a detached copy of the same argv once the port is released, then exit.
 * No origin check here: the dispatcher refuses a foreign Host or Origin before this handler runs
 * (`requestRefusal`, ui/server/core/http/request-handler.js).
 * @param {import("node:http").IncomingMessage} _req @param {import("node:http").ServerResponse} res */
function handleRestartPost(_req, res) {
  res.writeHead(200, { "content-type": "application/json" });
  res.end(
    JSON.stringify({ ok: true, mode: process.env.XENOMOON_SUPERVISED ? "supervised" : "respawn" }),
  );
  // One idempotent exit path shared by close() and the watchdog below — BOTH must
  // respawn under bare `npm start`, or a slow close leaves the server dead with no heir.
  // It runs the shutdown steps (Hermes, the Codex broker sweep) before it exits.
  const exitAfterShutdown = makeRestartExit({
    runShutdown,
    supervised: Boolean(process.env.XENOMOON_SUPERVISED),
    respawn: () => {
      // The port as the shell spells it: PORT="${PORT:-...}" (an empty PORT counts as unset).
      const envPort = process.env.PORT ?? "";
      const portText = envPort === "" ? String(PORT) : envPort;
      const input = { argv: process.argv, cwd: process.cwd(), frameworkDir: FRAMEWORK_DIR };
      respawn(respawnPlan({ ...input, portText, exists: existsSync }));
    },
    exit: (code) => {
      process.exit(code);
    },
  });
  const go = () => {
    void exitAfterShutdown();
  };
  // Give the response a beat to flush, then close and go.
  setTimeout(() => {
    // Upgraded WS sockets keep close() pending forever — drop them first so it can finish.
    for (const c of wss.clients) c.terminate();
    wss.close();
    // An open status stream is a long-lived response: end it too, or close() waits on it.
    statusStream.closeAll();
    server.closeAllConnections?.();
    server.close(go);
    // Backstop in case close() still stalls — same exit path, so the respawn still happens.
    setTimeout(go, 2000).unref();
  }, 150);
}

// The React page builds in the background once listening; / shows its state meanwhile.
const appBuild = makeAppBuildState({ ensureBuilt: () => ensureAppBuilt() });

const statusStream = makeStatusStream({ payload: currentStatus, subscribe: onStatusChange });

// The compact hint (#243): one hub-wide listener on the same status change.
startCompactHint({
  subscribe: onStatusChange,
  sessions: liveSessions,
  running: runningNow,
  readBoard: readTasksChecked,
  buildOutside: () => readBuildOutside(PROJECT_DIR),
});

// The sessions are named again 5 min after the project's work stopped (#313).
startIdleNaming({ subscribe: onStatusChange, running: runningNow, start: sessionNames.start });

/** Delete a closed chat (#313): its transcript and saved name, then its unfinished tasks and goal;
 * never an issue or its card (#327, tasks-store.reach.js dropChatTasks).
 * @param {string} id @returns {boolean} */
function deleteChat(id) {
  const ok = sessionNames.deleteSession(id);
  const board = ok ? dropChat(id) : null;
  if (board) broadcastBoard({ type: "tasks", tasks: board });
  return ok;
}

const server = http.createServer(
  makeRequestHandler({
    getRoutes: GET_ROUTES,
    postRoutes: POST_ROUTES,
    deleteSession: deleteChat, // the transcript and its saved name (#313), its tasks (#327)
    stopSession: stopSessionByKey,
    handleAgentApi,
    appPage: makeAppPage({ state: appBuild.state }),
    status: {
      path: "/api/status",
      payload: currentStatus,
      streamPath: "/api/status/stream",
      stream: statusStream.handle,
    },
  }),
);

// noServer: the upgrade door below takes the session socket on `/` only and refuses every
// other path, instead of ws accepting an upgrade on any path.
const wss = new WebSocketServer({ noServer: true });
attachSessionUpgrade(server, wss);
wss.on("connection", (ws, req) => {
  handleConnection(ws, req);
});

// WebSocket heartbeat. An idle socket — a backgrounded Chrome tab, a phone on mobile/NAT —
// gets its TCP mapping reaped after ~30-60s of silence; the resulting `close` would detach
// (and eventually tear down) the session. A periodic protocol-level ping keeps the mapping
// warm (the browser auto-answers pings even while the tab is backgrounded, no JS involved),
// and a missed pong identifies a genuinely-dead socket so we stop pinging it. `terminate()`
// fires `close` → onSocketDetach, which starts the grace window rather than killing the
// session, so reaping a dead socket never loses live work.
const WS_PING_MS = 25_000;
const heartbeat = setInterval(() => {
  for (const ws of wss.clients) {
    const sock = /** @type {import("ws").WebSocket & { isAlive?: boolean }} */ (ws);
    if (sock.isAlive === false) {
      sock.terminate();
      continue;
    }
    sock.isAlive = false;
    sock.ping();
  }
}, WS_PING_MS);
wss.on("connection", (ws) => {
  const sock = /** @type {import("ws").WebSocket & { isAlive?: boolean }} */ (ws);
  sock.isAlive = true;
  sock.on("pong", () => {
    sock.isAlive = true;
  });
});
wss.on("close", () => {
  clearInterval(heartbeat);
});

/** What runs once the server is actually listening. */
function onListening() {
  console.log(`UI on http://localhost:${PORT} — project: ${PROJECT_DIR}`);
  // Not awaited and never rejects: a slow or failed build leaves / working.
  void appBuild.start();
  // Boot-time cleanup: clear last session's transient builder handoff files (all consumed
  // by now). Deterministic, stateless — see reapHandoffs / the Handoffs orchestrator rule.
  reapHandoffs();
  // #288: no session lives across a restart, so every wait answered by Other with no card gets it back.
  restoreOtherAtStart();
  // #327: a task or goal of a chat that is not on disk loses that mark, so every session sees it.
  forgetUnknownSessions((id) => chatKnown(id));
  // Prune git records of crashed Kimi worktrees (surviving dirs are kept — they may hold
  // an unreviewed diff); report how many are still parked for review.
  const kimiLeft = sweepKimiWorktrees();
  if (kimiLeft) console.log(`kimi: ${kimiLeft} worktree(s) awaiting review in .xenomoon-run/kimi/`);
  // Bring up the Hermes gateway too when Hermes is on (opt-in, skipped if already up).
  // Non-blocking and non-fatal: the UI is fully usable whether or not this succeeds.
  void maybeStartHermesGateway();
  // Stop the Codex brokers this folder left behind when no live Claude process works here;
  // the same sweep runs again as a shutdown step. Non-blocking; it logs and never throws.
  void wireBrokerSweep(PROJECT_DIR);
  // Background health sweeps for enabled paid agents — feeds the rail strip's live ⚠
  // (e.g. Hermes up but web search backend missing) without the user clicking Test.
  startHealthSweeps();
  // A chat save still waiting on its timer is written before a SIGINT/SIGTERM exit (#176).
  registerShutdownStep("chat-saves", () => {
    saveAllChats(liveSessions());
  });
  // Work built outside the hub (#191): landed issues move to Proof, due Proofs get their turn.
  if (PROJECT_FOUND) {
    const landing = startOutsideLanding({
      projectDir: PROJECT_DIR,
      readTasks,
      landOutside,
      broadcast: broadcastBoard,
      sessions: liveSessions,
      startSession: () => startSession({}),
      paused: () => !!readPause(PROJECT_DIR),
      postRecords: () => postAllRecordComments(), // the record comments of every open flow (#294)
    });
    registerShutdownStep("outside-landing", landing.stop);
  }
  if (!PROJECT_FOUND) {
    console.warn(
      [
        "",
        `⚠  No ${ENGINE_LABEL} project at: ${PROJECT_DIR}`,
        "   The UI will open but show no sessions or files until it points at one.",
        "   Point it at your project (the framework only reads it — it stays in place):",
        `     • add it:    ${addProjectCommand("/path/to/your/project")}   (in this install)`,
        "                  then start it from the hub (npm run hub)",
        `   Target order: the path argument, GAME_DIR, an old root projectDir in ${CONFIG_FILE}, then ../project.`,
        "",
      ].join("\n"),
    );
  }
}

/** Clean one-line report for a startup-time error (instead of an unhandled-error stack dump), then
 * exit. Only wired during listen — e.g. the port was taken in the race after the preflight check.
 * @param {Error & { code?: string }} err */
function onStartError(err) {
  console.error(
    err.code === "EADDRINUSE"
      ? `\n⚠  Port ${PORT} is in use — could not start. Stop the server that holds the port, then start this project from the hub (\`npm run hub\`).`
      : `\nCould not start the UI server: ${err.message}`,
  );
  process.exit(1);
}

// Preflight: if our port is already held (usually a stray `npm start`), name it and — interactively
// — ask before stopping it, rather than dying on EADDRINUSE. The once-handlers are a backstop for
// the slim race between the check and listen; removed the moment we're listening.
await reclaimPortIfBusy(PORT);
// A noServer wss never re-emits the http server's errors, so the server's handler is the backstop.
server.once("error", onStartError);
// This machine only: the UI and the hub reach it on loopback; nothing else on the network may.
server.listen(PORT, "127.0.0.1", () => {
  server.removeListener("error", onStartError);
  onListening();
});
