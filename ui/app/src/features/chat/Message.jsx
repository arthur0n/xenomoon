// One chat entry: a user turn
// (`div.msg-user`, attached images, dropped file names, then text), an agent message (`div.msg-agent`: who, copy button,
// markdown body) or a session banner (`div.session-banner`).
import { useEffect, useState } from "react";
import AgentAvatar from "../../components/AgentAvatar.jsx";
import Markdown from "../../components/Markdown.jsx";
import { usePathFolders } from "../../core/project-info.js";
import { shortenPath } from "../../core/paths.js";
import { agentHead } from "./chat-view.js";

/** @typedef {import("./chat-view.js").MessageEntry} ChatEntry */

/** @type {Record<"idle" | "copied" | "failed", string>} */
const COPY_TEXT = { idle: "⧉", copied: "✓", failed: "✕" };

/** The copy button: copies `text`, shows ✓ for 1.2 s, or ✕ when the clipboard refuses.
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

/** A session banner; one with `paths` (a denial) shows its paths short, also once the folders load.
 * @param {{ entry: ChatEntry }} props */
function Banner({ entry }) {
  const folders = usePathFolders();
  const full = entry.text ?? "";
  const text = entry.paths ? shortenPath(full, folders) : full;
  return <div className="session-banner">{text}</div>;
}

/** @param {{ entry: ChatEntry }} props */
export default function Message({ entry }) {
  const text = entry.text ?? "";
  if (entry.kind === "user") {
    return (
      <div className="msg-user">
        {(entry.images ?? []).map((src, i) => (
          // an entry's images never change, so the position is a stable key
          <img key={String(i)} className="msg-image" src={src} alt="attached image" />
        ))}
        {(entry.files ?? []).map((name, i) => (
          <span key={`f${String(i)}`} className="msg-file">
            {name}
          </span>
        ))}
        {text || null}
      </div>
    );
  }
  if (entry.kind === "banner") return <Banner entry={entry} />;
  const { agent, label } = agentHead(entry);
  return (
    <div className="msg-agent">
      <span className="who">
        <AgentAvatar agent={agent} />
        {` ${label}`}
      </span>
      {/* keyed by the text: a new text mounts a fresh button, so the old feedback, its timer and a
          late clipboard result of the old text die with the old one */}
      <CopyButton key={text} text={text} />
      <Markdown className="body" text={text} />
    </div>
  );
}
