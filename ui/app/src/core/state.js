// The project page's state shape (the State typedefs) and its start value. The store (store.js)
// starts from initialState() and folds every server message through reduce() (reducer.js).
// The reducer returns a NEW reference for a changed slice and the SAME one for untouched slices.

/** @typedef {import("../../../lib/types.js").Task} Task */
/** @typedef {import("../../../lib/types.js").Promotion} Promotion */
/** @typedef {import("../../../lib/types.js").Todo} Todo */
/** @typedef {import("../../../lib/types.js").LogEntry} LogEntry */
/** @typedef {import("../../../lib/types.js").FormSpec} FormSpec */
/** @typedef {import("../../../lib/types.js").Question} Question */
/** @typedef {import("../../../lib/types.js").ToolInput} ToolInput */
/** @typedef {import("../../../lib/types.js").ServerMsg} ServerMsg */

/** A chat-column entry, with the place the server stamped (`at`, `seq`, #176); it enters the chat
 * only through chat-entries.js addEntry. Entries are immutable.
 * `cid` is the client turn id of a user turn typed on this page or carried by a history item;
 * `images` are the pictures of a turn typed on this page (they stay on this page only), `files`
 * the names of the files dropped with it (the same).
 * A "board" entry is where board question `taskId` was asked; its card is drawn there from the
 * `tasks` snapshot, `text` keeps the question. A "card" entry is where approval card `id` (of
 * server run `boot`) was asked. A "plan" entry is where the Plan card sits.
 * A banner with `paths` holds full paths the view shortens when it draws it (a denial's target).
 * @typedef {import("../../../lib/types.js").ChatEntry & { images?: string[], files?: string[] }} ChatEntry */

/** A turn typed on this page that the server has not acknowledged (`user_ack`): drawn at the
 * bottom of the chat until its acknowledged entry takes its place.
 * @typedef {{ cid: string, text: string, images?: string[], files?: string[] }} PendingTurn */

/** An interactive card (ask | form | design | permission), settled in place when the user replies
 * or a newer screen replaces it. Server ids repeat after a restart; `key` is unique.
 * @typedef {object} Approval
 * @property {number} id
 * @property {string} key               - `${boot}#${id}#${n}`, stable for the card's life
 * @property {"ask" | "form" | "design" | "permission"} kind
 * @property {string} [agent]
 * @property {string} boot              - the server start the message came from
 * @property {string} replay            - JSON of the whole message (the replay mark)
 * @property {Question[]} [questions]   - kind "ask"
 * @property {FormSpec} [form]          - kind "form"
 * @property {import("../../../lib/types.js").DesignScreen} [design] - kind "design"
 * @property {string} [toolName]        - kind "permission"
 * @property {ToolInput} [toolInput]    - kind "permission"
 * @property {string} [reason]          - kind "permission", when the server gave one
 * @property {readonly import("../../../lib/types.js").PermissionButton[]} [buttons]
 *   - kind "permission": the buttons the server offers; absent (an older server): all three
 * @property {{ note: string, denied?: boolean }} [settled]
 * @property {{ payload: import("../../../lib/types.js").Reply, note: string, denied?: boolean }} [sending]
 *   - clicked, its `reply_result` not yet here; `payload` is the answer sent (#132)
 * @property {{ reason: string, payload: import("../../../lib/types.js").Reply }} [refused]
 *   - the server did not apply the last answer: the card is open again, `payload` is that answer
 */

/** A live sub-agent chip. `started` drives the view's elapsed ticker.
 * @typedef {{ id: string, label: string, desc: string, started: number,
 *   background: boolean, taskId?: string, stopping?: boolean }} RunningAgent */

/** The "thinking…" indicator state (what tool the hive is on right now). `label` is the verb (always
 * shown); `detail` is the full, uncut target (a path, a command, a description), shortened and cut
 * only when drawn; `endCut` marks a detail cut at its end when too long (a shell command or prose); a
 * path is cut at its start, so the file name stays visible.
 * @typedef {{ active: boolean, label: string, detail?: string, endCut?: boolean }} Thinking */

/**
 * @typedef {object} State
 * @property {Task[]} tasks               - replaced wholesale by every `tasks` snapshot
 * @property {Record<string, number>} taskRefusals - per question task id, how many answers the server refused (`task_refused`); a change gives the card its buttons back (#164)
 * @property {Promotion[]} promotions      - replaced wholesale by every `promotions` snapshot
 * @property {string} policy              - replaced by every `policy` snapshot
 * @property {RunningAgent[]} running      - folded from spawn / tool_result / task events
 * @property {Approval[]} approvals        - appended then settled in place; ids repeat after a server restart, `key` is unique
 * @property {ChatEntry[]} chat            - in chat order (server time, then counter); changed only by addEntry, a history snapshot replaces its user and agent entries
 * @property {PendingTurn[]} pendingTurns  - turns typed here that the server has not acknowledged (`user_ack`), oldest first
 * @property {LogEntry[]} activity         - append-only (oldest first; the view prepends)
 * @property {Todo[]} todos                - replaced by each TodoWrite
 * @property {Thinking} thinking
 * @property {{ cost: number, input: number, output: number, cacheCreate: number, cacheRead: number }} usage - `cost` is the whole session's (a resumed one's earlier part too), the tokens are the main session's since this page opened; local SDK-reported estimate, not billing-accurate
 * @property {import("../../../lib/session-usage.js").Counter | null} costCounter - the session's cost counter at the last turn end seen here; null before the first
 * @property {{ open: boolean }} connection
 * @property {{ model: string, status: string, id?: string | null, key?: string, closed?: "stopped" | "replaced" | "gone", contextPct?: number, contextTokens?: number, contextMax?: number, compactHint?: boolean }} session - `id` is the SDK session id and `key` the live session's key, the reconnect/re-attach keys (set by the server's `session` message); `closed` is the reason of a `session_closed` (#156): the page no longer reconnects; `compactHint` shows "good moment to" next to Compact (the hub's `compactHint` message, #243)
 * @property {Record<string, { pct?: number, status?: string, resetsAt?: number }>} rateLimit - claude.ai plan utilization, keyed by window (five_hour | seven_day | …)
 * @property {boolean} busy                - hive MAIN turn in flight (drives the composer button)
 * @property {import("../../../lib/types.js").Autonomous} autonomousMode - the standing Main Goal + ON/OFF flag (header badge)
 * @property {Omit<import("../../../lib/types.js").Pulse, "seen">} pulse - ambient landing sweep; the LED reads this (server owns it, `seen` stays server-side)
 * @property {import("../../../lib/types.js").OwnerRules} ownerRules - this session's owner switches and their lines (#222), replaced by every `ownerRules` snapshot
 * @property {readonly string[]} liveKeys - the keys of the project's live sessions, this one included, from the status stream's `sessionList` (store.js markLiveSessions, #271); empty before its first message
 * @property {readonly LiveRow[]} liveRows - the same sessions with their SDK id and the card each waits on (#327): the Tasks list's reach rule and its waiting lines
 */
/** A live session as the Tasks list reads it (#327): `id` null until the SDK names it; `waiting`
 * the text of a card in its chat (a permission or a form), absent else.
 * @typedef {{ key: string, id: string | null, waiting?: string }} LiveRow */

/** @returns {State} */
export function initialState() {
  return {
    tasks: [],
    taskRefusals: {},
    promotions: [],
    policy: "ask",
    running: [],
    approvals: [],
    chat: [],
    pendingTurns: [],
    activity: [],
    todos: [],
    thinking: { active: false, label: "" },
    usage: { cost: 0, input: 0, output: 0, cacheCreate: 0, cacheRead: 0 },
    costCounter: null,
    connection: { open: false },
    session: { model: "", status: "" },
    rateLimit: {},
    busy: false,
    autonomousMode: {
      active: false,
      goal: "",
      intervalMs: 300000,
      startedAt: null,
      lastCheckAt: null,
      checks: 0,
      status: null,
      report: null,
    },
    pulse: {
      active: false,
      sleeping: false,
      intervalMs: 600000,
      scope: "both",
      startedAt: null,
      lastBeatAt: null,
      nextBeatAt: null,
      beats: 0,
      flatBeats: 0,
      found: 0,
      suppressed: 0,
      lastError: null,
    },
    ownerRules: { findings: false, design: false, lines: [] },
    liveKeys: [],
    liveRows: [],
  };
}
