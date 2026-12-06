// Questions & approvals. The interactive card lives IN THE CHAT (where the
// user is looking); the right panel keeps a mini indicator. Both settle
// together. The typed-form variant (mcp__ui__form) lives in ./form.js and
// reuses admitCard / registerPending / settle from here.
import { $, el } from "../../core/dom.js";
import { send } from "../../core/websocket.js";
import { paint, agentLabel } from "../agents/agents.js";
import { VERB_KIND, shorten, stripEnvPrefix } from "../activity/activity-log.js";

/** A colored chip naming the agent that raised a card (omitted for the main
 * loop). Lets concurrent approvals from different agents be told apart.
 * @param {string} [agent] @returns {HTMLElement | null} */
export function agentChip(agent) {
  return agent && agent !== "main"
    ? paint(el("span", "card-agent", agentLabel(agent)), agent)
    : null;
}

/** `replay`: the JSON of the whole message the card was drawn from (it carries the server's
 * `boot` mark), so a replay of the same request can be told apart from a new request under the
 * same id (server ids restart from 1 after a restart). `boot`: that message's `boot`, sent back
 * with the reply.
 * @type {Map<number, { chatCard: HTMLElement, panelCard: HTMLElement, replay: string, boot?: string }>} */
const pendingCards = new Map(); // id -> { chatCard, panelCard, replay, boot }

const updateBadges = () => {
  const n = pendingCards.size;
  $("approvals-badge").textContent = String(n);
  $("pill-badge").textContent = String(n);
  $("approvals-pill").style.display = n ? "" : "none";
  $("approvals-empty").style.display = n ? "none" : "";
};

/** The reconnect rule every card follows (permission, ask, form, design). A reconnect replays
 * every pending request with its id: when the card for `m.id` is still on screen and was drawn
 * from this exact message, it stays (with whatever was ticked or typed) and nothing is drawn.
 * The same id with a different message (another `boot` after a server restart, or other content)
 * is a new request: the old card is closed without a reply, so an answer can only be given on
 * what the server is waiting for. Returns true when the caller must draw the card.
 * @param {{ id: number }} m */
export function admitCard(m) {
  const p = pendingCards.get(m.id);
  if (!p) return true;
  if (p.replay === JSON.stringify(m)) return false;
  settle(m.id, "Replaced by a newer screen");
  return true;
}

/** @param {{ id: number, boot?: string }} m - the message the card was drawn from
 * @param {HTMLElement} chatCard @param {HTMLElement} panelCard */
export function registerPending(m, chatCard, panelCard) {
  pendingCards.set(m.id, { chatCard, panelCard, replay: JSON.stringify(m), boot: m.boot });
  $("chat-inner").append(chatCard);
  $("approvals-list").append(panelCard);
  updateBadges();
}

/** The one way a card answers the server: the reply carries the `boot` of the card it answers,
 * so after a server restart an answer queued on an old card cannot resolve a new request that
 * reuses its id (the server matches id AND boot). Call before `settle`; a card no longer pending
 * sends nothing.
 * @param {number} id @param {import("../../../lib/types.js").Reply} payload */
export function reply(id, payload) {
  const p = pendingCards.get(id);
  if (!p) return;
  send({ type: "reply", id, boot: p.boot ?? "", payload });
}

/** @param {number} id @param {string} note @param {boolean} [denied] */
export function settle(id, note, denied) {
  const p = pendingCards.get(id);
  if (!p) return;
  pendingCards.delete(id);
  p.panelCard.remove();
  p.chatCard.classList.add("resolved");
  const resolved = /** @type {HTMLElement | null} */ (
    p.chatCard.querySelector(".approval-resolved")
  );
  if (resolved) {
    resolved.textContent = note;
    if (denied) resolved.style.color = "var(--red)";
  }
  p.chatCard.querySelectorAll("button, input, textarea").forEach((n) => {
    /** @type {HTMLButtonElement} */ (n).disabled = true;
  });
  updateBadges();
}

/** @param {import("../../../lib/types.js").ToolInput} [input] @returns {string} */
const permissionCmd = (input) =>
  shorten(
    input?.command
      ? stripEnvPrefix(input.command)
      : (input?.file_path ?? JSON.stringify(input ?? {}).slice(0, 200)),
  );

/** @param {Extract<import("../../../lib/types.js").ServerMsg, { type: "permission" }>} m */
export function renderPermission(m) {
  if (!admitCard(m)) return;
  const kind = VERB_KIND[m.toolName] ?? "task";
  /** @param {import("../../../lib/types.js").Reply} payload @param {string} note @param {boolean} [denied] */
  const act = (payload, note, denied) => () => {
    reply(m.id, payload);
    settle(m.id, note, denied);
  };
  const mkActions = () => {
    const actions = el("div", "approval-actions");
    /** @param {string} label @param {string} cls @param {import("../../../lib/types.js").Reply} payload @param {string} note @param {boolean} [denied] */
    const mk = (label, cls, payload, note, denied) => {
      const b = el("button", `btn ${cls}`, label);
      b.onclick = act(payload, note, denied);
      return b;
    };
    actions.append(
      mk("Allow once", "primary", { allow: true }, "✓ Approved — running"),
      mk("Always", "", { allow: true, always: true }, "✓ Approved for this session"),
      mk("Deny", "ghost", { allow: false }, "✕ Denied — not run", true),
    );
    return actions;
  };
  const mkCmd = () => {
    const cmd = el("div", "cmd");
    cmd.append(el("span", "prompt", "$ "), permissionCmd(m.input));
    return cmd;
  };
  /** WHY this is being asked. The gate classifies every consequential thing one command does — a
   * metered API call, a push, a lockfile change — and without this the card showed the command
   * alone, so approving a spend looked identical to approving anything else. */
  const mkReason = () => (m.reason ? [el("div", "approval-reason", m.reason)] : []);

  // Inline chat card (interactive, primary)
  const chatCard = el("div", "card approval");
  const head = el("div", "card-head");
  const headChip = agentChip(m.agent);
  if (headChip) head.append(headChip, " ");
  head.append(el("span", `verb-pill verb-${kind}`, m.toolName), ` waiting for your approval`);
  const body = el("div", "approval-body");
  body.append(mkCmd(), ...mkReason(), mkActions());
  chatCard.append(head, body, el("div", "approval-resolved"));

  // Panel mini (interactive too — both resolve together)
  const panelCard = el("div", "approval-mini");
  const row = el("div", "approval-mini-row");
  const rowChip = agentChip(m.agent);
  if (rowChip) row.append(rowChip, " ");
  row.append(el("span", `verb-pill verb-${kind}`, m.toolName));
  panelCard.append(row, mkCmd(), ...mkReason(), mkActions());

  registerPending(m, chatCard, panelCard);
}

/** @param {Extract<import("../../../lib/types.js").ServerMsg, { type: "ask" }>} m */
export function renderAsk(m) {
  if (!admitCard(m)) return;
  const questions = m.input?.questions ?? [];
  const picked = questions.map(() => /** @type {Set<string>} */ (new Set()));

  // Inline chat card holds the form (selection state lives in one place)
  const chatCard = el("div", "card approval");
  const head = el("div", "card-head");
  const headChip = agentChip(m.agent);
  if (headChip) head.append(headChip, " ");
  head.append("Question for you");
  const body = el("div", "approval-body");
  questions.forEach((q, qi) => {
    body.append(el("div", "approval-mini-row", q.question));
    (q.options ?? []).forEach((opt) => {
      const label = typeof opt === "string" ? opt : opt.label;
      const b = el("button", "btn", label);
      if (typeof opt === "object" && opt.description) b.title = opt.description;
      b.dataset.q = String(qi);
      b.onclick = () => {
        if (q.multiSelect) {
          b.classList.toggle("primary");
          const set = picked[qi];
          if (set?.has(label)) set.delete(label);
          else set?.add(label);
        } else {
          body.querySelectorAll(`[data-q="${qi}"]`).forEach((x) => {
            x.classList.remove("primary");
          });
          b.classList.add("primary");
          picked[qi] = new Set([label]);
        }
      };
      body.append(b);
    });
    const custom = document.createElement("input");
    custom.type = "text";
    custom.placeholder = "or type your own answer…";
    custom.className = "cmd";
    custom.dataset.custom = String(qi);
    body.append(custom);
  });
  const actions = el("div", "approval-actions");
  const submit = el("button", "btn primary", "Answer");
  submit.onclick = () => {
    /** @type {Record<string, string>} */
    const answers = {};
    questions.forEach((q, qi) => {
      const customEl = /** @type {HTMLInputElement | null} */ (
        body.querySelector(`[data-custom="${qi}"]`)
      );
      const custom = customEl?.value.trim() ?? "";
      answers[q.question] = custom || [...(picked[qi] ?? [])].join(", ") || "";
    });
    reply(m.id, { answers });
    settle(m.id, "✓ Answered");
  };
  actions.append(submit);
  body.append(actions);
  chatCard.append(head, body, el("div", "approval-resolved"));

  // Panel mini: passive pointer to the chat card
  const panelCard = el("div", "approval-mini");
  const miniRow = el("div", "approval-mini-row");
  const rowChip = agentChip(m.agent);
  if (rowChip) miniRow.append(rowChip, " ");
  miniRow.append(`❓ ${questions[0]?.question?.slice(0, 60) ?? "question"}`);
  panelCard.append(miniRow);
  const jump = el("button", "btn", "Answer in chat →");
  jump.onclick = () => {
    chatCard.scrollIntoView({ behavior: "smooth", block: "center" });
  };
  panelCard.append(jump);

  registerPending(m, chatCard, panelCard);
}

/** Topbar pill jumps to the oldest pending card in the chat. */
export function initApprovalsPill() {
  $("approvals-pill").onclick = () => {
    const first = pendingCards.values().next().value;
    if (first) first.chatCard.scrollIntoView({ behavior: "smooth", block: "center" });
  };
}
