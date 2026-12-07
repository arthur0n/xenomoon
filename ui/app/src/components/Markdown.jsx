// Markdown text drawn by the old page's renderMarkdown (core/markdown.js:93): a DocumentFragment
// built with textContent only. A layout effect swaps the container's children for a fresh render on
// mount and on every text change (replaceChildren, so a StrictMode re-run never duplicates nodes).
import { useLayoutEffect, useRef } from "react";
import { renderMarkdown } from "../../../client/core/markdown.js";

/** @param {{ text: string, className?: string }} props */
export default function Markdown({ text, className }) {
  const ref = useRef(/** @type {HTMLDivElement | null} */ (null));
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box) return undefined;
    box.replaceChildren(renderMarkdown(text));
    return () => {
      box.replaceChildren();
    };
  }, [text]);
  return <div className={className} ref={ref} />;
}
