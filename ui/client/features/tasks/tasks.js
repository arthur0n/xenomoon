// Tasks board — rendered from the store's `tasks` slice (a full server snapshot)
// via the keyed reconciler, so rows keep their handlers and any in-flight fade
// across re-renders. Done tasks self-retire 5s after first seen done; that fade
// is a per-node decoration, never a parallel data model.
import { $, el } from "../../core/dom.js";
import { send } from "../../core/websocket.js";
import { subscribe, getState } from "../../core/store.js";
import { reconcile } from "../../core/reconcile.js";
import { agentColor, agentInitial, agentLabel, agentRole } from "../agents/agents.js";
import { optionLabel } from "../../../lib/question-preset.js";

/** @typedef {import("../../../lib/types.js").Task} Task */

/** @type {Record<string, string>} Status click order. */
const NEXT_STATUS = { pending: "in_progress", in_progress: "done", done: "pending" };
/** @type {Record<string, string>} */
const TICK = { pending: "○", in_progress: "◐", done: "✓" };

const FADE_AFTER = 5000;
const FADE_MS = 420; // must match the .task-row.fading transition

/** ids whose done-fade has finished — hidden until they reappear non-done.
 * Cleared structurally below the moment a (possibly reused) id comes back live,
 * which is what keeps the server's t<n> id reuse from hiding fresh tasks.
 * @type {Set<string>} */
const dismissed = new Set();
/** id -> active retire timer, so re-renders never stack timers.
 * @type {Map<string, ReturnType<typeof setTimeout>>} */
const retiring = new Map();
/** ids whose answer was just submitted and are waiting for orchestrator pickup.
 * @type {Set<string>} */
const pendingAnswers = new Set();

/** @param {string} id @returns {HTMLElement | undefined} */
const findRow = (id) =>
  /** @type {HTMLElement[]} */ (Array.from($("tasks-list").children)).find(
    (r) => r.dataset.key === id,
  );

/** @param {string} id */
function cancelRetire(id) {
  const t = retiring.get(id);
  if (t !== undefined) {
    clearTimeout(t);
    retiring.delete(id);
  }
  findRow(id)?.classList.remove("fading");
}

/** Arm the one-shot fade+hide for a done task: 5s, then a 420ms fade, then drop
 * it from the board (the server keeps it). Guarded to one timer per id.
 * @param {string} id */
function armRetire(id) {
  if (retiring.has(id)) return;
  retiring.set(
    id,
    setTimeout(() => {
      findRow(id)?.classList.add("fading");
      retiring.set(
        id,
        setTimeout(() => {
          retiring.delete(id);
          dismissed.add(id);
          render(getState().tasks);
        }, FADE_MS),
      );
    }, FADE_AFTER),
  );
}

/** @param {string} id @param {string} answer */
function submitAnswer(id, answer) {
  const text = answer.trim();
  if (!text) return;
  send({ type: "task_update", op: "update", id, answer: text });
  pendingAnswers.add(id);
  findRow(id)?.classList.add("answering");
}

/** Inline answer affordance for an async question (mcp__ui__ask): one-click option
 * buttons (if the asker supplied any) plus a free-text box. Built once per row; the
 * answered read-only state is swapped in by updateRow. @param {Task} t @returns {HTMLElement} */
function buildAnswerBox(t) {
  const box = el("div", "task-answer");
  if (t.options?.length) {
    const opts = el("div", "task-answer-options");
    for (const opt of t.options) {
      const label = optionLabel(opt);
      const b = el("button", "btn", label);
      b.onclick = () => {
        submitAnswer(t.id, label);
      };
      // An option's meaning is visible text under its button (#124), never a tooltip.
      const meaning = typeof opt === "string" ? "" : (opt.meaning ?? "");
      if (!meaning) {
        opts.append(b);
        continue;
      }
      const pair = el("div", "task-answer-option");
      pair.append(b, el("div", "task-note", meaning));
      opts.append(pair);
    }
    box.append(opts);
  }
  const row = el("div", "task-answer-row");
  const input = /** @type {HTMLInputElement} */ (document.createElement("input"));
  input.className = "task-answer-input";
  input.type = "text";
  input.placeholder = "Your answer…";
  const send_ = el("button", "btn primary", "Send");
  send_.onclick = () => {
    submitAnswer(t.id, input.value);
  };
  input.onkeydown = (e) => {
    if (/** @type {KeyboardEvent} */ (e).key === "Enter") submitAnswer(t.id, input.value);
  };
  row.append(input, send_);
  box.append(row);
  return box;
}

/** The confirm text for removing a flow task, naming the issue as its title shows it
 * (`#84 · Design · …` → `#84`). @param {Task} t @returns {string} */
export function flowRemoveText(t) {
  const issue = /^#\d+/.exec(t.title)?.[0] ?? `"${t.title}"`;
  return `Remove the flow state of ${issue}? The issue then starts again from zero.`;
}

/** What a click on a row's × does: a flow task asks first and is removed only on accept;
 * every other task is removed at once. The server lets only this browser path remove a flow task.
 * @param {Task} t @param {(text: string) => boolean} ask @param {(msg: object) => void} out */
export function removeClick(t, ask, out) {
  if (t.kind === "flow" && !ask(flowRemoveText(t))) return;
  out({ type: "task_update", op: "remove", id: t.id });
}

/** The task each row shows NOW. The reconciler reuses a row when a server id comes back, so the
 * handlers read this at click time, never the task the row was created for.
 * @type {WeakMap<HTMLElement, Task>} */
const rowTask = new WeakMap();

/** The row's first cell. A flow task has no status toggle (only the tasks tool's op "flow" moves
 * it): an empty slot keeps the three-column grid. Others get the tick that cycles the status.
 * @param {HTMLElement} row @param {boolean} flow @returns {HTMLElement} */
function makeTick(row, flow) {
  if (flow) return el("span", "task-tick-slot");
  const tick = el("button", "task-tick");
  tick.onclick = () => {
    const cur = rowTask.get(row);
    if (!cur || cur.kind === "flow") return;
    send({
      type: "task_update",
      op: "update",
      id: cur.id,
      status: NEXT_STATUS[row.dataset.status ?? "pending"],
    });
  };
  return tick;
}

/** @param {Task} t @returns {HTMLElement} */
export function createRow(t) {
  const row = el("div", "task-row");
  rowTask.set(row, t);
  const tick = makeTick(row, t.kind === "flow");
  const body = el("div", "task-body");
  const titleRow = el("div", "task-title-row");
  titleRow.append(el("span", "owner-chip"), el("span", "task-title"));
  body.append(titleRow, el("div", "task-note"));
  // A question carries its own inline answer UI; ordinary tasks don't.
  if (t.kind === "question") body.append(buildAnswerBox(t));
  const remove = el("button", "task-remove", "×");
  remove.title = "remove task";
  remove.onclick = () => {
    removeClick(rowTask.get(row) ?? t, (text) => window.confirm(text), send);
  };
  row.append(tick, body, remove);
  updateRow(row, t);
  return row;
}

/** Stamp the owner chip. An agent-owned task that knows its creator names the
 * Xenomoon that owns it — a filled sigil (the agent's initial) plus its role,
 * tinted by that agent's identity color and echoed as a left accent on the row,
 * so the board tracks the same agent by the same hue the running strip and
 * activity log use. User-owned tasks read "You"; legacy agent tasks with no
 * recorded creator fall back to a plain "Agent" stamp.
 * @param {HTMLElement} row @param {HTMLElement} chip @param {Task} t */
function updateOwnerChip(row, chip, t) {
  const agent = t.owner === "agent" ? t.agent : undefined;
  chip.replaceChildren();
  if (t.kind === "flow") {
    // One issue's flow state, not anyone's to-do: a plain "Flow" stamp, no sigil.
    row.style.removeProperty("--agent-color");
    chip.className = "owner-chip owner-flow";
    chip.title = "";
    chip.append(el("span", "owner-label", "Flow"));
  } else if (t.owner === "agent") {
    // Always a stamped tag (sigil + label). A known creator names its Xenomoon —
    // role, identity color, and a matching row accent. An unattributed agent task
    // (e.g. a legacy entry) gets a generic "Agent" stamp in the default accent.
    row.classList.toggle("identified", Boolean(agent));
    if (agent) row.style.setProperty("--agent-color", agentColor(agent));
    else row.style.removeProperty("--agent-color");
    chip.className = agent ? "owner-chip owner-agent identified" : "owner-chip owner-agent";
    chip.title = agent ? agentLabel(agent) : "";
    chip.append(
      el("span", "owner-sigil", agent ? agentInitial(agent) : "A"),
      el("span", "owner-label", agent ? agentRole(agent) : "Agent"),
    );
  } else {
    row.style.removeProperty("--agent-color");
    chip.className = "owner-chip owner-user";
    chip.title = "";
    // The session objective is the human's standing ask — stamped as such, not as a to-do.
    chip.append(el("span", "owner-label", t.kind === "objective" ? "Objective" : "You"));
  }
}

/** A flow row's approved Design slices, in order of n, inside the row: one read-only line each
 * (only the tasks tool marks a slice). Redrawn whole on every update so no stale line stays. The
 * list is made on the first slices; a row without them has none, or an emptied hidden one.
 * @param {HTMLElement} row @param {Task} t */
function drawSlices(row, t) {
  const slices = t.kind === "flow" ? t.flow?.design?.slices : undefined;
  let list = /** @type {HTMLElement | null} */ (row.querySelector(".task-slices"));
  if (!slices?.length) {
    if (list) {
      list.replaceChildren();
      list.style.display = "none";
    }
    return;
  }
  if (!list) {
    list = el("ul", "task-slices");
    row.querySelector(".task-body")?.append(list);
  }
  list.style.display = "";
  list.replaceChildren(
    ...[...slices]
      .sort((a, b) => a.n - b.n)
      .map((s) => {
        const line = el("li", `task-slice ${s.done ? "slice-done" : "slice-open"}`);
        line.title = `Slice ${s.n}: ${s.done ? "finished" : "open"}`;
        line.append(
          el("span", "task-slice-mark", s.done ? "✓" : "○"),
          el("span", "task-slice-n", `${s.n}.`),
          el("span", "task-slice-title", s.title),
        );
        return line;
      }),
  );
}

/** @param {HTMLElement} row @param {Task} t */
export function updateRow(row, t) {
  row.classList.remove(
    "status-pending",
    "status-in_progress",
    "status-done",
    "owner-agent",
    "owner-user",
    "identified",
  );
  rowTask.set(row, t);
  // A reused id may change kind: swap the first cell between the tick and the flow slot.
  const first = /** @type {HTMLElement | null} */ (row.firstElementChild);
  const isFlow = t.kind === "flow";
  if (first && first.classList.contains("task-tick-slot") !== isFlow)
    first.replaceWith(makeTick(row, isFlow));
  const prevStatus = row.dataset.status;
  row.classList.add(`status-${t.status}`, `owner-${t.owner}`);
  row.classList.toggle("kind-objective", t.kind === "objective");
  row.classList.toggle("kind-flow", t.kind === "flow");
  row.dataset.status = t.status;
  const tick = /** @type {HTMLElement | null} */ (row.querySelector(".task-tick"));
  if (tick) {
    tick.textContent = TICK[t.status] ?? "○";
    tick.setAttribute("title", `mark ${NEXT_STATUS[t.status] ?? "pending"}`);
    // Struck-done: when a task FIRST flips to done (not on load or re-render),
    // the tick stamps in like a punch hitting the billet. Restart via reflow so
    // a toggled-back-and-done task replays it.
    if (t.status === "done" && prevStatus && prevStatus !== "done") {
      tick.classList.remove("struck");
      void tick.offsetWidth;
      tick.classList.add("struck");
    }
  }
  const chip = /** @type {HTMLElement | null} */ (row.querySelector(".owner-chip"));
  if (chip) updateOwnerChip(row, chip, t);
  const title = row.querySelector(".task-title");
  if (title) title.textContent = t.title;
  const note = /** @type {HTMLElement | null} */ (row.querySelector(".task-note"));
  if (note) {
    note.textContent = t.note ?? "";
    note.style.display = t.note ? "" : "none";
  }
  drawSlices(row, t);
  // Once a question is answered, swap its input for the read-only answer — guarded
  // so an unanswered question's in-progress typing survives unrelated re-renders.
  const answerBox = /** @type {HTMLElement | null} */ (row.querySelector(".task-answer"));
  if (answerBox && t.kind === "question" && t.answer && answerBox.dataset.answered !== "1") {
    answerBox.dataset.answered = "1";
    answerBox.replaceChildren(el("div", "task-answer-done", `✓ ${t.answer}`));
  }
  // Server confirmed the answer — clear the in-flight spinner.
  if (pendingAnswers.has(t.id) && (t.answer || t.status === "done")) {
    pendingAnswers.delete(t.id);
    row.classList.remove("answering");
  }
}

/** @param {readonly Task[]} tasks */
function render(tasks) {
  // A non-done task is live again — clear any stale dismissal/countdown so a
  // reused id (server reuses t<n> after pruning) or a toggled-back task paints.
  for (const t of tasks) {
    if (t.status !== "done") {
      dismissed.delete(t.id);
      cancelRetire(t.id);
    }
  }
  // The objective is pinned first — the aim reads before the work (stable sort keeps the rest).
  const visible = tasks
    .filter((t) => !dismissed.has(t.id))
    .sort((a, b) => Number(b.kind === "objective") - Number(a.kind === "objective"));
  reconcile($("tasks-list"), visible, { key: (t) => t.id, create: createRow, update: updateRow });
  // Live (not-done) count rides on the Tasks section badge; empty placeholder
  // shows when the board has nothing at all.
  $("tasks-badge").textContent = String(visible.filter((t) => t.status !== "done").length);
  $("tasks-empty").style.display = visible.length ? "none" : "";
  for (const t of visible) if (t.status === "done") armRetire(t.id);
}

export function initTasks() {
  subscribe("tasks", render);
}
