// The chat column of the project page: `chat` entries, approval cards, board question cards and the
// Plan card (`chatRows`), then the open board questions with no place yet (`boardAskTail`), the
// thinking row last, in `div.chat-scroll#chat-scroll > div.chat-inner#chat-inner`.
// After each commit the view scrolls by `shouldScrollAfter`; an approval card or a tail board card
// arriving never scrolls, it only refreshes the "near the bottom" height. A board card's place is a
// chat entry, so it scrolls like a message.
import { useLayoutEffect, useRef, useState } from "react";
import { useStore } from "../../core/store.js";
import ApprovalCard from "../approvals/ApprovalCard.jsx";
import BoardAskCard from "../approvals/BoardAskCard.jsx";
import { boardAskTail } from "../approvals/card-rules.js";
import TodoCard from "../tasks/TodoCard.jsx";
import Message from "./Message.jsx";
import Thinking from "./Thinking.jsx";
import {
  boardKey,
  chatRows,
  nextPlan,
  shouldScrollAfter,
  shouldStickToBottom,
} from "./chat-view.js";

/** @typedef {import("./chat-view.js").ChatEntry} ChatEntry */
/** @typedef {import("./chat-view.js").Todo} Todo */
/** @typedef {import("./chat-view.js").Plan} Plan */

/** @param {{ send: (msg: object) => void }} props - the socket send the cards answer through */
export default function ChatList({ send }) {
  const chat = useStore((s) => s.chat);
  const approvals = useStore((s) => s.approvals);
  const thinking = useStore((s) => s.thinking);
  const todos = useStore((s) => s.todos);
  const tasks = useStore((s) => s.tasks);
  const [plan, setPlan] = useState(/** @type {Plan | null} */ (null));
  // A guarded set during render (React re-renders this component before its children); the rule is
  // nextPlan. Unchanged inputs return the same plan, so no set, no loop, StrictMode-safe.
  const next = nextPlan(plan, todos, chat.length);
  if (next !== plan) setPlan(next);
  const boxRef = useRef(/** @type {HTMLDivElement | null} */ (null));
  const drawn = useRef(/** @type {readonly ChatEntry[]} */ ([]));
  const wasThinking = useRef(false);
  const shownTodos = useRef(/** @type {readonly Todo[] | null} */ (null));
  const heightBefore = useRef(0);
  // The ids drawn at the tail on this page: answered there, a card stays (boardAskTail `held`).
  const tailHeld = useRef(/** @type {readonly string[]} */ ([]));
  const tail = boardAskTail(tasks, chat, tailHeld.current);

  // Layout effect: runs after the DOM has the new rows and before the browser paints.
  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const nearBottom = shouldStickToBottom({
      scrollTop: box.scrollTop,
      scrollHeight: heightBefore.current,
      clientHeight: box.clientHeight,
    });
    const thinkingAppeared = thinking.active && !wasThinking.current;
    const todosChanged = plan !== null && plan.todos !== shownTodos.current;
    const update = { drawn: drawn.current, chat, nearBottom, thinkingAppeared, todosChanged };
    if (shouldScrollAfter(update)) box.scrollTop = box.scrollHeight;
    drawn.current = chat;
    wasThinking.current = thinking.active;
    shownTodos.current = plan?.todos ?? null;
    heightBefore.current = box.scrollHeight;
    tailHeld.current = tail.map((t) => t.id);
  }, [chat, approvals, thinking.active, plan, tasks]);

  // One list, so a tail card whose ask_card lands moves into the timeline under the same key.
  /** @type {import("./chat-view.js").ChatRow[]} */
  const rows = [
    ...chatRows(chat, approvals, plan ?? undefined),
    ...tail.map((t) => ({
      type: /** @type {const} */ ("board"),
      key: boardKey(t.id),
      taskId: t.id,
    })),
  ];

  const onScroll = () => {
    if (boxRef.current) heightBefore.current = boxRef.current.scrollHeight;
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
            plan && <TodoCard key={row.key} todos={plan.todos} />
          ),
        )}
        <Thinking thinking={thinking} />
      </div>
    </div>
  );
}

/** A board card row: the live question task, or nothing once the task left the board.
 * @param {{ task: import("../../../../lib/types.js").Task | undefined, send: (msg: object) => void }} props */
function BoardTaskCard({ task, send }) {
  const refusals = useStore((s) => (task ? (s.taskRefusals[task.id] ?? 0) : 0));
  return task?.kind === "question" ? (
    <BoardAskCard task={task} send={send} refusals={refusals} />
  ) : null;
}
