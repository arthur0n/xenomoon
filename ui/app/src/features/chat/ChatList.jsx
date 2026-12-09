// The chat column of the project page: `chat` entries, approval cards and the Plan card
// (`chatRows`), the thinking row last, in `div.chat-scroll#chat-scroll > div.chat-inner#chat-inner`.
// After each commit the view scrolls by `shouldScrollAfter`; a card arriving
// never scrolls, it only refreshes the "near the bottom" height.
import { useLayoutEffect, useRef, useState } from "react";
import { useStore } from "../../core/store.js";
import ApprovalCard from "../approvals/ApprovalCard.jsx";
import BoardAskCard from "../approvals/BoardAskCard.jsx";
import { boardAskCards, boardAskSeen } from "../approvals/card-rules.js";
import TodoCard from "../tasks/TodoCard.jsx";
import Message from "./Message.jsx";
import Thinking from "./Thinking.jsx";
import { chatRows, nextPlan, shouldScrollAfter, shouldStickToBottom } from "./chat-view.js";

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
  // Board ask cards (#151) come from the `tasks` snapshot; the ids drawn on this page are kept so
  // an answered card stays, settled. Same guarded set as the plan: unchanged → same array.
  const [seen, setSeen] = useState(/** @type {readonly string[]} */ ([]));
  const nextSeen = boardAskSeen(seen, tasks);
  if (nextSeen !== seen) setSeen(nextSeen);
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
  }, [chat, approvals, thinking.active, plan, seen]);

  const onScroll = () => {
    if (boxRef.current) heightBefore.current = boxRef.current.scrollHeight;
  };

  return (
    <div className="chat-scroll" id="chat-scroll" ref={boxRef} onScroll={onScroll}>
      <div className="chat-inner" id="chat-inner">
        {chatRows(chat, approvals, plan ?? undefined).map((row) =>
          row.type === "entry" ? (
            <Message key={row.key} entry={row.entry} />
          ) : row.type === "card" ? (
            <ApprovalCard key={row.key} approval={row.approval} send={send} />
          ) : (
            plan && <TodoCard key={row.key} todos={plan.todos} />
          ),
        )}
        {boardAskCards(tasks, seen).map((t) => (
          <BoardAskCard key={`board:${t.id}`} task={t} send={send} />
        ))}
        <Thinking thinking={thinking} />
      </div>
    </div>
  );
}
