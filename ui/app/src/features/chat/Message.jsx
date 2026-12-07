// One chat entry with the old page's structure and classes (chat.js:46-86): a user turn
// (`div.msg-user`, attached images then text), an agent message (`div.msg-agent`: who, copy button,
// markdown body) or a session banner (`div.session-banner`).
import { useEffect, useState } from "react";
import AgentAvatar from "../../components/AgentAvatar.jsx";
import Markdown from "../../components/Markdown.jsx";
import { agentHead } from "./chat-view.js";

/** @typedef {import("./chat-view.js").ChatEntry} ChatEntry */

/** @type {Record<"idle" | "copied" | "failed", string>} */
const COPY_TEXT = { idle: "⧉", copied: "✓", failed: "✕" };

/** The copy button: copies `text`, shows ✓ for 1.2 s, or ✕ when the clipboard refuses (chat.js:50-64).
 * @param {{ text: string }} props */
function CopyButton({ text }) {
  const [state, setState] = useState(/** @type {keyof typeof COPY_TEXT} */ ("idle"));
  useEffect(() => {
    if (state !== "copied") return undefined;
    const timer = setTimeout(() => {
      setState("idle");
    }, 1200);
    return () => {
      clearTimeout(timer);
    };
  }, [state]);
  const copy = () => {
    void navigator.clipboard.writeText(text).then(
      () => {
        setState("copied");
      },
      () => {
        setState("failed");
      },
    );
  };
  return (
    <button className="copy-btn" title="Copy message" onClick={copy}>
      {COPY_TEXT[state]}
    </button>
  );
}

/** @param {{ entry: ChatEntry }} props */
export default function Message({ entry }) {
  if (entry.kind === "user") {
    return (
      <div className="msg-user">
        {(entry.images ?? []).map((src, i) => (
          // an entry's images never change, so the position is a stable key
          <img key={String(i)} className="msg-image" src={src} alt="attached image" />
        ))}
        {entry.text || null}
      </div>
    );
  }
  if (entry.kind === "banner") return <div className="session-banner">{entry.text}</div>;
  const { agent, label } = agentHead(entry);
  return (
    <div className="msg-agent">
      <span className="who">
        <AgentAvatar agent={agent} />
        {` ${label}`}
      </span>
      {/* keyed by the text: a new text mounts a fresh button, so the old feedback, its timer and a
          late clipboard result of the old text die with the old one */}
      <CopyButton key={entry.text} text={entry.text} />
      <Markdown className="body" text={entry.text} />
    </div>
  );
}
