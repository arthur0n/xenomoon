// The chat column of the old page (chat.js:94-144): `chat` entries and approval cards (`chatRows`),
// the thinking row last, in `div.chat-scroll#chat-scroll > div.chat-inner#chat-inner`. After each
// commit the view scrolls as chat.js did (`shouldScrollAfter`); a card arriving never scrolls
// (approvals.js registerPending), it only refreshes the height "near the bottom" is measured from.
import { useLayoutEffect, useRef } from "react";
import { useStore } from "../../core/store.js";
import ApprovalCard from "../approvals/ApprovalCard.jsx";
import Message from "./Message.jsx";
import Thinking from "./Thinking.jsx";
import { chatRows, shouldScrollAfter, shouldStickToBottom } from "./chat-view.js";

/** @typedef {import("./chat-view.js").ChatEntry} ChatEntry */

/** @param {{ send: (msg: object) => void }} props - the socket send the cards answer through */
export default function ChatList({ send }) {
  const chat = useStore((s) => s.chat);
  const approvals = useStore((s) => s.approvals);
  const thinking = useStore((s) => s.thinking);
  const boxRef = useRef(/** @type {HTMLDivElement | null} */ (null));
  const drawn = useRef(/** @type {readonly ChatEntry[]} */ ([]));
  const wasThinking = useRef(false);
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
    if (shouldScrollAfter({ drawn: drawn.current, chat, nearBottom, thinkingAppeared })) {
      box.scrollTop = box.scrollHeight;
    }
    drawn.current = chat;
    wasThinking.current = thinking.active;
    heightBefore.current = box.scrollHeight;
  }, [chat, approvals, thinking.active]);

  const onScroll = () => {
    if (boxRef.current) heightBefore.current = boxRef.current.scrollHeight;
  };

  return (
    <div className="chat-scroll" id="chat-scroll" ref={boxRef} onScroll={onScroll}>
      <div className="chat-inner" id="chat-inner">
        {chatRows(chat, approvals).map((row) =>
          row.type === "entry" ? (
            <Message key={row.key} entry={row.entry} />
          ) : (
            <ApprovalCard key={row.key} approval={row.approval} send={send} />
          ),
        )}
        <Thinking thinking={thinking} />
      </div>
    </div>
  );
}
