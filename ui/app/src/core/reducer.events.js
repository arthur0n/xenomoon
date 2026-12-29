// The polymorphic SDK `event` fold of the page reducer (reducer.js): system, assistant, user,
// result and rate-limit events, and the chat blocks of an assistant message. Pure and
// DOM-free, like reducer.js.
import { VERB_KIND, toolDetail } from "./format.js";
import { addEntries } from "./chat-entries.js";
import { costRise, counterOf } from "../../../lib/session-usage.js";

/** @typedef {import("./state.js").State} State */
/** @typedef {import("./state.js").ChatEntry} ChatEntry */
/** @typedef {import("./state.js").RunningAgent} RunningAgent */
/** @typedef {import("../../../lib/types.js").SdkEvent} SdkEvent */
/** @typedef {import("../../../lib/types.js").ContentBlock} ContentBlock */

/** `entries`: the event's chat entries, stamped by the server (#176): main's text, a worker's end
 * banner, the Plan card's place. @param {State} s @param {SdkEvent} m
 * @param {readonly ChatEntry[]} [entries] @returns {State} */
export function reduceEvent(s, m, entries = []) {
  if (m.type === "system" && m.subtype === "init") return foldInit(s, m);
  if (m.type === "system" && m.subtype === "task_started") return foldTaskStarted(s, m);
  if (m.type === "system" && m.subtype === "task_notification")
    return foldTaskNotification(s, m, entries);
  if (m.type === "assistant") return foldAssistant(s, m, entries);
  if (m.type === "user") return foldUser(s, m);
  if (m.type === "result") return foldResult(s, m);
  if (m.type === "rate_limit_event") return foldRateLimit(s, m);
  return s; // unknown subtype — identity-preserving no-op
}

/** Stash the claude.ai plan's live utilization, keyed by window (five_hour |
 * seven_day | …), so the session panel can show actual plan burn ("plan: N%")
 * next to the per-session context meter. @param {State} s @param {SdkEvent} m @returns {State} */
function foldRateLimit(s, m) {
  const info = m.rate_limit_info;
  if (!info?.rateLimitType) return s;
  const pct =
    info.utilization == null
      ? undefined
      : info.utilization <= 1
        ? info.utilization * 100
        : info.utilization;
  return {
    ...s,
    rateLimit: {
      ...s.rateLimit,
      [info.rateLimitType]: { pct, status: info.status, resetsAt: info.resetsAt },
    },
  };
}

/** @param {State} s @param {SdkEvent} m @returns {State} */
function foldInit(s, m) {
  const model = m.model ?? "";
  // A new run's session state, but with the reconnect keys kept: reconnects ask for this session (#312).
  const { id, key } = s.session;
  return {
    ...s,
    session: {
      ...(id === undefined ? {} : { id }),
      ...(key === undefined ? {} : { key }),
      model,
      status: "running",
    },
    activity: [...s.activity, { kind: "session", agent: "main", verb: "Sess", detail: model }],
  };
}

/** Bind a backgrounded spawn's SDK task id to its chip (so it survives the
 * end-of-turn clear and gets a per-chip stop). @param {State} s @param {SdkEvent} m @returns {State} */
function foldTaskStarted(s, m) {
  const id = m.tool_use_id;
  const taskId = m.task_id;
  if (!id || !taskId) return s;
  let changed = false;
  const running = s.running.map((r) => {
    if (r.id !== id) return r;
    changed = true;
    return { ...r, taskId, background: true };
  });
  return changed ? { ...s, running } : s;
}

/** A backgrounded worker settled: drop its chip; its result banner (written by the server, #176)
 * takes its stamped place. @param {State} s @param {SdkEvent} m
 * @param {readonly ChatEntry[]} entries @returns {State} */
function foldTaskNotification(s, m, entries) {
  const chip = s.running.find(
    (r) =>
      (m.tool_use_id != null && r.id === m.tool_use_id) ||
      (m.task_id != null && r.taskId === m.task_id),
  );
  const running = chip ? s.running.filter((r) => r !== chip) : s.running;
  const banners = entries.filter((e) => e.kind === "banner");
  return { ...s, running, chat: addEntries(s.chat, banners) };
}

/** Turn end: fold usage, drop the thinking indicator, clear FOREGROUND chips
 * (background workers outlive the turn), mark idle. Replaces running.js#clearAll
 * — now a pure state transition that can't desync the DOM. @param {State} s @param {SdkEvent} m @returns {State} */
function foldResult(s, m) {
  const u = m.usage ?? {};
  const hasForeground = s.running.some((r) => !r.background);
  // The cost is a counter of the SDK session (ui/lib/session-usage.js): a turn is its rise. The first
  // value this page sees can hold earlier turns, so its line names it the session's. A lower value in
  // the same session is a resume from an older state: the page cannot read where it started, so that
  // turn's cost is unknown and the next turns rise from the new value.
  const counter = counterOf(m);
  const seen = s.costCounter;
  const newSession = counter !== null && seen?.id !== counter.id;
  const unknown = counter !== null && !newSession && counter.cost < (seen?.cost ?? 0);
  const rise = counter && !unknown ? costRise(seen, counter) : 0;
  const cost = unknown ? "cost unknown" : `$${rise.toFixed(3)}${newSession ? " this session" : ""}`;
  // Per-turn `result.usage` accumulated into a session ledger. Cache classes
  // usually dwarf raw input/output, so dropping them (as before) under-reported
  // the meter by an order of magnitude — count all four.
  return {
    ...s,
    costCounter: counter ?? seen,
    usage: {
      cost: (newSession ? 0 : s.usage.cost) + rise,
      input: s.usage.input + (u.input_tokens ?? 0),
      output: s.usage.output + (u.output_tokens ?? 0),
      cacheCreate: s.usage.cacheCreate + (u.cache_creation_input_tokens ?? 0),
      cacheRead: s.usage.cacheRead + (u.cache_read_input_tokens ?? 0),
    },
    busy: false,
    thinking: { active: false, label: "" },
    running: hasForeground ? s.running.filter((r) => r.background) : s.running,
    session: {
      ...s.session,
      status: `idle · last turn ${Math.round((m.duration_ms ?? 0) / 1000)}s`,
    },
    activity: [
      ...s.activity,
      {
        kind: "session",
        agent: "main",
        verb: "Sess",
        detail: `turn ${m.subtype ?? ""} — ${cost}`,
      },
    ],
  };
}

/** An assistant message: its blocks fold, and its chat entries (main's text, the Plan card's place;
 * stamped by the server from the same message) take their place in the chat.
 * @param {State} s @param {SdkEvent} m @param {readonly ChatEntry[]} entries @returns {State} */
function foldAssistant(s, m, entries) {
  const who = m.subagent_type ?? labelForParent(s, m.parent_tool_use_id) ?? "main";
  let next = who === "main" && !s.busy ? { ...s, busy: true } : s;
  for (const b of m.message?.content ?? []) next = foldBlock(next, b, who);
  const placed = entries.filter((e) => e.kind === "agent" || e.kind === "plan");
  const chat = addEntries(next.chat, placed);
  return chat === next.chat ? next : { ...next, chat };
}

/** The actor for a sub-agent message that omits subagent_type: the chip its
 * spawn id maps to. @param {State} s @param {string | null | undefined} parentId @returns {string | undefined} */
function labelForParent(s, parentId) {
  if (!parentId) return undefined;
  return s.running.find((r) => r.id === parentId)?.label;
}

/** @param {State} s @param {ContentBlock} b @param {string} who @returns {State} */
function foldBlock(s, b, who) {
  if (b.type === "text") return foldText(s, b.text ?? "", who);
  if (b.type === "tool_use") return foldToolUse(s, b, who);
  return s;
}

/** A sub-agent's prose goes to the activity log; main's is folded once per message
 * by foldMainText. @param {State} s @param {string} text @param {string} who @returns {State} */
function foldText(s, text, who) {
  if (who === "main" || !text.trim()) return s;
  return {
    ...s,
    activity: [...s.activity, { kind: "say", agent: who, text: text.trim().slice(0, 200) }],
  };
}

/** @param {State} s @param {ContentBlock} b @param {string} who @returns {State} */
function foldToolUse(s, b, who) {
  const name = b.name ?? "tool";
  if ((name === "Task" || name === "Agent") && b.id) return foldSpawn(s, b, who);
  if (name === "TodoWrite" && b.input?.todos) return { ...s, todos: b.input.todos };
  const verb = name === "mcp__ui__form" ? "Form" : name;
  const detail = toolDetail(b.input);
  return {
    ...s,
    thinking: { active: true, label: verb, detail, endCut: name === "Bash" },
    activity: [...s.activity, { kind: VERB_KIND[name] ?? "task", verb, agent: who, detail }],
  };
}

/** @param {State} s @param {ContentBlock} b @param {string} who @returns {State} */
function foldSpawn(s, b, who) {
  const id = b.id;
  if (!id) return s;
  const label = b.input?.subagent_type ?? "agent";
  const desc = b.input?.description ?? "";
  /** @type {RunningAgent} */
  const chip = {
    id,
    label,
    desc,
    started: Date.now(),
    background: Boolean(b.input?.run_in_background),
  };
  return {
    ...s,
    running: [...s.running, chip],
    thinking: { active: true, label: "Spawn", detail: desc || label, endCut: true },
    activity: [...s.activity, { kind: "spawn", agent: who, child: label, detail: desc }],
  };
}

/** A tool_result ends a FOREGROUND sub-agent (a backgrounded worker's immediate
 * "running in the background" result must not remove its chip — its
 * task_notification does). @param {State} s @param {SdkEvent} m @returns {State} */
function foldUser(s, m) {
  let running = s.running;
  for (const b of m.message?.content ?? []) {
    if (b.type !== "tool_result" || !b.tool_use_id) continue;
    const chip = running.find((r) => r.id === b.tool_use_id);
    if (chip && !chip.background) running = running.filter((r) => r !== chip);
  }
  return running === s.running ? s : { ...s, running };
}
