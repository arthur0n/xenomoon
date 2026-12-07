// One draggable panel seam (ui/index.html div.panel-resizer, ui/client/core/resize.js setupResizer):
// the drag sets the panel's root CSS variable and, at its end, stores both widths. Every end
// (pointerup, pointercancel, lost capture, unmount) goes through the driver's one finish().
import { useEffect, useRef } from "react";
import { SEAMS, browserStorage, makeDrag, widthsFromStyle } from "../../core/panel-widths.js";

/** @typedef {ReturnType<typeof makeDrag>} Drag */

const bodyClass = {
  add: () => {
    document.body.classList.add("resizing");
  },
  remove: () => {
    document.body.classList.remove("resizing");
  },
};

/** @param {{ name: import("../../core/panel-widths.js").SeamName }} props */
export default function Resizer({ name }) {
  const seam = SEAMS[name];
  /** @type {import("react").RefObject<Drag | null>} */
  const drag = useRef(null);

  // Unmount ends a drag still running; nothing runs on mount, so StrictMode's re-run is harmless.
  useEffect(
    () => () => {
      drag.current?.finish();
      drag.current = null;
    },
    [],
  );

  /** @param {import("react").PointerEvent<HTMLDivElement>} e */
  const onPointerDown = (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current?.finish();
    const root = document.documentElement;
    drag.current = makeDrag({
      seam,
      setVar: (px) => {
        root.style.setProperty(seam.cssVar, px + "px");
      },
      getWidths: () => {
        const cs = getComputedStyle(root);
        return widthsFromStyle((v) => cs.getPropertyValue(v));
      },
      storage: browserStorage,
      bodyClass,
      innerWidth: () => window.innerWidth,
    });
    drag.current.start();
  };

  /** @param {import("react").PointerEvent<HTMLDivElement>} e */
  const end = (e) => {
    const el = e.currentTarget;
    if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
    drag.current?.finish();
    drag.current = null;
  };

  return (
    <div
      className="panel-resizer"
      id={seam.id}
      title="Drag to resize"
      onPointerDown={onPointerDown}
      onPointerMove={(e) => drag.current?.move(e.clientX)}
      onPointerUp={end}
      onPointerCancel={end}
      onLostPointerCapture={end}
    />
  );
}
