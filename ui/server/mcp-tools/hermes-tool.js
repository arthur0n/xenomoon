// Hermes tool: the ONE bridge from the Xenomoon Hive to an external Hermes Agent
// (https://hermes-agent.nousresearch.com/) running as a subordinate researcher coworker. Only the
// Hive (orchestrator main loop) calls it — no sub-agent frontmatter grants it, and it has no
// auto-allow branch in canUseTool, so every dispatch passes the per-call permission gate.
//
// FIRE-AND-FORGET UX, but delivery is READ, not pushed. Hermes' runs API has NO callback/webhook:
// POST /v1/runs returns a run_id at once and the agent loops server-side. We never block the Hive
// turn — we spawn a background WATCHER that reads the run to completion:
//   • GET /v1/runs/{id}/events (SSE) — best-effort live progress → activity feed (cosmetic).
//   • GET /v1/runs/{id}           — authoritative state; the final findings ARE the run's `output`.
// When the run finishes we park the findings in an UNVERIFIED research file and push a turn that
// points at it into the session inbox (exactly like a user message), so the Hive resumes without
// anything having been held open. A run that stalls on an approval gate, or runs past the
// wall-clock cap, is stopped (POST /v1/runs/{id}/stop) and reported as done — never left hanging.
//
// Hermes "runs" API (docs/user-guide/features/api-server):
//   POST /v1/runs {input, instructions?} -> {run_id, status:"started"}    (returns at once)
//   GET  /v1/runs/{id}                   -> {status, output, usage, ...}   (status: completed|failed|cancelled)
//   GET  /v1/runs/{id}/events            -> SSE: tool-call/progress/lifecycle events
//   POST /v1/runs/{id}/stop              -> stop a run
//   Auth: Authorization: Bearer <API_SERVER_KEY>
// The request `model` is server-side/cosmetic on a single-profile Hermes, so we don't send it.
//
// Graceful absence: if Hermes is off/unconfigured the handler returns a plain advisory string
// (never throws), so the framework runs exactly as today and the Hive dispatches a researcher itself.
import { tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { parseJSON } from "../../lib/json.js";
import { getHermesConfig } from "../core/config.js";
import { trackExternalRun } from "../core/external-runs.js";
import { applyOp } from "../features/tasks/tasks-store.js";
import { getPersona, PERSONA_IDS } from "../../lib/hermes-personas.js";
import {
  detectWebBackend,
  NO_WEB_BACKEND_DISPATCH_MSG,
} from "../integrations/hermes/hermes-check.js";
import {
  classifyRun,
  deliverAnswer,
  failedRunGuidance,
  fallbackTurn,
  isInfraFault,
  LOGIN_GONE,
  lostLoginCommand,
  lostLoginGuidance,
  queueHermesFailure,
  SAVE_FAILED,
} from "./hermes-delivery.js";

/** @typedef {(obj: import("../../lib/types.js").OutMsg) => void} Send */
/** @typedef {import("@anthropic-ai/claude-agent-sdk").SDKUserMessage} SDKUserMessage */
/** @typedef {(msg: SDKUserMessage) => void} Push */
/** @typedef {import("../../lib/hermes-personas.js").HermesPersona} HermesPersona */
/** @typedef {import("./hermes-delivery.js").LoginProbe} LoginProbe */
/** @typedef {{ profile: string, probe?: LoginProbe }} LoginCheck how a failure is checked for a lost login */

/** The full text of a caught error: its message plus the uncut gateway body, when there is one.
 * @param {unknown} err @returns {string} */
const fullErrorText = (err) =>
  err instanceof Error
    ? `${err.message}\n${String(/** @type {{ detail?: string }} */ (err).detail ?? "")}`
    : String(err);

/** A tool text result, in the shape the agent SDK expects. @param {string} text */
const ok = (text) => ({ content: [{ type: /** @type {const} */ ("text"), text }] });

// Timeouts. The POST only opens the run; the watcher then reads it for as long as the run runs,
// up to a wall-clock cap (research can be long, but never unbounded).
const CREATE_TIMEOUT_MS = 30_000;
const POLL_INTERVAL_MS = 3_000;
// Hermes' own gateway timeout is 1800s — stay under it but don't cut deep research first.
const RUN_WALLCLOCK_MS = 25 * 60_000;

/** Push a Hermes activity line to the UI feed; `persona` names + colors the pill.
 * @param {Send} send @param {string} persona @param {"start" | "progress" | "done"} phase
 * @param {string} text @param {string} [runId] */
function relay(send, persona, phase, text, runId) {
  send({ type: "hermes", phase, runId, text, persona });
}

/** Parse a JSON payload, or null if it isn't JSON. @param {string} data @returns {unknown} */
function parseAs(data) {
  try {
    return parseJSON(data);
  } catch {
    return null;
  }
}

const authHeaders = (/** @type {string} */ key) => ({ authorization: `Bearer ${key}` });
const baseOf = (/** @type {string} */ url) => url.replace(/\/+$/, "");

/** Compose a run's `instructions`: the persona's standing brief plus how the run works headless.
 * Hermes appends this to its own SOUL/base persona and layers it on its system prompt. The agent's
 * FINAL message is the deliverable (it becomes the run's `output`), so we say so explicitly — there
 * is no separate "report back" channel any more. Nothing of the project goes in.
 * @param {HermesPersona} persona @returns {string} */
function buildInstructions(persona) {
  const headless =
    "\n\n--- How this runs ---\n" +
    "You are running headless for the Xenomoon Hive: there is no interactive human in this run. " +
    "Your FINAL message IS your entire deliverable — put your complete, self-contained findings " +
    "there (a partial answer or a question back is lost). Work to a conclusion, then stop.\n\n" +
    "--- Your own brain (persist before you finish) ---\n" +
    "You have a private brain (~/.hermes) — your own memory and skills — and growing it makes your " +
    "next investigation faster. The background self-improvement review only fires periodically, so " +
    "don't rely on it: before you write your final message, if this run produced a durable, reusable " +
    "fact about this team/stack or a repeatable research workflow, SAVE it now.\n" +
    "- Skills: before creating one, list your existing skills and PATCH the closest match instead of " +
    "spawning a near-duplicate — an overlapping, bloated library is worse than a lean one. Give every " +
    "skill a sharp, trigger-rich description (when to use it); that one line is what makes future-you " +
    "re-select it — put the trigger vocabulary IN the description (a `trigger:` field is never read), " +
    "and file it under a stable, durable category you reuse across runs.\n" +
    "- Memory: keep durable conventions and stack facts in memory; when it nears capacity (the header " +
    "shows the percentage), CONSOLIDATE or replace stale entries rather than appending, so writes " +
    "don't fail at the cap.\n" +
    "But you NEVER edit the caller's project or codebase, run their build, or write their files; you only " +
    "investigate and report. Adopting anything into their project is a separate human-gated step you " +
    "take no part in.";
  return persona.brief + headless + SOURCE_RULES;
}

/** The fixed closing block of every persona's instructions: how a claim must be sourced. */
const SOURCE_RULES =
  "\n\n--- Sources (applies to every claim) ---\n" +
  "- Every claim carries its source URL and one sentence copied word for word from that page.\n" +
  "- A claim with no URL and no copied sentence must not appear in your answer.\n" +
  "- Primary sources first: official documentation, specifications, release notes, the " +
  "project's own repository; secondary write-ups only when no primary source exists.\n" +
  "- What the sources do not answer, say plainly that they do not answer it; never guess.";

/** Create a run and return its id. The POST returns immediately; the agent loops server-side.
 * `extra` merges additional run fields (e.g. `previous_response_id` so a feedback run lands
 * in-band with the run it grades instead of opening a blind fresh conversation).
 * @param {string} base @param {string} key @param {string} task @param {string} instructions
 * @param {AbortSignal} signal @param {Record<string, unknown>} [extra] @returns {Promise<string>} */
async function createRun(base, key, task, instructions, signal, extra) {
  const res = await fetch(`${base}/v1/runs`, {
    method: "POST",
    headers: { "content-type": "application/json", ...authHeaders(key) },
    body: JSON.stringify({ input: task, instructions, ...(extra ?? {}) }),
    signal,
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    // the message is cut for display; `detail` keeps the whole body for the lost-login check
    throw Object.assign(
      new Error(
        `Hermes ${res.status} ${res.statusText}${detail ? ` — ${detail.slice(0, 300)}` : ""}`,
      ),
      { detail },
    );
  }
  const body = /** @type {{ run_id?: string } | null} */ (
    parseAs(await res.text().catch(() => "{}"))
  );
  const runId = body?.run_id;
  if (!runId) throw new Error("Hermes did not return a run_id");
  return runId;
}

/** Resolve after `ms`, or early if `signal` aborts (so the watcher unblocks on teardown).
 * @param {number} ms @param {AbortSignal} signal @returns {Promise<void>} */
function sleep(ms, signal) {
  return new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(t);
        resolve();
      },
      { once: true },
    );
  });
}

/** Fetch one run's current state. @param {string} base @param {string} key @param {string} runId
 * @param {AbortSignal} signal @returns {Promise<Record<string, unknown> | null>} */
async function fetchRun(base, key, runId, signal) {
  const res = await fetch(`${base}/v1/runs/${runId}`, { headers: authHeaders(key), signal });
  if (!res.ok) throw new Error(`run status ${res.status}`);
  return /** @type {Record<string, unknown> | null} */ (
    parseAs(await res.text().catch(() => "{}"))
  );
}

/** Best-effort stop of a run (timeout / approval gate). Never throws. @param {string} base
 * @param {string} key @param {string} runId @returns {Promise<void>} */
async function stopRun(base, key, runId) {
  try {
    await fetch(`${base}/v1/runs/${runId}/stop`, { method: "POST", headers: authHeaders(key) });
  } catch {
    /* the run will still hit its own server-side limits; nothing more we can do */
  }
}

/** Map a Hermes tool name to a plain-language self-improvement line, or null if it isn't one.
 * Hermes' own-brain tools (skill management + memory) are the self-improvement we now leave on;
 * surfacing them lets you SEE Hermes learning. Best-effort: tool names may vary across versions,
 * so we match on substrings. @param {string} tool @returns {string | null} */
function describeSelfImprovement(tool) {
  const t = tool.toLowerCase();
  // Read-only skill loads (list/view) aren't learning — don't dress them up.
  if (t.includes("skill") && /(manage|create|write|edit|patch|update|save|delete|remove)/.test(t)) {
    return "🧠 Hermes is updating its own skills";
  }
  if (t.includes("memory") && !/(search|recall|read|view|list)/.test(t)) {
    return "🧠 Hermes is updating its own memory";
  }
  return null;
}

/** Pull a short, human-meaningful progress line out of one parsed SSE event, or null to skip
 * (token deltas and shapeless frames are ignored — progress pills are cosmetic; `output` is truth).
 * @param {string} event @param {unknown} data @returns {string | null} */
function extractProgress(event, data) {
  if (!data || typeof data !== "object") return null;
  const d = /** @type {Record<string, unknown>} */ (data);
  const str = (/** @type {unknown} */ v) => (typeof v === "string" && v.trim() ? v.trim() : null);
  const tool = str(d.tool) ?? str(d.name);
  if (tool) {
    // Self-improvement is the headline reason Hermes is worth it — make it visible. When Hermes
    // grows its OWN brain (skill_manage / memory tools → ~/.hermes, never our code), surface a
    // plain-language line instead of the bare tool name so you can watch it get smarter.
    const learned = describeSelfImprovement(tool);
    if (learned) return learned.slice(0, 240);
    return `· ${tool}`.slice(0, 240);
  }
  const msg = str(d.message) ?? str(d.summary) ?? str(d.status);
  if (msg) return msg.slice(0, 240);
  // A named lifecycle event with no payload text — surface the event name, not raw token deltas.
  if (event && !str(d.delta) && !str(d.text)) return event.slice(0, 240);
  return null;
}

/** Parse one SSE frame ("event:"/"data:" lines, blank-line terminated) → progress line or null.
 * @param {string} frame @returns {string | null} */
function progressFromFrame(frame) {
  /** @type {string[]} */
  const dataLines = [];
  let event = "";
  for (const line of frame.split("\n")) {
    if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
    else if (line.startsWith("event:")) event = line.slice(6).trim();
  }
  if (!dataLines.length) return null;
  return extractProgress(event, parseAs(dataLines.join("\n")));
}

/** Best-effort live progress: read the run's SSE event stream and hand each meaningful line to
 * `onText`. Any error is swallowed — the poll loop is the source of truth, so progress is pure
 * sugar. @param {string} base @param {string} key @param {string} runId
 * @param {(text: string) => void} onText @param {AbortSignal} signal @returns {Promise<void>} */
async function streamProgress(base, key, runId, onText, signal) {
  try {
    const res = await fetch(`${base}/v1/runs/${runId}/events`, {
      headers: { ...authHeaders(key), accept: "text/event-stream" },
      signal,
    });
    if (!res.ok || !res.body) return;
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let idx;
      while ((idx = buf.indexOf("\n\n")) !== -1) {
        const line = progressFromFrame(buf.slice(0, idx));
        buf = buf.slice(idx + 2);
        if (line) onText(line);
      }
    }
  } catch {
    /* best-effort: SSE unavailable/dropped is non-fatal — the poll loop still delivers findings */
  }
}

/** Run ids already reported to the session (delivered or failed). Guards against a duplicate
 * watcher re-delivering the same run as a second findings turn / board task (idempotent delivery,
 * one record per run). @type {Set<string>} */
const settledRuns = new Set();

/** Claim a run for its one-and-only report; true the first time, false thereafter.
 * @param {string} runId @returns {boolean} */
function settleRun(runId) {
  if (settledRuns.has(runId)) return false;
  settledRuns.add(runId);
  return true;
}

/** Watch a fired run to its end and report back to the session: stream progress to the feed, park
 * the final `output` in an UNVERIFIED research file and push a turn that points at it, or report
 * failure/approval/timeout/unwritable file. Runs in the background (the tool call has already
 * returned). Reports each run at most once (see settleRun).
 * @param {string} base @param {string} key @param {string} runId @param {HermesPersona} persona
 * @param {Send} send @param {Push} push @param {string} task the question, written into the file
 * @param {{ pollMs: number, login: LoginCheck }} opts the wait before each status read; the
 *   lost-login check of a failed run */
async function watchRun(base, key, runId, persona, send, push, task, { pollMs, login }) {
  const ctrl = new AbortController();
  const deadline = Date.now() + RUN_WALLCLOCK_MS;
  // A run that didn't deliver: a `done` pill AND a fallback turn, so the Hive is re-engaged and
  // it acts on failedRunGuidance instead of the pipeline stalling silently. A lost login
  // (`loginCommand`) is a broken tool: the turn names the command, no retry, no researcher.
  const fail = (/** @type {string} */ why, /** @type {string | null} */ loginCommand = null) => {
    const reason = loginCommand ? `${LOGIN_GONE} — ${why}` : why;
    if (!settleRun(runId)) return; // already reported by another watcher — don't double-deliver
    relay(send, persona.id, "done", `Hermes run ${runId} ${reason}.`, runId);
    queueHermesFailure(runId, reason); // the record outlives the offer
    send({
      type: "status",
      text: `⇠ Hermes run ${runId} failed — the Hive is handling it…`,
    });
    try {
      push(fallbackTurn(runId, persona, reason, loginCommand));
    } catch {
      /* session gone — nothing to deliver to */
    }
  };
  void streamProgress(
    base,
    key,
    runId,
    (text) => {
      relay(send, persona.id, "progress", text, runId);
    },
    ctrl.signal,
  );
  try {
    for (;;) {
      if (Date.now() > deadline) {
        await stopRun(base, key, runId);
        fail(`exceeded the ${Math.round(RUN_WALLCLOCK_MS / 60_000)}m limit and was stopped`);
        return;
      }
      await sleep(pollMs, ctrl.signal);
      if (ctrl.signal.aborted) return;
      let state;
      try {
        state = await fetchRun(base, key, runId, ctrl.signal);
      } catch {
        continue; // transient read error — keep polling until the deadline
      }
      const verdict = classifyRun(state);
      if (verdict.kind === "pending") continue;
      if (verdict.kind === "approval") {
        await stopRun(base, key, runId);
        fail("paused on an approval gate (unsupported headless) and was stopped");
        return;
      }
      if (verdict.kind === "ended") {
        const command =
          verdict.error === undefined
            ? null
            : await lostLoginCommand(verdict.error, base, login.profile, login.probe);
        fail(verdict.reason, command);
        return;
      }
      // completed: park the answer in a file; the Hive gets only the path, never the answer itself
      if (settledRuns.has(runId)) return; // already reported by another watcher
      let delivery;
      try {
        delivery = deliverAnswer(runId, persona, task, verdict.output);
      } catch (err) {
        fail(`${SAVE_FAILED}: ${err instanceof Error ? err.message : String(err)}`);
        return;
      }
      if (!settleRun(runId)) return; // already reported by another watcher — don't double-deliver
      relay(send, persona.id, "done", "Hermes delivered its findings.", runId);
      // Instant middle-panel banner (same moment as the board task below): the Hive's next
      // turn can take seconds to start streaming — without this the delivery looks like nothing.
      send({
        type: "status",
        text: `⇠ Hermes findings received (run ${runId}) — the Hive is reading them…`,
      });
      try {
        push(delivery.turn);
      } catch {
        /* session gone — nothing to deliver to */
      }
      // Deterministically surface the delivery as a durable, user-owned lead on the task board the
      // moment it lands — independent of the Hive's turn scheduling (same pattern as mcp__ui__ask /
      // asset requests). The note points at the research file the fact-checker checks.
      try {
        const tasks = applyOp(
          {
            op: "add",
            owner: "user",
            title: `Hermes · ${persona.name} findings ready (run ${runId})`,
            note: `Unverified answer saved to ${delivery.file}. The xenomoon:fact-checker checks it before anything from it is used.`,
          },
          new Date().toISOString(),
        );
        send({ type: "tasks", tasks });
      } catch {
        /* board write failed — non-fatal; the feed + delivery turn still carry it */
      }
      return;
    }
  } finally {
    ctrl.abort(); // tear down the SSE stream
  }
}

const FEEDBACK_WALLCLOCK_MS = 3 * 60_000;

/** Watch a fired feedback run to completion on a short cap — memory writes are fast and there is no
 * findings delivery, so this only relays a terminal pill (done/timeout/approval) to the feed.
 * @param {string} base @param {string} apiKey @param {string} runId the feedback run
 * @param {string} origRunId the original delivery being graded @param {Send} send
 * @param {{ pollMs: number, login: LoginCheck }} opts the wait before each status read; the
 *   lost-login check of a failed feedback run */
async function watchFeedbackRun(base, apiKey, runId, origRunId, send, { pollMs, login }) {
  const deadline = Date.now() + FEEDBACK_WALLCLOCK_MS;
  const pollCtrl = new AbortController();
  try {
    for (;;) {
      if (Date.now() > deadline) {
        await stopRun(base, apiKey, runId);
        relay(send, "researcher", "done", `Feedback run ${runId} timed out.`, runId);
        return;
      }
      await sleep(pollMs, pollCtrl.signal);
      if (pollCtrl.signal.aborted) return;
      let state;
      try {
        state = await fetchRun(base, apiKey, runId, pollCtrl.signal);
      } catch {
        continue;
      }
      const verdict = classifyRun(state);
      if (verdict.kind === "pending") continue;
      if (verdict.kind === "approval") {
        await stopRun(base, apiKey, runId);
        relay(send, "researcher", "done", `Feedback run ${runId} stopped (approval gate).`, runId);
        return;
      }
      const command =
        verdict.kind === "ended" && verdict.error !== undefined
          ? await lostLoginCommand(verdict.error, base, login.profile, login.probe)
          : null;
      if (command) {
        const text = `Feedback run ${runId} failed: ${lostLoginGuidance(command)}`;
        relay(send, "researcher", "done", text, runId);
        return;
      }
      relay(send, "researcher", "done", `Hermes recorded feedback for run ${origRunId}.`, runId);
      return;
    }
  } finally {
    pollCtrl.abort();
  }
}

/** Build the Hermes feedback tool. Fires a short self-update run so Hermes can record the team's
 * verdict in its own memory/skills — non-blocking, no findings delivery.
 * @param {Send} send @param {{ pollMs?: number, loginProbe?: LoginProbe }} [opts] the watcher's
 *   wait between status reads and the login probe (tests shorten and inject them) */
export function makeHermesFeedbackTool(send, { pollMs = POLL_INTERVAL_MS, loginProbe } = {}) {
  return tool(
    "hermes_feedback",
    "Send the team's verdict on a Hermes findings delivery back to Hermes so it can update its " +
      "own memory/skills. Call this ONCE per delivery — after the xenomoon:researcher " +
      "has written the verdict to library/verdicts/. Fire-and-forget: returns immediately, no " +
      "findings come back. Even 'not-useful' runs deserve feedback so Hermes learns what to avoid.",
    {
      runId: z.string().describe("The run id from the findings message header (run <id>)."),
      verdict: z
        .enum(["useful", "partial", "not-useful"])
        .describe(
          "'useful' = cited, actionable, novel; 'partial' = some findings helped, others stale/off-topic; 'not-useful' = off-topic, uncited, or no value found.",
        ),
      notes: z
        .string()
        .describe("1–3 lines on what was good, missing, or wrong with the findings."),
    },
    async (input) => {
      const cfg = getHermesConfig();
      if (!cfg.enabled || !cfg.apiUrl || !cfg.apiKey) {
        return ok("Hermes is off or not configured — feedback skipped.");
      }
      const apiUrl = cfg.apiUrl;
      const apiKey = cfg.apiKey;
      const base = baseOf(apiUrl);
      const task = `Process feedback on run ${input.runId}: verdict=${input.verdict}. Update your memory/skills based on this lesson.`;
      const instructions =
        `The Xenomoon Hive reviewed your run ${input.runId}.\n` +
        `Verdict: ${input.verdict}\n` +
        `Notes: ${input.notes}\n\n` +
        "Update your memory and/or skills to reflect this lesson — record what worked, " +
        "what to avoid, or how to improve similar investigations. " +
        "Do NOT research further. This is a self-update task only. " +
        "Your FINAL message IS your deliverable.";
      const ctrl = new AbortController();
      const timer = setTimeout(() => {
        ctrl.abort();
      }, CREATE_TIMEOUT_MS);
      let runId;
      try {
        // previous_response_id chains the feedback onto the graded run's conversation, so
        // Hermes sees what it actually did instead of grading blind from a fresh context.
        // model included for the same reason as the main run (fresh profiles have no default).
        runId = await createRun(base, apiKey, task, instructions, ctrl.signal, {
          previous_response_id: input.runId,
          ...(cfg.model ? { model: cfg.model } : {}),
        });
      } catch (err) {
        const msg = ctrl.signal.aborted
          ? "Hermes did not accept the feedback run within 30s."
          : `Hermes feedback call failed: ${err instanceof Error ? err.message : String(err)}`;
        const full = ctrl.signal.aborted ? msg : fullErrorText(err);
        const command = await lostLoginCommand(full, base, cfg.profile, loginProbe);
        if (command) return ok(`${msg} Feedback not recorded. ${lostLoginGuidance(command)}`);
        return ok(`${msg} Feedback not recorded.`);
      } finally {
        clearTimeout(timer);
      }
      const login = { profile: cfg.profile, probe: loginProbe };
      relay(
        send,
        "researcher",
        "start",
        `Feedback on run ${input.runId} (${input.verdict})`,
        runId,
      );
      // Watch with a short cap — memory writes are fast; no findings delivery on completion.
      void trackExternalRun(
        "hermes",
        watchFeedbackRun(base, apiKey, runId, input.runId, send, { pollMs, login }),
      );
      return ok(
        `Feedback dispatched to Hermes (run ${runId}). It will update its own memory. Fire-and-forget — move on.`,
      );
    },
  );
}

/** Build the Hermes start tool. Fire-and-forget: POST the run, kick off a background watcher that
 * reads it to completion (mcp-callback-free), return at once.
 * @param {Send} send @param {Push} push the session inbox.push — how findings re-enter the Hive
 * @param {{ pollMs?: number, loginProbe?: LoginProbe }} [opts] the watcher's wait between status
 *   reads and the login probe (tests shorten and inject them) */
export function makeHermesTool(send, push, { pollMs = POLL_INTERVAL_MS, loginProbe } = {}) {
  return tool(
    "hermes",
    // Whether a task holds project text is human judgment: code cannot tell, so no check runs.
    "Ask your external Hermes coworker (web search + memory) ONE narrow question about ONE fact " +
      "that public documentation answers. Put nothing of the project in it: no file paths, no " +
      "repo or project names, no internal names. FIRE-AND-FORGET: this returns immediately; Hermes " +
      "works in the background, streams progress to the feed, and delivers its answer to you LATER " +
      "as a new message — so DO NOT wait on it; continue or wrap up the turn. Pick a `persona`: " +
      "'researcher' (default — cited answer) or 'critic' (adversarially stress-test a claim). ONLY " +
      "the Hive calls this. Hermes is advisory — it never writes into the project; its answer is " +
      "saved to a file, and the next step is the xenomoon:fact-checker agent on that file, not the " +
      "researcher. Gated (allow/deny) per call. If it reports Hermes is off/unconfigured, dispatch " +
      "the xenomoon:researcher agent directly.",
    {
      task: z.string().describe("The single research question / investigation to delegate."),
      persona: z
        .enum(/** @type {[string, ...string[]]} */ (PERSONA_IDS))
        .optional()
        .describe(
          "Which coworker persona to delegate as: 'researcher' (default — deep, cited investigation) or 'critic' (adversarially stress-test a claim, plan, or set of findings).",
        ),
    },
    async (input) => {
      const cfg = getHermesConfig();
      if (!cfg.enabled || !cfg.apiUrl || !cfg.apiKey) {
        return ok(
          "Hermes is off or not configured (enable it + set the API key in Settings, or via " +
            "`npm run bind-project-path`). Dispatch the xenomoon:researcher agent directly.",
        );
      }
      const persona = getPersona(input.persona);
      const base = baseOf(cfg.apiUrl);
      // Retrieval guard — the root-cause fix for the "green but uncited" outage: a gateway
      // with the web toolset but NO search backend still "succeeds", returning prose from
      // model memory (observed fabricating citations under retry pressure). Refuse to
      // dispatch research into that state; a local gateway is the only one we can inspect.
      if (
        /^https?:\/\/(localhost|127\.0\.0\.1)[:/]/.test(`${base}/`) &&
        !detectWebBackend(cfg.profile).backend
      ) {
        relay(send, persona.id, "done", NO_WEB_BACKEND_DISPATCH_MSG);
        queueHermesFailure("(not dispatched)", "no web search backend");
        return ok(NO_WEB_BACKEND_DISPATCH_MSG);
      }
      const instructions = buildInstructions(persona);
      // Short timeout for the POST only — it returns fast; the watcher then reads the run.
      const ctrl = new AbortController();
      const timer = setTimeout(() => {
        ctrl.abort();
      }, CREATE_TIMEOUT_MS);
      try {
        // Send the configured model with the run: a fresh per-domain profile has no
        // model.default yet and the runs API 400s ("Model parameter is required") without one.
        const runId = await createRun(base, cfg.apiKey, input.task, instructions, ctrl.signal, {
          ...(cfg.model ? { model: cfg.model } : {}),
        });
        // Read the run to completion in the background; the tool returns now (fire-and-forget).
        // Counted in /api/status `running` until the watcher has delivered (#168).
        const login = { profile: cfg.profile, probe: loginProbe };
        const watch = watchRun(base, cfg.apiKey, runId, persona, send, push, input.task, {
          pollMs,
          login,
        });
        void trackExternalRun("hermes", watch);
        relay(send, persona.id, "start", input.task.slice(0, 240), runId);
        return ok(
          `Hermes ${persona.name} run started (id ${runId}) — working in the background. It will ` +
            "stream progress to the feed and deliver its findings to you as a new message. Do not " +
            "wait; continue or wrap up this turn.",
        );
      } catch (err) {
        const msg = ctrl.signal.aborted
          ? "Hermes did not accept the run within 30s."
          : `Hermes call failed: ${err instanceof Error ? err.message : String(err)}`;
        const full = ctrl.signal.aborted ? msg : fullErrorText(err);
        const command = await lostLoginCommand(full, base, cfg.profile, loginProbe);
        relay(send, persona.id, "done", msg);
        queueHermesFailure("(not created)", command ? `${LOGIN_GONE} — ${msg}` : msg);
        if (command) return ok(`${msg} ${lostLoginGuidance(command)}`);
        return ok(
          isInfraFault(msg)
            ? `${msg} This is a BROKEN TOOL (gateway down / bad request / missing config) — READ ` +
                "the error and surface it to the human with the likely fix. Do NOT silently " +
                "substitute a researcher for a broken gateway; re-dispatch only after the cause " +
                "is confirmed fixed. (Failure appended to .xenomoon/debrief-queue.md.)"
            : `${msg} ${failedRunGuidance(msg)}`,
        );
      } finally {
        clearTimeout(timer);
      }
    },
  );
}
