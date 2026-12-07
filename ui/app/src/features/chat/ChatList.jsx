// The chat column of the old page (chat.js:94-144): every `chat` entry as a `Message`, the thinking
// row always last, inside `div.chat-scroll#chat-scroll > div.chat-inner#chat-inner`. After each
// commit the view scrolls to the bottom as chat.js did (`shouldScrollAfter`); "near the bottom" is
// measured against the content height before the update, kept from the last commit and each scroll.
import { useLayoutEffect, useRef } from "react";
import { useStore } from "../../core/store.js";
import Message from "./Message.jsx";
import Thinking from "./Thinking.jsx";
import { chatKey, shouldScrollAfter, shouldStickToBottom } from "./chat-view.js";

/** @typedef {import("./chat-view.js").ChatEntry} ChatEntry */

export default function ChatList() {
  const chat = useStore((s) => s.chat);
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
  }, [chat, thinking.active]);

  const onScroll = () => {
    if (boxRef.current) heightBefore.current = boxRef.current.scrollHeight;
  };

  return (
    <div className="chat-scroll" id="chat-scroll" ref={boxRef} onScroll={onScroll}>
      <div className="chat-inner" id="chat-inner">
        {chat.map((entry, i) => (
          <Message key={chatKey(entry, i)} entry={entry} />
        ))}
        <Thinking thinking={thinking} />
      </div>
    </div>
  );
}
