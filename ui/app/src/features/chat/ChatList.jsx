// The chat column of the project page: the chat entries in their place (`chatRows`: messages,
// approval cards, board question cards, the Plan card), then the turns typed here that are still
// pending, the thinking row last, in `div.chat-scroll#chat-scroll > div.chat-inner#chat-inner`.
// After each commit the view scrolls by `shouldScrollAfter`: only a new last row, when the reader
// was near the bottom (#176); a change higher up keeps the reader's place. A new row after an open
// card scrolls only until the card's top is at the top, and that place counts as the bottom (#287).
import { useLayoutEffect, useRef, useState } from "react";
import { useStore } from "../../core/store.js";
import ApprovalCard from "../approvals/ApprovalCard.jsx";
import BoardAskCard from "../approvals/BoardAskCard.jsx";
import TodoCard from "../tasks/TodoCard.jsx";
import Message from "./Message.jsx";
import Thinking from "./Thinking.jsx";
import {
  cardMark,
  cardToKeep,
  chatRows,
  holdAfterScroll,
  nextScroll,
  planTodos,
  shouldStickToBottom,
} from "./chat-view.js";

/** @typedef {import("./chat-view.js").Todo} Todo */

/** @param {{ send: (msg: object) => void }} props - the socket send the cards answer through */
export default function ChatList({ send }) {
  const chat = useStore((s) => s.chat);
  const approvals = useStore((s) => s.approvals);
  const pending = useStore((s) => s.pendingTurns);
  const thinking = useStore((s) => s.thinking);
  const todos = useStore((s) => s.todos);
  const tasks = useStore((s) => s.tasks);
  const [shown, setShown] = useState(/** @type {readonly Todo[]} */ ([]));
  // A guarded set during render (React re-renders this component before its children); the rule is
  // planTodos. Unchanged inputs return the same list, so no set, no loop, StrictMode-safe.
  const plan = planTodos(shown, todos);
  if (plan !== shown) setShown(plan);
  const boxRef = useRef(/** @type {HTMLDivElement | null} */ (null));
  const drawn = useRef(/** @type {readonly string[]} */ ([]));
  const wasThinking = useRef(false);
  const heightBefore = useRef(0);
  // Where the view stopped at an open card (#287); that place counts as the bottom.
  const heldAtCard = useRef(/** @type {number | null} */ (null));
  const rows = chatRows(chat, approvals, pending);

  // Layout effect: runs after the DOM has the new rows and before the browser paints.
  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const { scrollTop, clientHeight } = box;
    const nearBottom = shouldStickToBottom({ scrollTop, scrollHeight: heightBefore.current, clientHeight }); // prettier-ignore
    const thinkingAppeared = thinking.active && !wasThinking.current;
    const held = heldAtCard.current;
    const update = { drawn: drawn.current, rows, nearBottom, thinkingAppeared, scrollTop, heldAtCard: held }; // prettier-ignore
    const keep = cardToKeep({ chat, approvals, pending, tasks });
    const card = keep ? measureCard(box, keep) : null;
    const next = nextScroll({ update, card, scrollHeight: box.scrollHeight, clientHeight });
    if (next.top !== null) box.scrollTop = next.top;
    heldAtCard.current = next.held;
    drawn.current = rows.map((r) => r.key);
    wasThinking.current = thinking.active;
    heightBefore.current = box.scrollHeight;
  }, [chat, approvals, pending, thinking.active, plan, tasks]);

  const onScroll = () => {
    const box = boxRef.current;
    if (!box) return;
    heightBefore.current = box.scrollHeight;
    heldAtCard.current = holdAfterScroll(heldAtCard.current, box.scrollTop);
  };

  return (
    <div className="chat-scroll" id="chat-scroll" ref={boxRef} onScroll={onScroll}>
      <div className="chat-inner" id="chat-inner">
        {rows.map((row) =>
          row.type === "entry" ? (
            <Message key={row.key} entry={row.entry} />
          ) : row.type === "card" ? (
            <ApprovalCard key={row.key} approval={row.approval} send={send} />
          ) : row.type === "board" ? (
            <BoardTaskCard
              key={row.key}
              task={tasks.find((t) => t.id === row.taskId)}
              send={send}
            />
          ) : (
            <PlanRow key={row.key} todos={plan} />
          ),
        )}
        <Thinking thinking={thinking} />
      </div>
    </div>
  );
}

/** The top of the card element of row `key` and the box's top, on screen (#287); null when the
 * card draws nothing here (a board card whose task left), so nothing is held.
 * @param {HTMLElement} box @param {string} key @returns {{ top: number, boxTop: number } | null} */
function measureCard(box, key) {
  const mark = cardMark(key);
  const value = mark?.value.replace(/["\\]/g, "\\$&");
  const el = mark ? box.querySelector(`[${mark.attr}="${value}"]`) : null;
  if (!el) return null;
  return { top: el.getBoundingClientRect().top, boxTop: box.getBoundingClientRect().top };
}

/** The Plan card row: the page's one current list (a TodoWrite or a history's plan entry, the
 * latest received); nothing while it is empty. @param {{ todos: readonly Todo[] }} props */
function PlanRow({ todos }) {
  return todos.length > 0 ? <TodoCard todos={todos} /> : null;
}

/** A board card row: the live question task, or nothing once the task left the board.
 * @param {{ task: import("../../../../lib/types.js").Task | undefined, send: (msg: object) => void }} props */
function BoardTaskCard({ task, send }) {
  const refusals = useStore((s) => (task ? (s.taskRefusals[task.id] ?? 0) : 0));
  return task?.kind === "question" ? (
    <BoardAskCard task={task} send={send} refusals={refusals} />
  ) : null;
}
