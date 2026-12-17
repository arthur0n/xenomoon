// The hub page's icons: authored inline SVG, one 16px grid, one 1.5px stroke in currentColor, so an
// icon takes the colour of the button it sits in. Always decoration: the button carries the words
// (aria-label and title), so every icon is aria-hidden.

/** @typedef {"plus" | "pause" | "play" | "stop" | "search"} IconName */

/** @type {Record<IconName, import("react").ReactNode>} */
const SHAPES = {
  plus: <path d="M8 3.5v9M3.5 8h9" />,
  pause: <path d="M6 4v8M10 4v8" />,
  play: <path d="M5.5 3.8 12 8l-6.5 4.2z" />,
  stop: <rect x="4" y="4" width="8" height="8" rx="1" />,
  search: (
    <>
      <circle cx="7" cy="7" r="4.25" />
      <path d="m10.2 10.2 3 3" />
    </>
  ),
};

/** @param {{ name: IconName }} props */
export default function Icon({ name }) {
  return (
    <svg
      className="icon"
      viewBox="0 0 16 16"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {SHAPES[name]}
    </svg>
  );
}
