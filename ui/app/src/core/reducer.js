// Pure fold of every ServerMsg into the store's State. Snapshots replace a
// slice; events append or fold. This is a port of the old websocket.js
// `handle*` dispatch — "mutate the DOM" became "return new state." Each fold
// keeps a slice's reference stable unless it actually changed, so the store's
// selectors only fire on real changes (see store.js).
//
// Imports are deliberately DOM-free (format.js + agents.js have no browser
// globals at import time), so this module — and reducer.check.js — run under
// bare node.
import { VERB_KIND, toolDetail } from "./format.js";
import { agentLabel } from "./agents.js";
import { getPersona } from "../../../lib/hermes-personas.js";
import { chatItem } from "../../../lib/chat-items.js";
import { foldReplyResult } from "./card-reply.js";

/** @typedef {import("./state.js").State} State */
/** @typedef {import("./state.js").ChatEntry} ChatEntry */
/** @typedef {import("./state.js").RunningAgent} RunningAgent */
/** @typedef {import("./state.js").Approval} Approval */
/** @typedef {import("../../../lib/types.js").ServerMsg} ServerMsg */
/** @typedef {import("../../../lib/types.js").SdkEvent} SdkEvent */
/** @typedef {import("../../../lib/types.js").ContentBlock} ContentBlock */
/** @typedef {import("../../../lib/types.js").HistoryItem} HistoryItem */

/** The four card messages, folded by foldCard. */
const CARD_TYPES = new Set(["ask", "form", "design", "permission"]);
/** @param {ServerMsg} msg @returns {msg is CardMsg} */
const isCard = (msg) => CARD_TYPES.has(msg.type);

/** @param {State} s @param {ServerMsg} msg @returns {State} */
export function reduce(s, msg) {
  // The cards go first, so the switch stays inside the complexity limit (one label per message).
  if (isCard(msg)) return foldCard(s, msg);
  switch (msg.type) {
    case "tasks":
      return { ...s, tasks: msg.tasks }; // SNAPSHOT — replace
    case "running":
      return foldRunningSnapshot(s, msg.agents); // SNAPSHOT — reconcile by id
    case "promotions":
      return { ...s, promotions: msg.items }; // SNAPSHOT — replace
    case "policy":
      return { ...s, policy: msg.value }; // SNAPSHOT — replace
    case "history":
      return foldHistory(s, msg.items ?? []);
    case "user_ack":
      return foldUserAck(s, msg.cid);
    case "status":
      return { ...s, chat: [...s.chat, { kind: "banner", text: msg.text }] };
    case "session":
      return { ...s, session: { ...s.session, id: msg.id } }; // reconnect key (see websocket.js)
    case "permission_denied":
      return foldDenied(s, msg);
    case "reply_result":
      return foldReplyResult(s, msg);
    case "ask_card":
      return foldAskCard(s, msg);
    case "idle":
      return foldIdle(s);
    case "context":
      return {
        ...s,
        session: {
          ...s.session,
          contextPct: msg.percentage,
          contextTokens: msg.totalTokens,
          contextMax: msg.maxTokens,
        },
      };
    case "hermes":
      return foldHermes(s, msg);
    case "extAgent":
      return foldExtAgent(s, msg);
    case "autonomousMode":
      return { ...s, autonomousMode: msg.payload }; // SNAPSHOT — replace
    case "pulse":
      return { ...s, pulse: msg.payload }; // SNAPSHOT — replace
    case "event":
      return reduceEvent(s, msg.message);
    case "hello": // checked by connection.js; no state of its own
    case "setup_started": // main.jsx clears needsSetup in the project-info store; no state here
    default:
      return s;
  }
}

/** The server took turn `cid`: it leaves `pendingTurns`; the chat array is untouched (no redraw).
 * @param {State} s @param {string} cid @returns {State} */
function foldUserAck(s, cid) {
  return s.pendingTurns.includes(cid)
    ? { ...s, pendingTurns: s.pendingTurns.filter((c) => c !== cid) }
    : s;
}

/** A relayed progress line from the external Hermes researcher (mcp__ui__hermes). Logs
 * it to the activity stream and, while a run is live (start/progress), shows it in the
 * thinking indicator; "done" clears the indicator. @param {State} s
 * @param {Extract<ServerMsg, { type: "hermes" }>} msg @returns {State} */
function foldHermes(s, msg) {
  const persona = getPersona(msg.persona);
  const detail = msg.text.slice(0, 200);
  return {
    ...s,
    thinking:
      msg.phase === "done"
        ? { active: false, label: "" }
        : { active: true, label: persona.name, detail, endCut: true },
    activity: [
      ...s.activity,
      { kind: "hermes", agent: "hermes", verb: persona.name, detail, color: persona.color },
    ],
  };
}

/** A relayed progress line from any OTHER external agent (the generic, self-describing
 * sibling of foldHermes — e.g. the Kimi coder's mcp__ui__kimi runs). The msg carries its
 * own label + pill color, so new external agents need no client-side registry. @param {State} s
 * @param {Extract<ServerMsg, { type: "extAgent" }>} msg @returns {State} */
function foldExtAgent(s, msg) {
  const detail = msg.text.slice(0, 200);
  return {
    ...s,
    thinking:
      msg.phase === "done"
        ? { active: false, label: "" }
        : { active: true, label: msg.label, detail, endCut: true },
    activity: [
      ...s.activity,
      { kind: msg.agentId, agent: msg.agentId, verb: msg.label, detail, color: msg.color },
    ],
  };
}

/** A tool was auto-denied (no interactive approver). Always log it to the
 * activity stream; for a backgrounded denial — which the user can't see
 * inline — also raise a chat banner so the friction is loud, not silent.
 * @param {State} s @param {Extract<ServerMsg, { type: "permission_denied" }>} msg @returns {State} */
function foldDenied(s, msg) {
  const reason = msg.background ? "background" : (msg.reason ?? "denied");
  const row = {
    kind: "deny",
    agent: msg.agent ?? "main",
    verb: "Denied",
    detail: `${msg.toolName}${msg.target ? ` · ${msg.target}` : ""} · ${reason}`,
  };
  const next = { ...s, activity: [...s.activity, row] };
  if (!msg.background) return next;
  // "background" is the server's fallback when the denied worker ran detached and
  // couldn't be attributed — it is a label, not an agent name.
  const who = msg.agent === "background" ? "A background agent" : agentLabel(msg.agent ?? "agent");
  // The full target is kept; the view shortens the paths in the text when it draws it.
  const target = msg.target ? ` on \`${msg.target}\`` : "";
  const text = `${who} couldn't use ${msg.toolName}${target} — auto-denied: a backgrounded (headless) agent has no approver. Grant the path in \`.xenomoon/write-grants\` and re-dispatch, or run the step foreground.`;
  return { ...next, chat: [...next.chat, { kind: "banner", text, paths: true }] };
}

/** Session/turn truly settled (every SDK stream exit path emits this). Clear the
 * busy flag, the thinking indicator and the whole running strip — the backstop
 * for any turn that ended without a `result` event (error, abort, early end), the
 * main cause of a stuck "agent running". Identity-preserving when nothing is live.
 * @param {State} s @returns {State} */
function foldIdle(s) {
  if (!s.busy && !s.running.length && !s.thinking.active) return s;
  return {
    ...s,
    busy: false,
    thinking: { active: false, label: "" },
    running: [],
    session: { ...s.session, status: s.session.status || "idle" },
  };
}

/** A board question card was asked: a "board" chat entry marks its place in the timeline, once per
 * task id (a re-ask of the same task keeps its first place; the card there reads the live task).
 * @param {State} s @param {Extract<ServerMsg, { type: "ask_card" }>} msg @returns {State} */
function foldAskCard(s, msg) {
  if (s.chat.some((e) => e.kind === "board" && e.taskId === msg.taskId)) return s;
  return { ...s, chat: [...s.chat, { kind: "board", text: msg.question, taskId: msg.taskId }] };
}

/** A history snapshot REPLACES the chat (banners included), followed by the entries of
 * turns typed here that are still pending and absent from it (by cid, then by absorbByText);
 * a pending turn the snapshot holds leaves `pendingTurns`. An equal result keeps each slice
 * reference. @param {State} s @param {HistoryItem[]} items @returns {State} */
function foldHistory(s, items) {
  const inSnapshot = new Set(items.flatMap((it) => (it.cid ? [it.cid] : [])));
  const unseen = s.pendingTurns.filter((c) => !inSnapshot.has(c));
  const local = s.chat.filter((e) => e.kind === "user" && e.cid && unseen.includes(e.cid));
  const absorbed = absorbByText(local, items);
  const pending = unseen.filter((c) => !absorbed.has(c));
  /** @type {ChatEntry[]} */
  const chat = [
    ...items.map((it) =>
      it.role === "user"
        ? { kind: /** @type {const} */ ("user"), text: it.text, ...(it.cid ? { cid: it.cid } : {}) }
        : { kind: /** @type {const} */ ("agent"), who: "main", text: it.text },
    ),
    ...local.filter((e) => e.cid && !absorbed.has(e.cid)),
  ];
  const same =
    chat.length === s.chat.length &&
    chat.every((e, i) => {
      const o = s.chat[i];
      if (e === o) return true;
      return (
        e.kind === o?.kind && e.text === o.text && e.who === o.who && e.cid === o.cid && !o.images
      );
    });
  const samePending = pending.length === s.pendingTurns.length;
  const approvals = clampAt(s.approvals, chat.length);
  if (same && samePending && approvals === s.approvals) return s;
  return {
    ...s,
    chat: same ? s.chat : chat,
    pendingTurns: samePending ? s.pendingTurns : pending,
    approvals,
  };
}

/** Cards placed past the end of a replaced chat move to its end, so a card placed later and
 * new entries keep their order behind it. Unchanged cards (and the list, if none moved) keep
 * their reference. @param {State["approvals"]} approvals @param {number} len
 * @returns {State["approvals"]} */
function clampAt(approvals, len) {
  if (!approvals.some((a) => a.at > len)) return approvals;
  return approvals.map((a) => (a.at > len ? { ...a, at: len } : a));
}

/** The cids of pending local user entries that a snapshot USER item WITHOUT a cid holds by
 * text (the stored transcript has no cids). One-to-one: newest entry first, each takes the
 * latest unused cid-less item with its trimmed text; cid-carrying items never match.
 * A new turn typed while disconnected after a server restart, equal in text to an older
 * stored turn, is taken for that turn and leaves the screen until the next history.
 * @param {readonly ChatEntry[]} entries pending local user entries, oldest first
 * @param {readonly HistoryItem[]} items @returns {Set<string>} */
export function absorbByText(entries, items) {
  /** @type {Set<number>} */
  const used = new Set();
  /** @type {Set<string>} */
  const absorbed = new Set();
  for (const e of [...entries].reverse()) {
    if (e.kind !== "user" || !e.cid) continue;
    const j = lastFreeUserItem(items, e.text.trim(), used);
    if (j < 0) continue;
    used.add(j);
    absorbed.add(e.cid);
  }
  return absorbed;
}

/** The index of the latest cid-less user item with this text not in `used`, or -1.
 * @param {readonly HistoryItem[]} items @param {string} text @param {Set<number>} used
 * @returns {number} */
function lastFreeUserItem(items, text, used) {
  for (let k = items.length - 1; k >= 0; k--) {
    const it = items[k];
    if (it?.role === "user" && !it.cid && !used.has(k) && it.text === text) return k;
  }
  return -1;
}

/** @typedef {Extract<ServerMsg, { type: "ask" | "form" | "design" | "permission" }>} CardMsg */

/** The reconnect rule of `admitCard`: a replay
 * of the exact message a pending card was drawn from changes nothing; the same id with another
 * message settles the pending card ("Replaced by a newer screen") and appends the new one; no
 * pending card with that id (none, or only settled ones) appends. @param {State} s
 * @param {CardMsg} msg @returns {State} */
function foldCard(s, msg) {
  const replay = JSON.stringify(msg);
  const old = s.approvals.find((a) => a.id === msg.id && !a.settled);
  if (old?.replay === replay) return s;
  const kept = old
    ? s.approvals.map((a) =>
        a === old ? { ...a, settled: { note: "Replaced by a newer screen" } } : a,
      )
    : s.approvals;
  return { ...s, approvals: [...kept, toApproval(s, msg, replay)] };
}

/** `key` is `${boot}#${id}#${n}`, n = how many approvals with this boot and id the state already
 * holds: unique while the slice is append-only (the reducer never removes an approval).
 * @param {State} s @param {CardMsg} msg @param {string} replay @returns {Approval} */
function toApproval(s, msg, replay) {
  const boot = msg.boot ?? "";
  const n = s.approvals.filter((a) => a.id === msg.id && a.boot === boot).length;
  const base = { id: msg.id, agent: msg.agent, boot, replay, at: s.chat.length };
  const key = `${boot}#${msg.id}#${n}`;
  if (msg.type === "ask") return { ...base, key, kind: "ask", questions: msg.input?.questions };
  if (msg.type === "form") return { ...base, key, kind: "form", form: msg.input };
  if (msg.type === "design") return { ...base, key, kind: "design", design: msg.input };
  return {
    ...base,
    key,
    kind: "permission",
    toolName: msg.toolName,
    toolInput: msg.input,
    ...(msg.reason !== undefined ? { reason: msg.reason } : {}),
  };
}

// ---------- the polymorphic SDK `event` fold ----------

/** @param {State} s @param {SdkEvent} m @returns {State} */
function reduceEvent(s, m) {
  if (m.type === "system" && m.subtype === "init") return foldInit(s, m);
  if (m.type === "system" && m.subtype === "task_started") return foldTaskStarted(s, m);
  if (m.type === "system" && m.subtype === "task_notification") return foldTaskNotification(s, m);
  if (m.type === "assistant") return foldAssistant(s, m);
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
  return {
    ...s,
    session: { model, status: "running" },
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

// Grace window for the spawn→snapshot race: a chip is created by the spawn tool_use
// fold (foldSpawn) a beat before the server's task_started lands it in the authoritative
// running snapshot. Keep an unmatched chip this new so the reconcile never culls a
// just-spawned agent before the server has acknowledged it.
const RUNNING_GRACE_MS = 4000;

/** Reconcile the running strip against the server's authoritative live set (its
 * `runningByTask` map). Snapshot membership wins: a chip absent from it is dropped — the
 * stale-card fix, since a missed task_notification can no longer strand a chip — UNLESS it
 * was spawned within the grace window. A matched chip keeps its client-only fields
 * (started, stopping, desc) and gains the server's taskId/background; a chip the client
 * never folded (missed spawn) is added. Identity-preserving on an equivalent result, so a
 * no-op snapshot doesn't repaint the strip. @param {State} s
 * @param {import("../../../lib/types.js").RunningAgentWire[]} agents @returns {State} */
function foldRunningSnapshot(s, agents) {
  const now = Date.now();
  /** @type {Map<string, import("../../../lib/types.js").RunningAgentWire>} */
  const byTool = new Map();
  /** @type {Map<string, import("../../../lib/types.js").RunningAgentWire>} */
  const byTask = new Map();
  for (const a of agents) {
    if (a.toolUseId) byTool.set(a.toolUseId, a);
    if (a.taskId) byTask.set(a.taskId, a);
  }
  /** @type {RunningAgent[]} */
  const next = [];
  const taken = new Set();
  for (const r of s.running) {
    const a = byTool.get(r.id) ?? (r.taskId ? byTask.get(r.taskId) : undefined);
    if (a) {
      taken.add(a.toolUseId);
      next.push({ ...r, taskId: a.taskId, background: a.background });
    } else if (now - r.started < RUNNING_GRACE_MS) {
      next.push(r); // spawned a beat ago — its task_started hasn't landed in the snapshot yet
    }
    // else: the authoritative set no longer holds it → drop the stale chip
  }
  for (const a of agents) {
    if (taken.has(a.toolUseId)) continue;
    if (next.some((r) => r.id === a.toolUseId || (r.taskId && r.taskId === a.taskId))) continue;
    next.push({
      id: a.toolUseId,
      label: a.label,
      desc: a.desc,
      started: a.started,
      background: a.background,
      taskId: a.taskId,
    });
  }
  return sameRunning(s.running, next) ? s : { ...s, running: next };
}

/** Equivalent iff same length and, position-for-position, equal identity fields. The
 * reconcile rebuilds chip objects, so this content compare (not ref equality) is what lets
 * a no-op snapshot keep the slice reference and skip a repaint.
 * @param {readonly RunningAgent[]} a @param {readonly RunningAgent[]} b @returns {boolean} */
function sameRunning(a, b) {
  if (a.length !== b.length) return false;
  return a.every((x, i) => {
    const y = b[i];
    return (
      x.id === y?.id &&
      x.taskId === y?.taskId &&
      x.background === y?.background &&
      x.stopping === y?.stopping
    );
  });
}

/** A backgrounded worker settled: drop its chip and post a result banner.
 * @param {State} s @param {SdkEvent} m @returns {State} */
function foldTaskNotification(s, m) {
  const chip = s.running.find(
    (r) =>
      (m.tool_use_id != null && r.id === m.tool_use_id) ||
      (m.task_id != null && r.taskId === m.task_id),
  );
  const running = chip ? s.running.filter((r) => r !== chip) : s.running;
  const tail = m.summary ? ` — ${m.summary.slice(0, 160)}` : "";
  const text = `${agentLabel(chip?.label ?? "agent")} ${m.status ?? "done"}${tail}`;
  return { ...s, running, chat: [...s.chat, { kind: "banner", text }] };
}

/** Turn end: fold usage, drop the thinking indicator, clear FOREGROUND chips
 * (background workers outlive the turn), mark idle. Replaces running.js#clearAll
 * — now a pure state transition that can't desync the DOM. @param {State} s @param {SdkEvent} m @returns {State} */
function foldResult(s, m) {
  const u = m.usage ?? {};
  const hasForeground = s.running.some((r) => !r.background);
  const cost = (m.total_cost_usd ?? 0).toFixed(3);
  // Per-turn `result.usage` accumulated into a session ledger. Cache classes
  // usually dwarf raw input/output, so dropping them (as before) under-reported
  // the meter by an order of magnitude — count all four.
  return {
    ...s,
    usage: {
      cost: s.usage.cost + (m.total_cost_usd ?? 0),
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
        detail: `turn ${m.subtype ?? ""} — $${cost}`,
      },
    ],
  };
}

/** @param {State} s @param {SdkEvent} m @returns {State} */
function foldAssistant(s, m) {
  const who = m.subagent_type ?? labelForParent(s, m.parent_tool_use_id) ?? "main";
  let next = who === "main" && !s.busy ? { ...s, busy: true } : s;
  if (who === "main") next = foldMainText(next, m);
  for (const b of m.message?.content ?? []) next = foldBlock(next, b, who);
  return next;
}

/** Main's prose: one chat entry per message, built as the stored chat builds it.
 * @param {State} s @param {SdkEvent} m @returns {State} */
function foldMainText(s, m) {
  const item = chatItem(m);
  if (!item) return s;
  return { ...s, chat: [...s.chat, { kind: "agent", who: "main", text: item.text }] };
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
